import request from 'supertest';
import { UniqueConstraintError } from 'sequelize';
import { createApp } from '@/app';
import type { Endpoint } from '@/db/models/endpoint.model';
import type { Event } from '@/db/models/event.model';
import type { EventType } from '@/db/models/event-type.model';
import type { User } from '@/db/models/user.model';
import { enqueueDeliveries } from '@/queue';
import type { Delivery } from '@/db/models/delivery.model';
import { countOriginalDeliveries, createDeliveries } from '@/db/repositories/delivery.repository';
import { findSubscribedEndpoints } from '@/db/repositories/endpoint.repository';
import { createEvent, findEventByIdempotencyKey } from '@/db/repositories/event.repository';
import { findActiveEventTypes } from '@/db/repositories/event-type.repository';
import { takeNextSeq } from '@/db/repositories/ordering-key.repository';
import { findUserForLogin, findUserById } from '@/db/repositories/user.repository';
import { hashPassword } from '@/utils/password';

jest.mock('@/common/redis', () => require('../helpers/fake-redis'));
jest.mock('@/queue', () => ({ enqueueDeliveries: jest.fn() }));
// shortcut: the transaction, row lock and unique index are mocked here; a real-Postgres test of the
// race comes with the worker phase.
jest.mock('@/db/sequelize', () => ({ sequelize: { transaction: (work: (t: object) => unknown) => work({}) } }));
jest.mock('@/db/repositories/user.repository', () => ({
  findUserForLogin: jest.fn(),
  findUserById: jest.fn(),
  setLastLogin: jest.fn(),
}));
jest.mock('@/db/repositories/event-type.repository', () => ({ findActiveEventTypes: jest.fn() }));
jest.mock('@/db/repositories/endpoint.repository', () => ({ findSubscribedEndpoints: jest.fn() }));
jest.mock('@/db/repositories/event.repository', () => ({
  createEvent: jest.fn(),
  findEventByIdempotencyKey: jest.fn(),
}));
jest.mock('@/db/repositories/ordering-key.repository', () => ({ takeNextSeq: jest.fn() }));
jest.mock('@/db/repositories/delivery.repository', () => ({
  createDeliveries: jest.fn(),
  countOriginalDeliveries: jest.fn(),
}));

const TOKEN = process.env.PUBLISHER_TOKEN as string;
const TTL_MS = 86_400 * 1000;
const USER_ID = '11111111-1111-4111-8111-111111111111';
const EVENT_ID = '66666666-6666-4666-8666-666666666666';
const ENDPOINT_IDS = ['33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444'];
const acceptedAt = new Date('2026-12-04T10:00:00Z');
const password = 'correct horse battery';

const tenant = {
  id: USER_ID,
  email: 'owner@example.com',
  is_admin: false,
  is_active: true,
  created_at: acceptedAt,
} as User;
const body = { user_id: USER_ID, event_type: 'order.paid', payload: { order_id: 'order_123', amount: 499 } };

const publish = (values: object = body, key = 'order-123-paid') =>
  request(createApp())
    .post('/api/events')
    .set('Authorization', `Bearer ${TOKEN}`)
    .set('Idempotency-Key', key)
    .send(values);

// createEvent echoes what it was given, like the real insert, with the id and created_at the DB adds.
const storedEvent = (values: object) => ({ id: EVENT_ID, created_at: acceptedAt, ...values }) as Event;

beforeAll(async () => {
  tenant.password_hash = await hashPassword(password);
});

beforeEach(() => {
  jest.mocked(findUserById).mockResolvedValue(tenant);
  jest.mocked(findUserForLogin).mockImplementation(async (email) => (email === tenant.email ? tenant : null));
  jest.mocked(findActiveEventTypes).mockResolvedValue([{ name: 'order.paid' } as EventType]);
  jest.mocked(findEventByIdempotencyKey).mockResolvedValue(null);
  jest.mocked(findSubscribedEndpoints).mockResolvedValue(ENDPOINT_IDS.map((id) => ({ id }) as Endpoint));
  jest.mocked(createEvent).mockImplementation(async ({ values }) => storedEvent(values));
  jest
    .mocked(createDeliveries)
    .mockImplementation(async ({ rows }) => rows.map((row, i) => ({ ...row, id: `delivery-${i}` }) as Delivery));
  jest.mocked(enqueueDeliveries).mockReset().mockResolvedValue();
});

