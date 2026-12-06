// ** Common **
import { logError, logger } from '@/common/logger';
import { countWaitingJobs, enqueueDeliveries, QUEUE_NAMES, queueFor } from '@/queue';

// ** Config **
import { env } from '@/config/env';

// ** Repositories **
import {
  expireOverdueDeliveries,
  findDueDeliveries,
  keepClaimable,
  recoverExpiredLeases,
} from '@/db/repositories/delivery-worker.repository';

// ** Types **
import type { DuePageCursor } from '@/db/types/delivery.types';

export interface RelayResult {
  recovered: number;
  expired: number;
  enqueued: number; // due deliveries handed to the queue this run (an id already queued adds nothing)
  stoppedBy: 'drained' | 'queue_full' | 'time_budget';
}

export interface RelayOptions {
  batchSize?: number;
  maxQueued?: number;
  budgetMs?: number;
}

// Keeps Postgres and the queue in step. The worker runs it every RELAY_INTERVAL_MS in one worker at a
// time (holdRelayLock); every step is idempotent, so two runs overlapping by accident do no harm.
//   1. in_flight past its lease (worker crashed) -> pending
//   2. pending past its deadline -> dead
//   3. everything due -> queue, page after page (keyset, oldest first) until one of:
//        drained      fewer due rows than a page
//        queue_full   RELAY_MAX_QUEUED jobs already wait in both queues: the workers are the limit, not
//                     the relay; the next run carries on (backpressure, so Redis never holds a whole
//                     backlog). With only one queue full, the other's jobs still go and the full one's
//                     wait for the next run.
//        time_budget  one interval spent, so steps 1 and 2 keep running on time
//      Covers jobs lost to a crash between commit and enqueue, Redis outages, ordered deliveries whose
//      earlier one just finished, and a large endpoint's backlog when it comes back.
export const runRelay = async (options: RelayOptions = {}): Promise<RelayResult> => {
  const { batchSize = env.relayBatchSize, maxQueued = env.relayMaxQueued, budgetMs = env.relayIntervalMs } = options;
  try {
    const now = new Date();
    const startedAt = Date.now();
    const recovered = await recoverExpiredLeases(now);
    const expired = await expireOverdueDeliveries(now);

    let enqueued = 0;
    let after: DuePageCursor | undefined;
    let stoppedBy: RelayResult['stoppedBy'];
    for (;;) {
      const waiting = await countWaitingJobs();
      const full = new Set(QUEUE_NAMES.filter((name) => waiting[name] >= maxQueued));
      if (full.size === QUEUE_NAMES.length) {
        stoppedBy = 'queue_full';
        break;
      }
      const due = await findDueDeliveries({ now, limit: batchSize, after });
      // Only what a worker would claim now: not a second probe, not a later event of a held ordering key,
      // not more than the free slots of an endpoint or tenant.
      const claimable = await keepClaimable(due, {
        perEndpoint: env.endpointMaxInFlight,
        perTenant: env.tenantMaxInFlight,
      });
      const jobs = claimable
        .map((delivery) => ({ deliveryId: delivery.id, attemptCount: delivery.attempt_count }))
        .filter((job) => !full.has(queueFor(job.attemptCount)));
      await enqueueDeliveries(jobs);
      enqueued += jobs.length;

      if (due.length < batchSize) {
        stoppedBy = 'drained';
        break;
      }
      if (Date.now() - startedAt >= budgetMs) {
        stoppedBy = 'time_budget';
        break;
      }
      const last = due[due.length - 1];
      after = { nextAttemptAt: last.next_attempt_at, id: last.id };
    }

    const result = { recovered, expired, enqueued, stoppedBy };
    if (recovered || expired || stoppedBy !== 'drained') logger.info('Relay run', result);
    return result;
  } catch (error) {
    logError({ message: 'Relay run failed', error });
    throw error;
  }
};
