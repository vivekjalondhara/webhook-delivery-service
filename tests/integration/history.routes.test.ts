import request from 'supertest';
import { createApp } from '@/app';
import type { Delivery } from '@/db/models/delivery.model';
import type { DeliveryAttempt } from '@/db/models/delivery-attempt.model';
import type { Endpoint } from '@/db/models/endpoint.model';
import type { Event } from '@/db/models/event.model';
import type { User } from '@/db/models/user.model';
import { listRecentEndpointAttempts } from '@/db/repositories/delivery-attempt.repository';
import { findOwnedDelivery, listEventDeliveries } from '@/db/repositories/delivery.repository';
import { findOwnedEndpoint } from '@/db/repositories/endpoint.repository';
import { findOwnedEvent, listEvents } from '@/db/repositories/event.repository';
import { listNotifications } from '@/db/repositories/notification.repository';
import { findUserForLogin, findUserById } from '@/db/repositories/user.repository';
import { hashPassword } from '@/utils/password';

jest.mock('@/common/redis', () => require('../helpers/fake-redis'));
jest.mock('@/queue', () => ({ enqueueDeliveries: jest.fn() }));
jest.mock('@/db/sequelize', () => ({ sequelize: { transaction: (work: (t: object) => unknown) => work({}) } }));
jest.mock('@/db/repositories/user.repository', () => ({
  findUserForLogin: jest.fn(),
  findUserById: jest.fn(),
  setLastLogin: jest.fn(),
}));
jest.mock('@/db/repositories/endpoint.repository', () => ({ findOwnedEndpoint: jest.fn() }));
jest.mock('@/db/repositories/event.repository', () => ({ findOwnedEvent: jest.fn(), listEvents: jest.fn() }));
jest.mock('@/db/repositories/delivery.repository', () => ({
  findOwnedDelivery: jest.fn(),
  listEventDeliveries: jest.fn(),
  hasLiveReplay: jest.fn(),
  findResendCandidates: jest.fn(),
  createResends: jest.fn(),
}));
jest.mock('@/db/repositories/delivery-attempt.repository', () => ({ listRecentEndpointAttempts: jest.fn() }));
jest.mock('@/db/repositories/notification.repository', () => ({ listNotifications: jest.fn() }));

const password = 'correct horse battery';
const now = new Date('2026-12-04T10:00:00Z');
const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';
const BUSY_ID = '44444444-4444-4444-8444-444444444444';
const ENDPOINT_ID = '33333333-3333-4333-8333-333333333333';
const EVENT_ID = '66666666-6666-4666-8666-666666666666';
const DELIVERY_ID = '77777777-7777-4777-8777-777777777777';
const users: User[] = [];

const endpoint = {
  id: ENDPOINT_ID,
  user_id: OWNER_ID,
  url: 'https://hooks.example.com/in',
  status: 'active',
  consecutive_failures: 4,
  circuit_open_until: null,
  disabled_reason: null,
} as unknown as Endpoint;

const event = {
  id: EVENT_ID,
  event_type: 'order.paid',
  ordering_key: null,
  ordering_seq: null,
  payload: { a: 1 },
  created_at: now,
} as Event;

const attempt = {
  id: 'a1',
  attempt_no: 1,
  started_at: now,
  duration_ms: 40,
  status_code: 503,
  error_class: 'http_5xx',
  response_snippet: 'down',
} as unknown as DeliveryAttempt;

const delivery = (status: string) =>
  ({
    id: DELIVERY_ID,
    event_id: EVENT_ID,
    endpoint_id: ENDPOINT_ID,
    user_id: OWNER_ID,
    status,
    attempt_count: 1,
    next_attempt_at: now,
    expires_at: now,
    last_error_class: 'http_5xx',
    replayed_from: null,
    finished_at: null,
    created_at: now,
    attempts: [attempt],
  }) as unknown as Delivery;

beforeAll(async () => {
  const password_hash = await hashPassword(password);
  users.push(
    {
      id: OWNER_ID,
      email: 'owner@example.com',
      is_admin: false,
      is_active: true,
      password_hash,
      created_at: now,
    } as User,
    {
      id: OTHER_ID,
      email: 'other@example.com',
      is_admin: false,
      is_active: true,
      password_hash,
      created_at: now,
    } as User,
    {
      id: BUSY_ID,
      email: 'busy@example.com',
      is_admin: false,
      is_active: true,
      password_hash,
      created_at: now,
    } as User,
  );
});

beforeEach(() => {
  jest.mocked(findUserForLogin).mockImplementation(async (email) => users.find((u) => u.email === email) ?? null);
  jest.mocked(findUserById).mockImplementation(async (id) => users.find((u) => u.id === id) ?? null);
  // Like the real queries: found only for the owner.
  jest
    .mocked(findOwnedEndpoint)
    .mockImplementation(async ({ userId, id }) => (userId === OWNER_ID && id === ENDPOINT_ID ? endpoint : null));
  jest
    .mocked(findOwnedEvent)
    .mockImplementation(async ({ userId, id }) => (userId === OWNER_ID && id === EVENT_ID ? event : null));
  jest.mocked(listEventDeliveries).mockResolvedValue([delivery('dead')]);
  jest.mocked(listEvents).mockResolvedValue([event]);
  jest.mocked(listRecentEndpointAttempts).mockResolvedValue([attempt, attempt, attempt]);
  jest.mocked(listNotifications).mockResolvedValue([]);
});

