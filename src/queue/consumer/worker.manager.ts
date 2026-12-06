// ** Packages **
import { Worker, type Job, type RedisOptions } from 'bullmq';

// ** Config **
import { env } from '@/config/env';

// ** Common **
import { errorDetails, logger } from '@/common/logger';

// ** Queue **
import { parseDeliveryQueueJob } from '@/queue/jobs/delivery.job';
import { DELIVERY_QUEUE, RETRY_QUEUE } from '@/queue/registry/queue.registry';

// ** Types **
import type { DeliveryJobData } from '@/types/delivery.types';

type ProcessJob<T> = (job: Job<T>) => Promise<unknown>;

export const createQueueWorkers = <T = DeliveryJobData>(params: {
  queues: string[];
  connection: RedisOptions;
  concurrency: number;
  workerId?: string;
  processJob: ProcessJob<T>;
}) => {
  const { queues, connection, concurrency, workerId, processJob } = params;
  const workers = queues.map((queueName) => {
    const processValidatedJob = async (job: Job<T>): Promise<unknown> => {
      if (queueName === DELIVERY_QUEUE || queueName === RETRY_QUEUE) {
        const data = parseDeliveryQueueJob(job.data);
        return processJob(Object.assign(job, { data }) as Job<T>);
      }
      return processJob(job);
    };
    const worker = new Worker<T>(queueName, processValidatedJob, {
      connection,
      concurrency,
      prefix: env.queuePrefix,
    });
    worker.on('failed', (job, error) => {
      logger.error('Delivery job failed', {
        queueName,
        jobId: job?.id,
        ...(workerId ? { workerId } : {}),
        ...errorDetails(error),
      });
    });
    worker.on('error', (error) => {
      logger.error('Worker connection error', { queueName, ...errorDetails(error) });
    });
    return worker;
  });

  return {
    workers,
    close: async (): Promise<void> => {
      await Promise.all(workers.map((worker) => worker.close()));
    },
  };
};
