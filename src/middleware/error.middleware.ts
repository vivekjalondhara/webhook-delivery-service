// ** Core **
import type { ErrorRequestHandler } from 'express';

// ** Packages **
import {
  ClientClosedError,
  ClientOfflineError,
  ConnectionTimeoutError,
  SocketClosedUnexpectedlyError,
  SocketTimeoutError,
} from 'redis';
import {
  ConnectionError,
  ForeignKeyConstraintError,
  TimeoutError as DatabaseTimeoutError,
  UniqueConstraintError,
  ValidationError as DatabaseValidationError,
} from 'sequelize';

// ** Common **
import { generalResponse } from '@/common/general-response';
import { HttpError } from '@/common/http-error';
import { logError } from '@/common/logger';

// ** Constants **
import { COMMON_MESSAGES } from '@/constants/common.constant';

const { ERROR } = COMMON_MESSAGES;

// Redis unreachable (the session store): our outage, not a bug in the request.
const REDIS_DOWN_ERRORS = [
  ClientClosedError,
  ClientOfflineError,
  ConnectionTimeoutError,
  SocketClosedUnexpectedlyError,
  SocketTimeoutError,
];

// Express's body parser marks the caller's mistakes (bad JSON, unsupported encoding or charset, a
// broken gzip body, too large) with expose: true and a 4xx status. Anything else is not the caller's.
const clientErrorOf = (error: unknown): { status: number; type?: string } | null => {
  if (typeof error !== 'object' || error === null) return null;
  const { expose, status, type } = error as { expose?: unknown; status?: unknown; type?: unknown };
  if (expose !== true || typeof status !== 'number' || status < 400 || status > 499) return null;
  return { status, type: typeof type === 'string' ? type : undefined };
};

// Maps any error to a status and a message that is safe to show the caller. Never the error's own
// text: it can hold SQL, table names or hostnames.
const toHttpError = (error: unknown): HttpError => {
  if (error instanceof HttpError) return error;

  const clientError = clientErrorOf(error);
  if (clientError) {
    const { status, type } = clientError;
    if (type === 'entity.parse.failed') return new HttpError(400, ERROR.INVALID_JSON);
    if (status === 413) return new HttpError(413, ERROR.BODY_TOO_LARGE);
    if (status === 415) return new HttpError(415, ERROR.UNSUPPORTED_CONTENT);
    return new HttpError(status, ERROR.BAD_REQUEST);
  }

  // UniqueConstraintError is a kind of ValidationError: it must be checked first.
  if (error instanceof UniqueConstraintError) return new HttpError(409, ERROR.ALREADY_EXISTS);
  if (error instanceof DatabaseValidationError) return new HttpError(422, ERROR.INVALID_INPUT);
  if (error instanceof ForeignKeyConstraintError) return new HttpError(422, ERROR.REFERENCE_NOT_FOUND);

  // Database or Redis down or too slow (includes waiting too long for a pool connection).
  if (error instanceof ConnectionError || error instanceof DatabaseTimeoutError)
    return new HttpError(503, ERROR.SERVICE_UNAVAILABLE);
  if (REDIS_DOWN_ERRORS.some((RedisError) => error instanceof RedisError))
    return new HttpError(503, ERROR.SERVICE_UNAVAILABLE);

  return new HttpError(500, ERROR.INTERNAL);
};

// The one place every request error ends up (controllers call next(error)).
export const errorMiddleware: ErrorRequestHandler = (error: unknown, req, res, next) => {
  if (res.headersSent) return next(error);

  const { status, message } = toHttpError(error);

  // logError writes each error once: skipped here when a service or controller catch already logged
  // it. 4xx as a warning, 5xx as an error with the stack. Path without the query string (it can hold
  // private values); the request id is added to the line automatically.
  const path = req.originalUrl.split('?')[0];
  logError({ message: 'Request failed', error, context: { method: req.method, path, status } });

  return generalResponse({ res, data: null, message, responseType: 'error', toast: false, statusCode: status });
};
