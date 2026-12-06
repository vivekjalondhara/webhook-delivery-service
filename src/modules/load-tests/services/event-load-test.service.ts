import { publishEvent } from '@/modules/events/services';
import { logger } from '@/common/logger';
import type { PublishEventInput } from '@/types/event.types';
import type { EventLoadTestJob } from '@/types/load-test.types';

const payloadFor = (
  base: PublishEventInput['payload'],
  runId: string,
  sequence: number,
  total: number,
): PublishEventInput['payload'] => {
  const loadTest = { run_id: runId, sequence, total };
  if (Array.isArray(base)) return { data: base, load_test: loadTest };
  return { ...base, load_test: loadTest };
};

export const runEventLoadTest = async (job: EventLoadTestJob): Promise<void> => {
  for (let start = 1; start <= job.count; start += job.batchSize) {
    const end = Math.min(start + job.batchSize - 1, job.count);
    for (let sequence = start; sequence <= end; sequence += 1) {
      await publishEvent({
        input: {
          user_id: job.userId,
          event_type: job.eventType,
          payload: payloadFor(job.payload, job.runId, sequence, job.count),
        },
        idempotencyKey: `load-test:${job.runId}:${sequence}`,
      });
    }
    logger.info('Event load-test batch finished', { runId: job.runId, processed: end, total: job.count });
  }
};
