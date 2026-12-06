import request from 'supertest';

jest.mock('@/db/sequelize', () => ({ sequelize: { authenticate: jest.fn() } }));
jest.mock('@/common/redis', () => ({ redis: { ping: jest.fn() } }));

import { createApp } from '@/app';
import { redis } from '@/common/redis';
import { sequelize } from '@/db/sequelize';
import { markShuttingDown } from '@/modules/health/health.routes';

const authenticate = jest.mocked(sequelize.authenticate);
const ping = jest.mocked(redis.ping);

beforeEach(() => {
  authenticate.mockResolvedValue();
  ping.mockResolvedValue('PONG');
});

describe('health', () => {
  it('live answers 200 even when the database is down (a restart would not fix it)', async () => {
    authenticate.mockRejectedValue(new Error('connection refused'));
    const res = await request(createApp()).get('/api/health/live');
    expect(res.status).toBe(200);
  });

  it('ready answers 200 when Postgres and Redis answer', async () => {
    const res = await request(createApp()).get('/api/health/ready');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ status: 'ok', database: 'ok', redis: 'ok', shutting_down: false });
  });

  it('ready answers 503 and names the dependency that is down', async () => {
    authenticate.mockRejectedValue(new Error('connection refused'));
    const dbDown = await request(createApp()).get('/api/health/ready');
    expect(dbDown.status).toBe(503);
    expect(dbDown.body.data).toMatchObject({ database: 'down', redis: 'ok' });

    authenticate.mockResolvedValue();
    ping.mockRejectedValue(new Error('The client is closed'));
    const redisDown = await request(createApp()).get('/api/health/ready');
    expect(redisDown.status).toBe(503);
    expect(redisDown.body.data).toMatchObject({ database: 'ok', redis: 'down' });
  });

  it('ready does not hang when the database hangs', async () => {
    authenticate.mockReturnValue(new Promise(() => undefined));
    const res = await request(createApp()).get('/api/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.data.database).toBe('down');
  });

  // Last: marking shutdown cannot be undone in this process.
  it('ready answers 503 once shutdown starts, so the balancer drains this process', async () => {
    markShuttingDown();
    const res = await request(createApp()).get('/api/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.data.shutting_down).toBe(true);
  });
});