describe('who can publish', () => {
  it('needs the publisher token', async () => {
    const noToken = await request(createApp()).post('/api/events').set('Idempotency-Key', 'k').send(body);
    expect(noToken.status).toBe(401);

    const wrongToken = await request(createApp())
      .post('/api/events')
      .set('Authorization', 'Bearer wrong-token-wrong-token-wrong-token')
      .set('Idempotency-Key', 'k')
      .send(body);
    expect(wrongToken.status).toBe(401);

    // Exactly "Bearer <token>": a second value after the token is not accepted.
    const extraValue = await request(createApp())
      .post('/api/events')
      .set('Authorization', `Bearer ${process.env.PUBLISHER_TOKEN} extra`)
      .set('Idempotency-Key', 'k')
      .send(body);
    expect(extraValue.status).toBe(401);
    expect(createEvent).not.toHaveBeenCalled();
  });

  it('refuses a logged-in tenant with 403', async () => {
    const agent = request.agent(createApp());
    expect((await agent.post('/api/auth/login').send({ email: tenant.email, password })).status).toBe(200);

    const res = await agent.post('/api/events').set('Idempotency-Key', 'k').send(body);
    expect(res.status).toBe(403);

    // Still 403 with a token: a tenant's browser session cannot be used to probe publisher tokens.
    const withToken = await agent
      .post('/api/events')
      .set('Authorization', 'Bearer wrong-token-wrong-token-wrong-token')
      .set('Idempotency-Key', 'k')
      .send(body);
    expect(withToken.status).toBe(403);
    expect(createEvent).not.toHaveBeenCalled();
  });
});

describe('POST /api/events', () => {
  it('accepts an event with 202 and creates one delivery per subscribed endpoint', async () => {
    const res = await publish();

    expect(res.status).toBe(202);
    expect(res.body.data).toEqual({ event_id: EVENT_ID, deliveries: 2, duplicate: false });
    expect(takeNextSeq).not.toHaveBeenCalled(); // no ordering_key

    const [{ values: newEvent }] = jest.mocked(createEvent).mock.calls[0];
    expect(newEvent).toMatchObject({
      ...body,
      idempotency_key: 'order-123-paid',
      ordering_key: null,
      ordering_seq: null,
    });
    expect(newEvent.payload_hash).toMatch(/^[0-9a-f]{64}$/);

    const [{ rows: deliveries }] = jest.mocked(createDeliveries).mock.calls[0];
    expect(deliveries.map((d) => d.endpoint_id)).toEqual(ENDPOINT_IDS);
    // The 24-hour clock starts when the event was accepted.
    expect(deliveries[0].expires_at.getTime()).toBe(acceptedAt.getTime() + TTL_MS);
    expect(deliveries[0].next_attempt_at).toEqual(acceptedAt);

    // Queued after commit, first try (attempt 0).
    expect(enqueueDeliveries).toHaveBeenCalledWith([
      { deliveryId: 'delivery-0', attemptCount: 0 },
      { deliveryId: 'delivery-1', attemptCount: 0 },
    ]);
  });

  it('still answers 202 when the queue is down: the relay enqueues later', async () => {
    jest.mocked(enqueueDeliveries).mockRejectedValue(new Error('redis down'));
    const res = await publish();
    expect(res.status).toBe(202);
    expect(res.body.data.deliveries).toBe(2);
  });

  it('accepts an event nobody subscribes to, with 0 deliveries', async () => {
    jest.mocked(findSubscribedEndpoints).mockResolvedValue([]);

    const res = await publish();
    expect(res.status).toBe(202);
    expect(res.body.data.deliveries).toBe(0);
    expect(createEvent).toHaveBeenCalled();
    expect(createDeliveries).not.toHaveBeenCalled();
  });

  it('numbers events that share an ordering key, and copies the number to the deliveries', async () => {
    jest.mocked(takeNextSeq).mockResolvedValue('3');

    const res = await publish({ ...body, ordering_key: 'order_123' });
    expect(res.status).toBe(202);
    expect(takeNextSeq).toHaveBeenCalledWith({
      userId: USER_ID,
      orderingKey: 'order_123',
      transaction: expect.anything(),
    });
    expect(jest.mocked(createEvent).mock.calls[0][0].values).toMatchObject({
      ordering_key: 'order_123',
      ordering_seq: '3',
    });
    expect(jest.mocked(createDeliveries).mock.calls[0][0].rows[0]).toMatchObject({
      ordering_key: 'order_123',
      ordering_seq: '3',
    });
  });
});

