import request from 'supertest';
import { createApp } from '@/app';
import type { Endpoint } from '@/db/models/endpoint.model';
import type { EndpointSecret } from '@/db/models/endpoint-secret.model';
import type { EventType } from '@/db/models/event-type.model';
import type { User } from '@/db/models/user.model';
import {
  createEndpoint,
  createSecret,
  deleteEndpoint,
  findOwnedEndpoint,
  findUnexpiredSecretsForUpdate,
  addSubscriptions,
  removeSubscriptions,
  setSecretsExpiry,
  updateEndpoint,
} from '@/db/repositories/endpoint.repository';
import { cancelPendingDeliveries } from '@/db/repositories/delivery.repository';
import { findActiveEventTypes } from '@/db/repositories/event-type.repository';
import { findUserForLogin, findUserById } from '@/db/repositories/user.repository';
import { decryptSecret } from '@/utils/secret';
import { hashPassword } from '@/utils/password';

import { published } from '../helpers/fake-redis';

jest.mock('@/common/redis', () => require('../helpers/fake-redis'));
// shortcut: transactions, row locks and the one-active-secret index are not exercised with mocks;
// add a real-Postgres test when the worker phase brings one.
jest.mock('@/db/sequelize', () => ({ sequelize: { transaction: (work: (t: object) => unknown) => work({}) } }));
jest.mock('@/db/repositories/user.repository', () => ({
  findUserForLogin: jest.fn(),
  findUserById: jest.fn(),
  setLastLogin: jest.fn(),
}));
jest.mock('@/db/repositories/event-type.repository', () => ({ findActiveEventTypes: jest.fn() }));
jest.mock('@/db/repositories/delivery.repository', () => ({ cancelPendingDeliveries: jest.fn() }));
jest.mock('@/db/repositories/delivery-worker.repository', () => ({ releaseParkedDeliveries: jest.fn() }));
jest.mock('@/db/repositories/endpoint.repository', () => ({
  listEndpoints: jest.fn(),
  findOwnedEndpoint: jest.fn(),
  createEndpoint: jest.fn(),
  updateEndpoint: jest.fn(),
  deleteEndpoint: jest.fn(),
  addSubscriptions: jest.fn(),
  removeSubscriptions: jest.fn(),
  createSecret: jest.fn(),
  findUnexpiredSecretsForUpdate: jest.fn(),
  setSecretsExpiry: jest.fn(),
}));

const password = 'correct horse battery';
const now = new Date('2026-12-04T10:00:00Z');
const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const ENDPOINT_ID = '33333333-3333-4333-8333-333333333333';
const PUBLIC_URL = 'https://93.184.216.34/hook'; // IP literal: no DNS lookup in tests
const users: User[] = [];

const secretRow = (values: Partial<EndpointSecret>) =>
  ({ id: '44444444-4444-4444-8444-444444444444', expires_at: null, created_at: now, ...values }) as EndpointSecret;

const endpoint = {
  id: ENDPOINT_ID,
  user_id: OWNER_ID,
  url: PUBLIC_URL,
  description: null,
  status: 'active',
  event_types: [{ event_type_name: 'order.paid' }],
  secrets: [secretRow({})],
  created_at: now,
  updated_at: now,
} as unknown as Endpoint;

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
      id: '22222222-2222-4222-8222-222222222222',
      email: 'other@example.com',
      is_admin: true,
      is_active: true,
      password_hash,
      created_at: now,
    } as User,
  );
});

beforeEach(() => {
  jest.mocked(findUserForLogin).mockImplementation(async (email) => users.find((u) => u.email === email) ?? null);
  jest.mocked(findUserById).mockImplementation(async (id) => users.find((u) => u.id === id) ?? null);
  // Like the real query: found only when both the id and the owner match.
  jest
    .mocked(findOwnedEndpoint)
    .mockImplementation(async ({ userId, id }) => (userId === OWNER_ID && id === ENDPOINT_ID ? endpoint : null));
  jest
    .mocked(findActiveEventTypes)
    .mockImplementation(async (names) =>
      names.filter((name) => name === 'order.paid' || name === 'order.created').map((name) => ({ name }) as EventType),
    );
  jest.mocked(createEndpoint).mockResolvedValue({ id: ENDPOINT_ID } as Endpoint);
  jest.mocked(createSecret).mockImplementation(async () => secretRow({ id: '55555555-5555-4555-8555-555555555555' }));
});

