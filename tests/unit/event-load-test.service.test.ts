import { publishEvent } from '@/modules/events/services';
import { runEventLoadTest } from '@/modules/load-tests/services/event-load-test.service';
import type { EventLoadTestJob } from '@/types/load-test.types';

jest.mock('@/modules/events/services', () => ({ publishEvent: jest.fn() }));

const job: EventLoadTestJob = {
  runId: 'run-1',
  userId: '11111111-1111-4111-8111-111111111111',
  eventType: 'load.test',
  count: 5,
  batchSize: 2,
  payload: { source: 'postman' },
};

describe('runEventLoadTest', () => {
  beforeEach(() => jest.mocked(publishEvent).mockResolvedValue({} as never));

  it('publishes every generated event with unique keys and dynamic data', async () => {
    await runEventLoadTest(job);

    const calls = jest.mocked(publishEvent).mock.calls;
    expect(calls).toHaveLength(5);
    expect(
      new Set(calls.map(([value]) => (value.input.payload as { load_test: { sequence: number } }).load_test.sequence)),
    ).toEqual(new Set([1, 2, 3, 4, 5]));
    expect(new Set(calls.map(([value]) => value.idempotencyKey)).size).toBe(5);
    expect(calls[0][0]).toMatchObject({
      input: { user_id: job.userId, event_type: job.eventType, payload: { source: 'postman' } },
    });
  });

  it('stops when publishing one event fails', async () => {
    jest.mocked(publishEvent).mockRejectedValueOnce(new Error('database unavailable'));

    await expect(runEventLoadTest(job)).rejects.toThrow('database unavailable');
    expect(publishEvent).toHaveBeenCalledTimes(1);
  });
});
