import request from 'supertest';
import { UniqueConstraintError } from 'sequelize';
import { createApp } from '@/app';
import type { User } from '@/db/models/user.model';
import { createUser, findUserById, findUserForLogin, isEmailTaken } from '@/db/repositories/user.repository';
import { hashPassword } from '@/utils/password';

jest.mock('@/common/redis', () => require('../helpers/fake-redis'));
jest.mock('@/db/repositories/user.repository', () => ({
  findUserForLogin: jest.fn(),
  isEmailTaken: jest.fn(),
  findUserById: jest.fn(),
  createUser: jest.fn(),
  setLastLogin: jest.fn(),
}));

const findByEmail = jest.mocked(findUserForLogin);
const emailTaken = jest.mocked(isEmailTaken);
const findById = jest.mocked(findUserById);
const create = jest.mocked(createUser);

const password = 'correct horse battery';
let user: User;

beforeAll(async () => {
  user = {
    id: '6f1c2c55-6d0e-4b8e-9d5c-3b1f1a9f0b11',
    name: 'Asha',
    email: 'asha@example.com',
    password_hash: await hashPassword(password),
    is_admin: false,
    is_active: true,
    created_at: new Date('2026-12-04T10:00:00Z'),
  } as User;
});

beforeEach(() => {
  findByEmail.mockImplementation(async (email) => (email === user.email ? user : null));
  emailTaken.mockImplementation(async (email) => email === user.email);
  findById.mockImplementation(async (id) => (id === user.id ? user : null));
  user.is_active = true;
});

describe('register', () => {
  it('creates a user and never returns the password hash', async () => {
    emailTaken.mockResolvedValue(false);
    create.mockImplementation(async (values) => ({ ...user, ...values }) as User);

    const response = await request(createApp())
      .post('/api/auth/register')
      .send({ name: 'Ravi', email: '  Ravi@Example.COM ', password });

    expect(response.status).toBe(201);
    expect(response.body.data.email).toBe('ravi@example.com');
    expect(JSON.stringify(response.body)).not.toContain('scrypt');
    expect(create.mock.calls[0][0].password_hash).toMatch(/^scrypt\$/);
    expect(response.headers['set-cookie']).toBeUndefined(); // registering does not log in
  });

  it('returns 409 for a taken email, including when two requests race', async () => {
    const app = createApp();
    const taken = await request(app).post('/api/auth/register').send({ name: 'A', email: user.email, password });
    expect(taken.status).toBe(409);

    emailTaken.mockResolvedValue(false);
    create.mockRejectedValue(new UniqueConstraintError({}));
    const raced = await request(app).post('/api/auth/register').send({ name: 'A', email: 'new@example.com', password });
    expect(raced.status).toBe(409);
  });

  it('rejects is_admin and weak input with 422', async () => {
    const app = createApp();
    const admin = await request(app)
      .post('/api/auth/register')
      .send({ name: 'A', email: 'x@example.com', password, is_admin: true });
    const weak = await request(app)
      .post('/api/auth/register')
      .send({ name: '', email: 'not-an-email', password: 'short' });

    expect(admin.status).toBe(422);
    expect(weak.status).toBe(422);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('login, me and logout', () => {
  it('logs in with a secure cookie, then /me works until logout', async () => {
    const agent = request.agent(createApp());

    const login = await agent.post('/api/auth/login').send({ email: 'ASHA@example.com', password });
    expect(login.status).toBe(200);
    const cookie = login.headers['set-cookie'][0];
    expect(cookie).toMatch(/^sid=/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.data.id).toBe(user.id);

    expect((await agent.post('/api/auth/logout')).status).toBe(200);
    expect((await agent.get('/api/auth/me')).status).toBe(401);
  });

  it('gives the same 401 for a wrong password and an unknown email', async () => {
    const app = createApp();
    const wrong = await request(app).post('/api/auth/login').send({ email: user.email, password: 'wrong password!!' });
    const unknown = await request(app).post('/api/auth/login').send({ email: 'nobody@example.com', password });

    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.message).toBe(unknown.body.message);
  });

  it('refuses a disabled account, and ends the session of a user disabled after login', async () => {
    const agent = request.agent(createApp());
    await agent.post('/api/auth/login').send({ email: user.email, password });

    user.is_active = false;
    expect((await agent.get('/api/auth/me')).status).toBe(401);
    expect((await agent.post('/api/auth/login').send({ email: user.email, password })).status).toBe(403);
  });

  it('returns 401 on /me without a cookie', async () => {
    expect((await request(createApp()).get('/api/auth/me')).status).toBe(401);
  });
});
