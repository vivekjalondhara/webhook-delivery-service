import { QUEUE_DEFINITIONS, queuesForWorkerRole, type WorkerQueueRole } from '@/queue';

describe('queue registry', () => {
  it('keeps the supported queues and worker roles in one registry', () => {
    expect(Object.keys(QUEUE_DEFINITIONS)).toEqual(['webhook-deliveries', 'webhook-retries']);
    expect(queuesForWorkerRole('all')).toEqual(['webhook-deliveries', 'webhook-retries']);
    expect(queuesForWorkerRole('fresh')).toEqual(['webhook-deliveries']);
    expect(queuesForWorkerRole('retry')).toEqual(['webhook-retries']);
  });

  it('rejects an unsupported worker role instead of starting an idle worker', () => {
    expect(() => queuesForWorkerRole('unknown' as WorkerQueueRole)).toThrow('Unsupported worker queue role: unknown');
  });
});
