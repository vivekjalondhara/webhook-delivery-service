jest.mock('@/db/repositories/delivery-worker.repository');
jest.mock('@/queue', () => ({
  ...jest.requireActual('@/queue'),
  countWaitingJobs: jest.fn(),
  enqueueDeliveries: jest.fn(),
}));

import { countWaitingJobs, enqueueDeliveries } from '@/queue';
import {
  expireOverdueDeliveries,
  findDueDeliveries,
  keepClaimable,
  recoverExpiredLeases,
} from '@/db/repositories/delivery-worker.repository';
import { runRelay } from '@/modules/deliveries/services/relay.service';

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(recoverExpiredLeases).mockResolvedValue(0);
  jest.mocked(expireOverdueDeliveries).mockResolvedValue(0);
  jest.mocked(countWaitingJobs).mockResolvedValue({ 'webhook-deliveries': 0, 'webhook-retries': 0 });
  jest.mocked(findDueDeliveries).mockResolvedValue([]);
  jest.mocked(keepClaimable).mockImplementation(async (deliveries) => deliveries);
  jest.mocked(enqueueDeliveries).mockResolvedValue();
});

// The worker's timer catches the rejection and runs the relay again next tick, so an outage only
// delays work: every step reads its state from Postgres afresh.
describe('runRelay when a dependency is down', () => {
  it('database down: fails the run and queues nothing', async () => {
    jest.mocked(recoverExpiredLeases).mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:5432'));

    await expect(runRelay()).rejects.toThrow('ECONNREFUSED');
    expect(enqueueDeliveries).not.toHaveBeenCalled();
  });

  it('Redis down: lease recovery and expiry still ran before the queue failed', async () => {
    jest.mocked(countWaitingJobs).mockRejectedValue(new Error('Connection is closed.'));

    await expect(runRelay()).rejects.toThrow('Connection is closed');
    expect(recoverExpiredLeases).toHaveBeenCalled();
    expect(expireOverdueDeliveries).toHaveBeenCalled();
  });

  it('works again on the next run once the database is back', async () => {
    jest.mocked(recoverExpiredLeases).mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:5432'));
    await expect(runRelay()).rejects.toThrow();

    jest
      .mocked(findDueDeliveries)
      .mockResolvedValue([{ id: 'd1', attempt_count: 0, next_attempt_at: new Date() }] as never);
    await expect(runRelay({ batchSize: 10 })).resolves.toMatchObject({ enqueued: 1, stoppedBy: 'drained' });
    expect(enqueueDeliveries).toHaveBeenCalledWith([{ deliveryId: 'd1', attemptCount: 0 }]);
  });
});

describe('runRelay with two queues', () => {
  const due = [
    { id: 'fresh', attempt_count: 0, next_attempt_at: new Date() },
    { id: 'retry', attempt_count: 3, next_attempt_at: new Date() },
  ] as never;

  it('a full retry queue does not hold back first tries', async () => {
    jest.mocked(findDueDeliveries).mockResolvedValue(due);
    jest.mocked(countWaitingJobs).mockResolvedValue({ 'webhook-deliveries': 0, 'webhook-retries': 5 });

    await expect(runRelay({ batchSize: 10, maxQueued: 5 })).resolves.toMatchObject({
      enqueued: 1,
      stoppedBy: 'drained',
    });
    expect(enqueueDeliveries).toHaveBeenCalledWith([{ deliveryId: 'fresh', attemptCount: 0 }]);
  });

  it('stops when both queues are full', async () => {
    jest.mocked(countWaitingJobs).mockResolvedValue({ 'webhook-deliveries': 5, 'webhook-retries': 5 });
    await expect(runRelay({ maxQueued: 5 })).resolves.toMatchObject({ enqueued: 0, stoppedBy: 'queue_full' });
    expect(findDueDeliveries).not.toHaveBeenCalled();
  });
});