const loginAs = async (email: string) => {
  const agent = request.agent(createApp());
  expect((await agent.post('/api/auth/login').send({ email, password })).status).toBe(200);
  return agent;
};

describe('endpoints API', () => {
  it('needs a login', async () => {
    expect((await request(createApp()).get('/api/endpoints')).status).toBe(401);
  });

  it('creates an endpoint and shows the secret only in that response', async () => {
    const owner = await loginAs('owner@example.com');

    const created = await owner.post('/api/endpoints').send({ url: PUBLIC_URL, event_types: ['order.paid'] });
    expect(created.status).toBe(201);
    expect(created.body.data.secret).toMatch(/^whsec_/);
    expect(created.body.data.event_types).toEqual(['order.paid']);
    const newEndpoint = {
      user_id: OWNER_ID,
      url: PUBLIC_URL,
      description: null,
      created_by: OWNER_ID,
      updated_by: OWNER_ID,
    };
    expect(createEndpoint).toHaveBeenCalledWith({ values: newEndpoint, transaction: expect.anything() });
    expect(addSubscriptions).toHaveBeenCalledWith({
      endpointId: ENDPOINT_ID,
      eventTypes: ['order.paid'],
      userId: OWNER_ID,
      transaction: expect.anything(),
    });
    expect(createSecret).toHaveBeenCalledWith({
      endpointId: ENDPOINT_ID,
      secretEncrypted: expect.any(String),
      userId: OWNER_ID,
      transaction: expect.anything(),
    });

    // Stored encrypted, and the stored value decrypts to the secret the tenant got.
    const stored = jest.mocked(createSecret).mock.calls[0][0].secretEncrypted;
    expect(stored).not.toContain(created.body.data.secret);
    expect(decryptSecret(stored)).toBe(created.body.data.secret);

    const fetched = await owner.get(`/api/endpoints/${ENDPOINT_ID}`);
    expect(fetched.status).toBe(200);
    expect(JSON.stringify(fetched.body)).not.toContain('whsec_');
    expect(fetched.body.data.secrets[0]).toEqual({
      id: secretRow({}).id,
      status: 'active',
      created_at: now.toISOString(),
      expires_at: null,
    });
  });

  it('rejects internal URLs, plain http and unknown fields before touching the database', async () => {
    const owner = await loginAs('owner@example.com');

    for (const body of [
      { url: 'https://127.0.0.1/hook', event_types: ['order.paid'] },
      { url: 'https://169.254.169.254/latest', event_types: ['order.paid'] },
      { url: 'http://93.184.216.34/hook', event_types: ['order.paid'] },
      { url: PUBLIC_URL, event_types: [] },
      { url: PUBLIC_URL, event_types: ['order.paid', 'order.paid'] },
      { url: PUBLIC_URL, event_types: ['order.paid'], user_id: '22222222-2222-4222-8222-222222222222' },
    ]) {
      expect((await owner.post('/api/endpoints').send(body)).status).toBe(422);
    }
    expect(createEndpoint).not.toHaveBeenCalled();
  });

  it('rejects unknown or inactive event types and names them', async () => {
    const owner = await loginAs('owner@example.com');

    const res = await owner
      .post('/api/endpoints')
      .send({ url: PUBLIC_URL, event_types: ['order.paid', 'order.shipped'] });
    expect(res.status).toBe(422);
    expect(res.body.message).toContain('order.shipped');
    expect(createEndpoint).not.toHaveBeenCalled();
  });

  it("returns 404 for another tenant's endpoint on every route, even for the admin", async () => {
    const other = await loginAs('other@example.com');
    const path = `/api/endpoints/${ENDPOINT_ID}`;

    expect((await other.get(path)).status).toBe(404);
    expect((await other.patch(path).send({ description: 'x' })).status).toBe(404);
    expect((await other.delete(path)).status).toBe(404);
    expect((await other.post(`${path}/rotate-secret`).send({})).status).toBe(404);
    expect(updateEndpoint).not.toHaveBeenCalled();
    expect(deleteEndpoint).not.toHaveBeenCalled();
    expect(createSecret).not.toHaveBeenCalled();
  });

  it('replaces the event type list: soft-deletes removed types, adds new ones, records who did it', async () => {
    const owner = await loginAs('owner@example.com');

    const res = await owner.patch(`/api/endpoints/${ENDPOINT_ID}`).send({ event_types: ['order.created'] });
    expect(res.status).toBe(200);
    expect(removeSubscriptions).toHaveBeenCalledWith({
      endpointId: ENDPOINT_ID,
      eventTypes: ['order.paid'],
      userId: OWNER_ID,
      transaction: expect.anything(),
    });
    expect(addSubscriptions).toHaveBeenCalledWith({
      endpointId: ENDPOINT_ID,
      eventTypes: ['order.created'],
      userId: OWNER_ID,
      transaction: expect.anything(),
    });
    expect(updateEndpoint).toHaveBeenCalledWith({
      endpoint,
      changes: { updated_by: OWNER_ID },
      transaction: expect.anything(),
    });
  });

  it('leaves kept event types alone', async () => {
    const owner = await loginAs('owner@example.com');

    const res = await owner
      .patch(`/api/endpoints/${ENDPOINT_ID}`)
      .send({ event_types: ['order.paid', 'order.created'] });
    expect(res.status).toBe(200);
    expect(removeSubscriptions).not.toHaveBeenCalled();
    expect(addSubscriptions).toHaveBeenCalledWith({
      endpointId: ENDPOINT_ID,
      eventTypes: ['order.created'],
      userId: OWNER_ID,
      transaction: expect.anything(),
    });
  });

  it('soft deletes: disables, cancels pending deliveries, then sets deleted_at', async () => {
    const owner = await loginAs('owner@example.com');

    expect((await owner.delete(`/api/endpoints/${ENDPOINT_ID}`)).status).toBe(200);
    expect(updateEndpoint).toHaveBeenCalledWith({
      endpoint,
      changes: { status: 'disabled', updated_by: OWNER_ID },
      transaction: expect.anything(),
    });
    expect(cancelPendingDeliveries).toHaveBeenCalledWith({
      endpointId: ENDPOINT_ID,
      userId: OWNER_ID,
      transaction: expect.anything(),
    });
    expect(deleteEndpoint).toHaveBeenCalledWith({ endpoint, transaction: expect.anything() });
  });
});