describe('idempotency', () => {
  it('returns the same event for a retry, and creates nothing new', async () => {
    const first = await publish();
    const stored = storedEvent(jest.mocked(createEvent).mock.calls[0][0].values);
    jest.mocked(findEventByIdempotencyKey).mockResolvedValue(stored);
    jest.mocked(countOriginalDeliveries).mockResolvedValue(2);

    for (let i = 0; i < 10; i += 1) {
      const retry = await publish();
      expect(retry.status).toBe(202);
      expect(retry.body.data).toEqual({ event_id: first.body.data.event_id, deliveries: 2, duplicate: true });
    }
    expect(createEvent).toHaveBeenCalledTimes(1);
    expect(createDeliveries).toHaveBeenCalledTimes(1);
  });

  it('returns 409 when the key was used for a different payload, type or ordering key', async () => {
    await publish();
    jest
      .mocked(findEventByIdempotencyKey)
      .mockResolvedValue(storedEvent(jest.mocked(createEvent).mock.calls[0][0].values));

    expect((await publish({ ...body, payload: { order_id: 'order_999' } })).status).toBe(409);
    expect((await publish({ ...body, event_type: 'order.created' })).status).toBe(409);
    expect((await publish({ ...body, ordering_key: 'order_123' })).status).toBe(409);
    expect(createEvent).toHaveBeenCalledTimes(1);
  });

  it('answers the loser of a race between two identical requests with the winner', async () => {
    await publish();
    const winner = storedEvent(jest.mocked(createEvent).mock.calls[0][0].values);
    // Both passed the fast path; the unique index stops the second insert.
    jest.mocked(findEventByIdempotencyKey).mockResolvedValueOnce(null).mockResolvedValueOnce(winner);
    jest.mocked(createEvent).mockRejectedValueOnce(new UniqueConstraintError({}));
    jest.mocked(countOriginalDeliveries).mockResolvedValue(2);

    const loser = await publish();
    expect(loser.status).toBe(202);
    expect(loser.body.data).toEqual({ event_id: EVENT_ID, deliveries: 2, duplicate: true });
  });
});

describe('validation', () => {
  it('needs a well-formed Idempotency-Key', async () => {
    const missing = await request(createApp()).post('/api/events').set('Authorization', `Bearer ${TOKEN}`).send(body);
    expect(missing.status).toBe(422);
    expect((await publish(body, 'has space')).status).toBe(422);
    expect((await publish(body, 'k'.repeat(256))).status).toBe(422);
  });

  it('rejects a bad body before touching the database', async () => {
    for (const bad of [
      { ...body, user_id: 'not-a-uuid' },
      { ...body, event_type: 'Order Paid' },
      { ...body, payload: 'a string' },
      { ...body, payload: undefined },
      { ...body, ordering_key: '' },
      { ...body, extra: true },
    ]) {
      expect((await publish(bad)).status).toBe(422);
    }
    expect(findEventByIdempotencyKey).not.toHaveBeenCalled();
  });

  it('rejects an unknown or inactive user or event type with 422', async () => {
    jest.mocked(findUserById).mockResolvedValueOnce(null);
    expect((await publish()).status).toBe(422);

    jest.mocked(findUserById).mockResolvedValueOnce({ ...tenant, is_active: false } as User);
    expect((await publish()).status).toBe(422);

    jest.mocked(findActiveEventTypes).mockResolvedValueOnce([]);
    const inactiveType = await publish();
    expect(inactiveType.status).toBe(422);
    expect(inactiveType.body.message).toContain('order.paid');
    expect(createEvent).not.toHaveBeenCalled();
  });

  it('rejects a payload over the size limit with 413', async () => {
    const res = await publish({ ...body, payload: { blob: 'x'.repeat(300_000) } });
    expect(res.status).toBe(413);
    expect(createEvent).not.toHaveBeenCalled();
  });
});
