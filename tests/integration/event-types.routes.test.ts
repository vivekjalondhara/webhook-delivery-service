import request from 'supertest';
import { UniqueConstraintError } from 'sequelize';
import { createApp } from '@/app';
import type { EventType } from '@/db/models/event-type.model';
import type { User } from '@/db/models/user.model';
import {
  createEventType,
  findEventType,
  listEventTypes,
  updateEventType,
} from '@/db/repositories/event-type.repository';
import { findUserForLogin, findUserById } from '@/db/repositories/user.repository';
import { hashPassword } from '@/utils/password';

jest.mock('@/common/redis', () => require('../helpers/fake-redis'));
jest.mock('@/db/repositories/user.repository', () => ({
  findUserForLogin: jest.fn(),
  findUserById: jest.fn(),
  setLastLogin: jest.fn(),
}));
jest.mock('@/db/repositories/event-type.repository', () => ({
  listEventTypes: jest.fn(),
  findEventType: jest.fn(),
  createEventType: jest.fn(),
  updateEventType: jest.fn(),
}));

const password = 'correct horse battery';
const users: User[] = [];
const now = new Date('2026-12-04T10:00:00Z');
const eventType = (values: Partial<EventType>) =>
  ({
    name: 'order.paid',
    description: null,
    is_active: true,
    created_at: now,
    updated_at: now,
    ...values,
  }) as EventType;

beforeAll(async () => {
  const password_hash = await hashPassword(password);
  users.push(
    {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'admin@example.com',
      is_admin: true,
      is_active: true,
      password_hash,
      created_at: now,
    } as User,
    {
      id: '22222222-2222-4222-8222-222222222222',
      email: 'user@example.com',
      is_admin: false,
      is_active: true,
      password_hash,
      created_at: now,
    } as User,
  );
  jest.mocked(findUserForLogin).mockImplementation(async (email) => users.find((u) => u.email === email) ?? null);
  jest.mocked(findUserById).mockImplementation(async (id) => users.find((u) => u.id === id) ?? null);
});

const loginAs = async (email: string) => {
  const agent = request.agent(createApp());
  expect((await agent.post('/api/auth/login').send({ email, password })).status).toBe(200);
  return agent;
};

describe('GET /api/event-types', () => {
  it('shows users only active types, and the admin all types', async () => {
    jest.mocked(listEventTypes).mockResolvedValue([eventType({})]);

    expect((await (await loginAs('user@example.com')).get('/api/event-types')).status).toBe(200);
    expect(listEventTypes).toHaveBeenLastCalledWith({ activeOnly: true });

    const admin = await (await loginAs('admin@example.com')).get('/api/event-types');
    expect(admin.body.data[0].name).toBe('order.paid');
    expect(listEventTypes).toHaveBeenLastCalledWith({ activeOnly: false });
  });

  it('needs a login', async () => {
    expect((await request(createApp()).get('/api/event-types')).status).toBe(401);
  });
});

describe('admin event type management', () => {
  it('lets only the admin create and update', async () => {
    const user = await loginAs('user@example.com');

    expect((await user.post('/api/admin/event-types').send({ name: 'table.booked' })).status).toBe(403);
    expect((await user.patch('/api/admin/event-types/order.paid').send({ is_active: false })).status).toBe(403);
    expect(createEventType).not.toHaveBeenCalled();
  });

  it('creates a type, and returns 409 for a duplicate', async () => {
    const admin = await loginAs('admin@example.com');
    jest
      .mocked(createEventType)
      .mockResolvedValueOnce(eventType({ name: 'table.booked', description: 'A table was booked' }));

    const created = await admin
      .post('/api/admin/event-types')
      .send({ name: 'table.booked', description: 'A table was booked' });
    expect(created.status).toBe(201);
    const adminId = users.find((u) => u.email === 'admin@example.com')!.id;
    expect(createEventType).toHaveBeenCalledWith({
      name: 'table.booked',
      description: 'A table was booked',
      created_by: adminId,
      updated_by: adminId,
    });
    expect(created.body.data.name).toBe('table.booked');

    jest.mocked(createEventType).mockRejectedValueOnce(new UniqueConstraintError({}));
    expect((await admin.post('/api/admin/event-types').send({ name: 'table.booked' })).status).toBe(409);
  });

  it('rejects badly formatted names', async () => {
    const admin = await loginAs('admin@example.com');

    for (const name of ['Order Paid', 'ORDER.PAID', 'orderpaid', 'order.', '.paid']) {
      expect((await admin.post('/api/admin/event-types').send({ name })).status).toBe(422);
    }
  });

  it('updates description and is_active, but never the name', async () => {
    const admin = await loginAs('admin@example.com');
    const existing = eventType({});
    jest.mocked(findEventType).mockResolvedValue(existing);
    jest
      .mocked(updateEventType)
      .mockImplementation(async ({ eventType: record, changes }) => ({ ...record, ...changes }) as EventType);

    const deactivated = await admin.patch('/api/admin/event-types/order.paid').send({ is_active: false });
    expect(deactivated.status).toBe(200);
    expect(deactivated.body.data.is_active).toBe(false);

    const rename = await admin.patch('/api/admin/event-types/order.paid').send({ name: 'order.completed' });
    expect(rename.status).toBe(422);
    expect((await admin.patch('/api/admin/event-types/order.paid').send({})).status).toBe(422);
    expect(updateEventType).toHaveBeenCalledTimes(1);
  });

  it('returns 404 for an unknown type', async () => {
    const admin = await loginAs('admin@example.com');
    jest.mocked(findEventType).mockResolvedValue(null);

    expect((await admin.patch('/api/admin/event-types/order.unknown').send({ is_active: false })).status).toBe(404);
  });
});