describe('POST /api/endpoints/:id/rotate-secret', () => {
  const active = secretRow({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
  const retiring = secretRow({
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    expires_at: new Date(Date.now() + 3600_000),
  });

  it('keeps the old secret signing for the grace period and returns the new one once', async () => {
    const owner = await loginAs('owner@example.com');
    jest.mocked(findUnexpiredSecretsForUpdate).mockResolvedValue([active]);

    const before = Date.now();
    const res = await owner.post(`/api/endpoints/${ENDPOINT_ID}/rotate-secret`).send({});
    expect(res.status).toBe(200);
    expect(res.body.data.secret).toMatch(/^whsec_/);

    const [{ ids, expiresAt, userId: updatedBy }] = jest.mocked(setSecretsExpiry).mock.calls[0];
    expect(ids).toEqual([active.id]);
    expect(updatedBy).toBe(OWNER_ID);
    expect(expiresAt.getTime()).toBeGreaterThanOrEqual(before + 86_400_000); // default 24 hours
  });

  it('refuses a second rotation while a secret is still retiring', async () => {
    const owner = await loginAs('owner@example.com');
    jest.mocked(findUnexpiredSecretsForUpdate).mockResolvedValue([active, retiring]);

    expect((await owner.post(`/api/endpoints/${ENDPOINT_ID}/rotate-secret`).send({ grace_seconds: 60 })).status).toBe(
      409,
    );
    expect(createSecret).not.toHaveBeenCalled();
  });

  it('with grace_seconds 0 stops every old secret at once', async () => {
    const owner = await loginAs('owner@example.com');
    jest.mocked(findUnexpiredSecretsForUpdate).mockResolvedValue([active, retiring]);

    const res = await owner.post(`/api/endpoints/${ENDPOINT_ID}/rotate-secret`).send({ grace_seconds: 0 });
    expect(res.status).toBe(200);
    const [{ ids, expiresAt }] = jest.mocked(setSecretsExpiry).mock.calls[0];
    expect(ids).toEqual([active.id, retiring.id]);
    expect(expiresAt.getTime()).toBeLessThanOrEqual(Date.now());
    // Workers are told to drop their cached copy of the old secrets now, not after the cache TTL.
    expect(published).toContainEqual(['webhook:v1:invalidate:endpoint-secrets', ENDPOINT_ID]);
  });

  it('rejects a negative or too long grace period', async () => {
    const owner = await loginAs('owner@example.com');
    for (const grace_seconds of [-1, 8 * 86_400, 1.5]) {
      expect((await owner.post(`/api/endpoints/${ENDPOINT_ID}/rotate-secret`).send({ grace_seconds })).status).toBe(
        422,
      );
    }
  });
});
