import { Worker } from 'bullmq';

import { createQueueWorkers } from '@/queue/consumer/worker.manager';
import { logger } from '@/common/logger';

jest.mock('bullmq', () => ({
  Worker: jest.fn().mockImplementation(() => ({
    close: jest.fn().mockResolvedValue(undefined),
    on: jest.fn(),
  })),
}));

describe('queue worker manager', () => {
  it('creates one consumer per registered queue and closes all consumers', async () => {
    const manager = createQueueWorkers({
      queues: ['webhook-deliveries', 'webhook-retries'],
      connection: { url: 'redis://localhost:6384/0', maxRetriesPerRequest: null },
      concurrency: 5,
      processJob: async () => undefined,
    });

    expect(Worker).toHaveBeenCalledTimes(2);
    expect(manager.workers).toHaveLength(2);

    await manager.close();
    expect(manager.workers[0].close).toHaveBeenCalledTimes(1);
    expect(manager.workers[1].close).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed job data before invoking the delivery processor', async () => {
    const processJob = jest.fn().mockResolvedValue(undefined);
    createQueueWorkers({
      queues: ['webhook-deliveries'],
      connection: { url: 'redis://localhost:6384/0', maxRetriesPerRequest: null },
      concurrency: 5,
      processJob,
    });

    const processor = jest.mocked(Worker).mock.calls.at(-1)?.[1] as (job: unknown) => Promise<unknown>;
    await expect(processor({ data: {} })).rejects.toThrow('Invalid delivery queue job');
    expect(processJob).not.toHaveBeenCalled();
  });

  it('uses the configured queue namespace', () => {
    createQueueWorkers({
      queues: ['webhook-deliveries'],
      connection: { url: 'redis://localhost:6384/0', maxRetriesPerRequest: null },
      concurrency: 5,
      processJob: async () => undefined,
    });

    expect(jest.mocked(Worker).mock.calls.at(-1)?.[2]).toMatchObject({
      prefix: expect.stringMatching(/^webhook-system:/),
    });
  });

  it('includes worker identity in failed-job logs', () => {
    const errorLog = jest.spyOn(logger, 'error').mockImplementation(() => logger);
    const manager = createQueueWorkers({
      queues: ['webhook-deliveries'],
      connection: { url: 'redis://localhost:6384/0', maxRetriesPerRequest: null },
      concurrency: 5,
      workerId: 'worker-1',
      processJob: async () => undefined,
    });
    const worker = manager.workers[0] as unknown as { on: jest.Mock };
    const failed = worker.on.mock.calls.find(([event]) => event === 'failed')?.[1] as (
      job: { id: string },
      error: Error,
    ) => void;

    failed({ id: 'job-1' }, new Error('failed'));

    expect(errorLog).toHaveBeenCalledWith('Delivery job failed', expect.objectContaining({ workerId: 'worker-1' }));
    errorLog.mockRestore();
  });
});
