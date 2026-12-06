// ** Core **
import { hostname } from 'node:os';

// ** Packages **
import type { Job } from 'bullmq';

// ** Config **
import { env } from '@/config/env';

// ** Common **
import { subscribeSecretsChanged } from '@/common/cache-invalidation';
import { errorDetails, logError, logger } from '@/common/logger';
import { closeQueue, createQueueWorkers, LOAD_TEST_QUEUE, queuesForWorkerRole, workerConnection } from '@/queue';
import { redis } from '@/common/redis';
import { holdRelayLock, releaseRelayLock } from '@/common/relay-lock';

// ** Database **
import { sequelize } from '@/db/sequelize';

// ** Services **
import {
  deliverOnce,
  forgetAllSigningSecrets,
  forgetSigningSecrets,
} from '@/modules/deliveries/services/deliver.service';
import { runRelay } from '@/modules/deliveries/services/relay.service';
import { runEventLoadTest } from '@/modules/load-tests/services/event-load-test.service';

// ** Types **
import type { DeliverResult, DeliveryJobData } from '@/types/delivery.types';
import type { EventLoadTestJob } from '@/types/load-test.types';

// Written into deliveries.locked_by: which process holds a delivery. Unique per process.
const workerId = `${hostname()}:${process.pid}`;

// Under Docker's default 10 s stop grace period.
const SHUTDOWN_TIMEOUT_MS = 8000;

const start = async () => {
  await sequelize.authenticate();
  logger.info('Database connected', { workerId });
  // For the relay lock only. Not awaited: Redis down at start must not stop the worker (the relay runs
  // without the lock, and BullMQ waits for Redis on its own connection).
  redis.connect().catch((error: unknown) => logger.warn('Redis connect failed', { workerId, ...errorDetails(error) }));

  // Each job is one try of one delivery. BullMQ's own retries stay off (attempts: 1 by default):
  // retries are scheduled by deliverOnce from the deliveries table, which also survives a Redis loss.
  const processJob = (job: Job<DeliveryJobData>): Promise<DeliverResult> => {
    const { deliveryId } = job.data;
    return deliverOnce({ deliveryId, workerId });
  };
  // Each worker role is defined once in the queue registry. Invalid roles fail before
  // a process can report itself as a healthy but idle worker.
  const served = queuesForWorkerRole(env.workerQueues);
  const workerManager = createQueueWorkers({
    queues: served,
    connection: workerConnection(),
    concurrency: env.workerConcurrency,
    workerId,
    processJob,
  });
  const loadTestWorkerManager = createQueueWorkers<EventLoadTestJob>({
    queues: [LOAD_TEST_QUEUE],
    connection: workerConnection(),
    concurrency: 1,
    processJob: (job: Job<EventLoadTestJob>) => runEventLoadTest(job.data),
  });

  // A secret rotation drops this process's cached secrets for that endpoint at once; after a
  // (re)connect, when messages may have been missed, all of them.
  const closeInvalidation = subscribeSecretsChanged({
    onChange: forgetSigningSecrets,
    onReset: forgetAllSigningSecrets,
  });

  // One relay at a time across all workers (Redis lock), so a backlog is read once, page after page,
  // instead of every worker rereading the same first page. The holder renews the lock each tick; if it
  // dies, another worker takes over when the lock expires. Redis down: run anyway (idempotent), so
  // lease recovery and expiry never stop.
  const relayLockMs = Math.max(env.relayIntervalMs * 5, 10_000);
  const relayTick = async (): Promise<void> => {
    const holdsLock = await holdRelayLock({ owner: workerId, ttlMs: relayLockMs }).catch((error: unknown) => {
      logger.warn('Relay lock unavailable; running the relay without it', { workerId, ...errorDetails(error) });
      return true;
    });
    if (holdsLock) await runRelay();
  };

  // One relay run at a time per process; a slow run is not stacked on by the next tick.
  let relayRunning = false;
  const relayTimer = setInterval(() => {
    if (relayRunning) return;
    relayRunning = true;
    relayTick()
      .catch(() => undefined) // already logged by runRelay; try again next tick
      .finally(() => {
        relayRunning = false;
      });
  }, env.relayIntervalMs);

  logger.info('Worker started', {
    workerId,
    queues: served,
    concurrency: env.workerConcurrency,
    relayIntervalMs: env.relayIntervalMs,
  });

  // Stop taking jobs, let running tries finish, then close. Anything cut off is recovered by the
  // lease running out (another worker's relay puts it back to pending).
  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return; // SIGINT then SIGTERM (Ctrl+C, then docker stop) must not close everything twice
    stopping = true;
    logger.info('Worker shutting down', { signal, workerId });
    // A try may take DELIVERY_TIMEOUT_MS: exit before Docker's SIGKILL, with a log line. A try cut off
    // here is not lost: its lease runs out and another worker sends it again (at-least-once).
    setTimeout(() => {
      logger.warn('Worker shutdown timed out; exiting with tries still running', {
        workerId,
        timeoutMs: SHUTDOWN_TIMEOUT_MS,
      });
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS).unref();
    clearInterval(relayTimer);
    Promise.all([workerManager.close(), loadTestWorkerManager.close()])
      .then(() => releaseRelayLock(workerId).catch(() => undefined)) // else it expires on its own
      .then(() =>
        Promise.all([
          closeQueue(),
          closeInvalidation(),
          sequelize.close(),
          redis.isOpen ? redis.close() : Promise.resolve(),
        ]),
      )
      .then(() => logger.info('Worker shutdown complete', { workerId }))
      .catch((error: unknown) => {
        logError({ message: 'Worker shutdown failed', error, context: { workerId } });
        process.exitCode = 1;
      });
  };
  process.once('SIGINT', () => stop('SIGINT'));
  process.once('SIGTERM', () => stop('SIGTERM'));
};

process.on('unhandledRejection', (reason) => logger.error('Unhandled promise rejection', errorDetails(reason)));

void start().catch(async (error: unknown) => {
  logger.error('Worker failed to start', errorDetails(error));
  await Promise.allSettled([closeQueue(), sequelize.close()]);
  if (redis.isOpen) redis.destroy();
  process.exit(1);
});
