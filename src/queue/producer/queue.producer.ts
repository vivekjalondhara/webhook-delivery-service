// ** Packages **
import { Queue } from 'bullmq';
import type { EventLoadTestJob } from '@/types/load-test.types';

// ** Queue **
import {
  DELIVERY_QUEUE,
  QUEUE_NAMES,
  RETRY_QUEUE,
  LOAD_TEST_QUEUE,
  type QueueName,
} from '@/queue/registry/queue.registry';
import { producerConnection } from '@/queue/connection/redis.connection';

// ** Config **
import { env } from '@/config/env';

// ** Common **
import { logError, logger } from '@/common/logger';

// ** Types **
import type { DeliveryJob, DeliveryJobData } from '@/types/delivery.types';

const ENQUEUE_TIMEOUT_MS = 2000;

export const queueFor = (attemptCount: number): QueueName => (attemptCount > 0 ? RETRY_QUEUE : DELIVERY_QUEUE);

export const deliveryJobId = (params: { deliveryId: string; attemptCount: number }): string => {
  const { deliveryId, attemptCount } = params;
  return `${deliveryId}-${attemptCount}`;
};

const queues = new Map<QueueName, Queue<DeliveryJobData>>();
let loadTestQueue: Queue<EventLoadTestJob> | undefined;

const getQueue = (name: QueueName): Queue<DeliveryJobData> => {
  const existing = queues.get(name);
  if (existing) return existing;

  const queue = new Queue<DeliveryJobData>(name, {
    connection: producerConnection(),
    prefix: env.queuePrefix,
    defaultJobOptions: { removeOnComplete: true, removeOnFail: true },
  });
  queues.set(name, queue);
  return queue;
};

export const enqueueDeliveries = async (jobs: DeliveryJob[]): Promise<void> => {
  if (!jobs.length) return;

  const queueCounts = Object.fromEntries(
    QUEUE_NAMES.map((name) => [name, jobs.filter((job) => queueFor(job.attemptCount) === name).length]),
  ) as Record<QueueName, number>;

  const toBulkJob = (job: DeliveryJob) => ({
    name: 'deliver',
    data: { deliveryId: job.deliveryId },
    opts: {
      jobId: deliveryJobId({ deliveryId: job.deliveryId, attemptCount: job.attemptCount }),
      delay: job.delayMs,
    },
  });

  try {
    const adding = Promise.all(
      QUEUE_NAMES.map((name) => {
        const bulkJobs = jobs.filter((job) => queueFor(job.attemptCount) === name).map(toBulkJob);
        return bulkJobs.length ? getQueue(name).addBulk(bulkJobs) : Promise.resolve([]);
      }),
    );

    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Enqueue timed out after ${ENQUEUE_TIMEOUT_MS}ms`)),
        ENQUEUE_TIMEOUT_MS,
      );
    });
    try {
      await Promise.race([adding, timeout]);
      logger.debug('Queue jobs enqueued', { queueCounts, totalJobs: jobs.length });
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    logError({
      message: 'Queue enqueue failed',
      error,
      context: { queueCounts, totalJobs: jobs.length },
    });
    throw error;
  }
};

export const enqueueEventLoadTest = async (job: EventLoadTestJob): Promise<{ id: string }> => {
  loadTestQueue ??= new Queue<EventLoadTestJob>(LOAD_TEST_QUEUE, {
    connection: producerConnection(),
    prefix: env.queuePrefix,
    defaultJobOptions: { removeOnComplete: true, removeOnFail: true },
  });
  const created = await loadTestQueue.add('generate-events', job);
  if (!created.id) throw new Error('Load-test queue did not return a job id');
  return { id: created.id };
};

export const countWaitingJobs = async (): Promise<Record<QueueName, number>> => {
  const counts = await Promise.all(
    QUEUE_NAMES.map(async (name) => {
      const queue = getQueue(name);
      const [waiting, delayed] = await Promise.all([queue.getWaitingCount(), queue.getDelayedCount()]);
      return [name, waiting + delayed] as const;
    }),
  );
  return Object.fromEntries(counts) as Record<QueueName, number>;
};

export const closeQueue = async (): Promise<void> => {
  const open = [...queues.values()];
  queues.clear();
  if (loadTestQueue) open.push(loadTestQueue as unknown as Queue<DeliveryJobData>);
  loadTestQueue = undefined;
  await Promise.all(open.map((queue) => queue.close()));
};
