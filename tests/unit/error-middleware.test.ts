import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';

import type { NextFunction, Request, Response } from 'express';
import { ClientClosedError, ClientOfflineError } from 'redis';
import {
  ConnectionAcquireTimeoutError,
  ConnectionError,
  ForeignKeyConstraintError,
  UniqueConstraintError,
  ValidationError,
} from 'sequelize';
import request from 'supertest';

import { createApp } from '@/app';
import { HttpError } from '@/common/http-error';
import { COMMON_MESSAGES } from '@/constants/common.constant';
import { errorMiddleware } from '@/middleware/error.middleware';

const { ERROR } = COMMON_MESSAGES;

// Runs the middleware on one error and returns what the caller would get.
const answer = (error: unknown) => {
  const res = { headersSent: false, status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  const req = { method: 'POST', originalUrl: '/api/x?token=secret' } as Request;
  errorMiddleware(error, req, res as unknown as Response, jest.fn() as NextFunction);
  return { status: res.status.mock.calls[0][0] as number, message: res.json.mock.calls[0][0].message as string };
};

describe('errorMiddleware mapping', () => {
  it.each([
    ['our own HttpError', new HttpError(404, 'Not here.'), 404, 'Not here.'],
    ['duplicate row', new UniqueConstraintError({}), 409, ERROR.ALREADY_EXISTS],
    [
      'model validation',
      new ValidationError('notNull Violation: users.name cannot be null', []),
      422,
      ERROR.INVALID_INPUT,
    ],
    ['missing referenced row', new ForeignKeyConstraintError({}), 422, ERROR.REFERENCE_NOT_FOUND],
    ['database down', new ConnectionError(new Error('ECONNREFUSED')), 503, ERROR.SERVICE_UNAVAILABLE],
    [
      'database pool exhausted',
      new ConnectionAcquireTimeoutError(new Error('timeout')),
      503,
      ERROR.SERVICE_UNAVAILABLE,
    ],
    ['Redis closed (sessions)', new ClientClosedError(), 503, ERROR.SERVICE_UNAVAILABLE],
    ['Redis offline (sessions)', new ClientOfflineError(), 503, ERROR.SERVICE_UNAVAILABLE],
    ['a bug', new TypeError("Cannot read properties of undefined (reading 'id')"), 500, ERROR.INTERNAL],
    ['a thrown string', 'boom', 500, ERROR.INTERNAL],
  ])('%s', (_name, error, status, message) => {
    expect(answer(error)).toEqual({ status, message });
  });

  it('never shows the error text (SQL, table names) to the caller', () => {
    const { message } = answer(new Error('relation "users" does not exist at SELECT * FROM users'));
    expect(message).toBe(ERROR.INTERNAL);
  });
});

// The caller's own malformed requests: 4xx with a clear message, never 500.
describe('request body errors', () => {
  const post = () => request(createApp()).post('/api/auth/login').set('content-type', 'application/json');

  it('invalid JSON: 400', async () => {
    const res = await post().send('{bad');
    expect([res.status, res.body.message]).toEqual([400, ERROR.INVALID_JSON]);
  });

  it('unsupported compression: 415', async () => {
    const res = await post().set('content-encoding', 'br').send('{"a":1}');
    expect([res.status, res.body.message]).toEqual([415, ERROR.UNSUPPORTED_CONTENT]);
  });

  it('unsupported charset: 415', async () => {
    const res = await post().set('content-type', 'application/json; charset=latin1').send('{"a":1}');
    expect([res.status, res.body.message]).toEqual([415, ERROR.UNSUPPORTED_CONTENT]);
  });

  it('a gzip body that is not gzip: 400', async () => {
    const res = await post().set('content-encoding', 'gzip').send('not gzip');
    expect([res.status, res.body.message]).toEqual([400, ERROR.BAD_REQUEST]);
  });

  it('a real gzip body is accepted (reaches validation)', async () => {
    // Raw request: supertest would JSON-encode a Buffer body.
    const server = createApp().listen(0);
    const { port } = server.address() as AddressInfo;
    const body = gzipSync('{}');
    const status = await new Promise<number>((resolve, reject) => {
      const headers = { 'content-type': 'application/json', 'content-encoding': 'gzip', 'content-length': body.length };
      const outgoing = httpRequest({ port, method: 'POST', path: '/api/auth/login', headers }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      outgoing.on('error', reject);
      outgoing.end(body);
    });
    server.close();
    expect(status).toBe(422); // parsed fine; {} then fails validation
  });

  it('too large: 413', async () => {
    const res = await post().send(JSON.stringify({ email: 'x'.repeat(1_100_000) }));
    expect([res.status, res.body.message]).toEqual([413, ERROR.BODY_TOO_LARGE]);
  });
});
