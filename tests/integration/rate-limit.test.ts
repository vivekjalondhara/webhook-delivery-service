import request from 'supertest';
import { createApp } from '@/app';

jest.mock('@/config/env', () => ({
  env: {
    nodeEnv: 'test',
    port: 3000,
    databaseUrl: 'postgres://unused:unused@localhost:5432/unused',
    rateLimitWindowMs: 60_000,
    rateLimitMax: 2,
    trustProxy: 0,
    sessionSecret: 'test-session-secret-at-least-32-characters',
    sessionTtlHours: 1,
    authRateLimitMax: 10,
  },
}));
jest.mock('@/common/logger', () => ({
  ...jest.requireActual('@/common/logger'),
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

it('limits API requests and returns rate limit headers', async () => {
  const app = createApp();
  // Any API route counts (here an unknown one); health probes are exempt (see below).
  const first = await request(app).get('/api/unknown');
  const second = await request(app).get('/api/unknown');
  const third = await request(app).get('/api/unknown');

  expect(first.status).toBe(404);
  expect(second.status).toBe(404);
  expect(first.headers['x-ratelimit-limit']).toBe('2');
  expect(second.headers['x-ratelimit-remaining']).toBe('0');
  expect(third.status).toBe(429);
  expect(third.headers['retry-after']).toBeDefined();
  expect(third.body.responseType).toBe('error');
});

it('never rate limits health probes', async () => {
  const app = createApp();
  for (let i = 0; i < 5; i += 1) expect((await request(app).get('/api/health')).status).toBe(200);
});