const loginAs = async (email: string) => {
  const agent = request.agent(createApp());
  expect((await agent.post('/api/auth/login').send({ email, password })).status).toBe(200);
  return agent;
};

describe('access (requirement 8)', () => {
  it.each([
    ['get', '/api/events'],
    ['get', `/api/events/${EVENT_ID}`],
    ['post', `/api/deliveries/${DELIVERY_ID}/resend`],
    ['post', '/api/deliveries/resend'],
    ['get', '/api/notifications'],
    ['get', `/api/endpoints/${ENDPOINT_ID}/diagnosis`],
  ] as const)('%s %s needs a login', async (method, path) => {
    expect((await request(createApp())[method](path)).status).toBe(401);
  });

  it("answers 404 for another tenant's event, delivery and endpoint diagnosis", async () => {
    const other = await loginAs('other@example.com');
    expect((await other.get(`/api/events/${EVENT_ID}`)).status).toBe(404);
    expect((await other.post(`/api/deliveries/${DELIVERY_ID}/resend`)).status).toBe(404);
    expect((await other.get(`/api/endpoints/${ENDPOINT_ID}/diagnosis`)).status).toBe(404);
    expect(listEventDeliveries).not.toHaveBeenCalled();
    expect(listRecentEndpointAttempts).not.toHaveBeenCalled();
  });
});

describe('history (requirement 7)', () => {
  it('shows an event with every delivery and try', async () => {
    const owner = await loginAs('owner@example.com');
    const res = await owner.get(`/api/events/${EVENT_ID}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      id: EVENT_ID,
      payload: { a: 1 },
      deliveries: [{ id: DELIVERY_ID, status: 'dead' }],
    });
    expect(res.body.data.deliveries[0].attempts).toEqual([
      {
        attempt_no: 1,
        started_at: now.toISOString(),
        duration_ms: 40,
        status_code: 503,
        error_class: 'http_5xx',
        response_snippet: 'down',
      },
    ]);
  });

  it('validates paging', async () => {
    const owner = await loginAs('owner@example.com');
    expect((await owner.get('/api/events?limit=500')).status).toBe(422);
    expect((await owner.get('/api/events?limit=10')).status).toBe(200);
    expect(listEvents).toHaveBeenCalledWith({ userId: OWNER_ID, limit: 10 });
    expect((await owner.get('/api/events?before=not-a-uuid')).status).toBe(422);
  });

  it('pages with a cursor: the next page starts after the last event the client has', async () => {
    const owner = await loginAs('owner@example.com');
    const res = await owner.get(`/api/events?limit=10&before=${EVENT_ID}`);

    expect(res.status).toBe(200);
    expect(listEvents).toHaveBeenLastCalledWith({
      userId: OWNER_ID,
      limit: 10,
      before: { createdAt: now, id: EVENT_ID },
    });
  });

  it("refuses another tenant's event as a cursor with 404", async () => {
    const other = await loginAs('other@example.com');
    expect((await other.get(`/api/events?before=${EVENT_ID}`)).status).toBe(404);
  });
});

describe('re-send (requirement 7)', () => {
  it('refuses a delivery that is not dead with 409', async () => {
    jest.mocked(findOwnedDelivery).mockResolvedValue(delivery('pending'));
    const owner = await loginAs('owner@example.com');
    const res = await owner.post(`/api/deliveries/${DELIVERY_ID}/resend`);
    expect(res.status).toBe(409);
  });

  it.each([
    ['missing from', { endpoint_id: ENDPOINT_ID }],
    ['to before from', { endpoint_id: ENDPOINT_ID, from: '2026-12-04T10:00:00Z', to: '2026-12-04T09:00:00Z' }],
    ['bad endpoint id', { endpoint_id: 'nope', from: '2026-12-04T10:00:00Z' }],
  ])('bulk rejects %s with 422', async (_name, body) => {
    const owner = await loginAs('owner@example.com');
    expect((await owner.post('/api/deliveries/resend').send(body)).status).toBe(422);
  });
});

describe('diagnosis (requirement 11)', () => {
  it('explains the failures with the fake provider, then answers from cache', async () => {
    const owner = await loginAs('owner@example.com');

    const first = await owner.get(`/api/endpoints/${ENDPOINT_ID}/diagnosis`);
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({
      category: 'server_error',
      source: 'model',
      model: 'fake-rules-v1',
      cached: false,
      based_on: { attempts: 3 },
    });
    expect(first.body.data.actions.length).toBeGreaterThan(0);

    const second = await owner.get(`/api/endpoints/${ENDPOINT_ID}/diagnosis`);
    expect(second.body.data).toMatchObject({ category: 'server_error', cached: true });
  });

  it('limits each user to DIAGNOSIS_RATE_LIMIT_MAX (10) requests a minute, without slowing anyone else', async () => {
    const busy = await loginAs('busy@example.com');
    for (let i = 0; i < 10; i += 1) {
      expect((await busy.get(`/api/endpoints/${ENDPOINT_ID}/diagnosis`)).status).toBe(404); // not theirs, still counted
    }
    const limited = await busy.get(`/api/endpoints/${ENDPOINT_ID}/diagnosis`);
    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({ data: null, responseType: 'error' });

    const owner = await loginAs('owner@example.com');
    expect((await owner.get(`/api/endpoints/${ENDPOINT_ID}/diagnosis`)).status).toBe(200);
  });
});
