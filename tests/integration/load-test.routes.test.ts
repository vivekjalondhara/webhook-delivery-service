import request from 'supertest';
import { createApp } from '@/app';
import { enqueueEventLoadTest } from '@/queue';
import { env } from '@/config/env';

jest.mock('@/common/redis', () => require('../helpers/fake-redis'));
jest.mock('@/queue', () => ({ enqueueEventLoadTest: jest.fn() }));

const TOKEN = process.env.PUBLISHER_TOKEN as string;
const USER_ID = '11111111-1111-4111-8111-111111111111';

describe('POST /api/internal/load-tests/events', () => {
  beforeEach(() => {
    jest.mocked(enqueueEventLoadTest).mockResolvedValue({ id: 'load-job-1' } as never);
    (env as { nodeEnv: string }).nodeEnv = 'test';
  });

  it('queues a load-test job and returns 202', async () => {
    const response = await request(createApp())
      .post('/api/internal/load-tests/events')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ user_id: USER_ID, event_type: 'load.test', count: 5, batch_size: 2, payload: { source: 'postman' } });

    expect(response.status).toBe(202);
    expect(response.body.data).toEqual({ job_id: 'load-job-1', count: 5, batch_size: 2 });
    expect(enqueueEventLoadTest).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: USER_ID,
        eventType: 'load.test',
        count: 5,
        batchSize: 2,
        payload: { source: 'postman' },
      }),
    );
  });

  it('rejects the route in production', async () => {
    (env as { nodeEnv: string }).nodeEnv = 'production';
    const response = await request(createApp())
      .post('/api/internal/load-tests/events')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ user_id: USER_ID, event_type: 'load.test', count: 1 });

    expect(response.status).toBe(404);
    expect(enqueueEventLoadTest).not.toHaveBeenCalled();
  });

  it('rejects more than 200000 events', async () => {
    const response = await request(createApp())
      .post('/api/internal/load-tests/events')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ user_id: USER_ID, event_type: 'load.test', count: 200001 });

    expect(response.status).toBe(422);
    expect(enqueueEventLoadTest).not.toHaveBeenCalled();
  });
});
