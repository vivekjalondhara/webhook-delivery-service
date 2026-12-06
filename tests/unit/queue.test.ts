// ** Packages **
import { Queue } from 'bullmq';

// ** Common **
import {
  closeQueue,
  countWaitingJobs,
  DELIVERY_QUEUE,
  deliveryJobId,
  enqueueDeliveries,
  enqueueEventLoadTest,
  LOAD_TEST_QUEUE,
  RETRY_QUEUE,
} from '@/queue';
import { parseDeliveryQueueJob } from '@/queue/jobs/delivery.job';
import { logger } from '@/common/logger';

jest.mock('bullmq', () => ({
  Queue: jest.fn().mockImplementation(() => ({
    addBulk: jest.fn().mockResolvedValue([]),
    add: jest.fn().mockResolvedValue({ id: 'load-test-job-1' }),
    close: jest.fn(),
    getWaitingCount: jest.fn().mockResolvedValue(0),
    getDelayedCount: jest.fn().mockResolvedValue(0),
  })),
}));

afterEach(() => closeQueue());

describe('delivery queue', () => {
  it('removes finished and failed jobs, so the relay can re-add the same job id', async () => {
    // Checked against a real Redis: with failed jobs kept, re-adding the id of a try that threw
    // never runs again (BullMQ ignores an add whose id still exists).
    await enqueueDeliveries([{ deliveryId: 'd1', attemptCount: 0 }]);
    const options = jest.mocked(Queue).mock.calls[0][1];
    expect(options?.defaultJobOptions).toMatchObject({ removeOnComplete: true, removeOnFail: true });
  });

  it('sends first tries and retries to separate queues', async () => {
    await enqueueDeliveries([
      { deliveryId: 'd1', attemptCount: 0 },
      { deliveryId: 'd2', attemptCount: 2, delayMs: 1000 },
    ]);
    const byName = new Map(
      jest.mocked(Queue).mock.calls.map(([name], index) => [name, jest.mocked(Queue).mock.results[index].value]),
    );
    expect(byName.get(DELIVERY_QUEUE).addBulk).toHaveBeenCalledWith([
      expect.objectContaining({ opts: { jobId: 'd1-0', delay: undefined } }),
    ]);
    expect(byName.get(RETRY_QUEUE).addBulk).toHaveBeenCalledWith([
      expect.objectContaining({ opts: { jobId: 'd2-2', delay: 1000 } }),
    ]);
  });

  it('gives each try of a delivery its own job id', () => {
    expect(deliveryJobId({ deliveryId: 'd1', attemptCount: 0 })).toBe('d1-0');
    expect(deliveryJobId({ deliveryId: 'd1', attemptCount: 1 })).toBe('d1-1');
  });

  it('logs queue names and counts without logging job payloads', async () => {
    const debug = jest.spyOn(logger, 'debug');

    await enqueueDeliveries([{ deliveryId: 'secret-delivery-id', attemptCount: 0 }]);

    expect(debug).toHaveBeenCalledWith('Queue jobs enqueued', {
      queueCounts: { [DELIVERY_QUEUE]: 1, [RETRY_QUEUE]: 0 },
      totalJobs: 1,
    });
    expect(JSON.stringify(debug.mock.calls)).not.toContain('secret-delivery-id');
    debug.mockRestore();
  });

  it('counts waiting and delayed jobs for backpressure', async () => {
    const counts = await countWaitingJobs();

    expect(counts).toEqual({ [DELIVERY_QUEUE]: 0, [RETRY_QUEUE]: 0 });
    expect(jest.mocked(Queue).mock.results[0].value.getDelayedCount).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed queue data at the Redis boundary', () => {
    expect(() => parseDeliveryQueueJob({ deliveryId: '' })).toThrow('Invalid delivery queue job');
    expect(parseDeliveryQueueJob({ deliveryId: 'd1' })).toEqual({ deliveryId: 'd1' });
  });

  it('names queues with the configured environment prefix', async () => {
    await enqueueDeliveries([{ deliveryId: 'd1', attemptCount: 0 }]);
    const options = jest.mocked(Queue).mock.calls[0][1];
    expect(options?.prefix).toMatch(/^webhook-system:/);
  });

  it('names internal load-test queues with the same environment prefix', async () => {
    await enqueueEventLoadTest({
      runId: 'run-1',
      userId: 'u1',
      eventType: 'test',
      count: 1,
      batchSize: 1,
      payload: {},
    });
    const loadTestCall = jest.mocked(Queue).mock.calls.find(([name]) => name === LOAD_TEST_QUEUE);
    expect(loadTestCall?.[1]).toMatchObject({ prefix: expect.stringMatching(/^webhook-system:/) });
  });
});
