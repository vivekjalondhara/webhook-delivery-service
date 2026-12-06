// ** Core **
import { AsyncLocalStorage } from 'node:async_hooks';

// ** Packages **
import { createLogger, format, transports } from 'winston';

// ** Common **
import { HttpError } from './http-error';

// Holds the current request's id, so every log line written while handling it gets the id automatically.
export const requestContext = new AsyncLocalStorage<{ requestId: string }>();

const addRequestId = format((info) => {
  const store = requestContext.getStore();
  if (store && !info.requestId) info.requestId = store.requestId;
  return info;
});

// Fields whose value never goes into a log, whoever passes them (compared without case, "-" or "_").
// A safety net: code logs ids and counts, not bodies or headers.
const SENSITIVE_KEYS = new Set([
  'password',
  'passwordhash',
  'token',
  'accesstoken',
  'refreshtoken',
  'publishertoken',
  'authorization',
  'cookie',
  'setcookie',
  'apikey',
  'secret',
  'signingsecret',
  'sessionsecret',
  'signature',
  'webhooksignature',
]);
const isSensitive = (key: string): boolean => SENSITIVE_KEYS.has(key.toLowerCase().replace(/[-_]/g, ''));

const MAX_DEPTH = 4;
const maskValue = (params: { value: unknown; depth: number }): unknown => {
  const { value, depth } = params;
  if (depth >= MAX_DEPTH || value === null || typeof value !== 'object') return value;
  const nextDepth = depth + 1;
  if (Array.isArray(value)) return value.map((item) => maskValue({ value: item, depth: nextDepth }));
  if (Object.getPrototypeOf(value) !== Object.prototype) return value; // Dates, Errors...: left as they are
  const entries = Object.entries(value).map(([key, item]) => {
    const masked = isSensitive(key) ? '[redacted]' : maskValue({ value: item, depth: nextDepth });
    return [key, masked];
  });
  return Object.fromEntries(entries);
};

const redactSensitive = format((info) => {
  for (const key of Object.keys(info)) {
    info[key] = isSensitive(key) ? '[redacted]' : maskValue({ value: info[key], depth: 1 });
  }
  return info;
});

// JSON lines: easy to search in any log tool. LOG_LEVEL: error | warn | info | debug.
export const logger = createLogger({
  level: process.env.LOG_LEVEL || 'info',
  silent: process.env.NODE_ENV === 'test',
  defaultMeta: { service: process.env.SERVICE_NAME || 'api' },
  format: format.combine(addRequestId(), redactSensitive(), format.timestamp(), format.json()),
  transports: [new transports.Console()],
});

// Turns any thrown value into fields a log line can show (an Error serializes to {} otherwise).
// Keeps the cause when one error wraps another (new Error('...', { cause })).
export const errorDetails = (error: unknown): { error: string; stack?: string; cause?: string } => {
  if (error instanceof Error) {
    const { cause: wrapped } = error as { cause?: unknown }; // ES2022 field; target is ES2021
    const cause = wrapped === undefined ? undefined : errorDetails(wrapped).error;
    return { error: error.message, stack: error.stack, ...(cause !== undefined && { cause }) };
  }
  if (typeof error === 'string') return { error };
  try {
    return { error: JSON.stringify(error) ?? String(error) }; // a thrown object: its fields, not "[object Object]"
  } catch {
    return { error: String(error) }; // circular
  }
};

// Errors already logged. A WeakSet, not a mark on the error: a frozen error cannot take a mark
// (defineProperty would throw inside the catch and hide the real error), and entries go away
// with the error.
const loggedErrors = new WeakSet<object>();

const isHttpStatus = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599;

// The status the caller gets: our HttpError; an Express/body-parser error that says it is the
// caller's fault (http-errors sets expose: true on 4xx); else what the error middleware decided.
// Not any "status" field: an outbound call failing with 404 is our 500, not the caller's 404.
const statusOf = (params: { error: unknown; context: Record<string, unknown> }): number | undefined => {
  const { error, context } = params;
  if (error instanceof HttpError) return error.status;
  if (typeof error === 'object' && error !== null && (error as { expose?: unknown }).expose === true) {
    const { status, statusCode } = error as { status?: unknown; statusCode?: unknown };
    const found = status ?? statusCode;
    if (isHttpStatus(found)) return found;
  }
  return isHttpStatus(context.status) ? context.status : undefined;
};

// Call this in every catch block. An error passes through several catches (service, controller,
// error middleware) but is logged only once: at the first catch, which has the most context.
// Expected errors (HttpError, or anything answered with a 4xx status such as bad JSON) are warnings;
// anything else is an error with its stack.
export const logError = (params: { message: string; error: unknown; context?: Record<string, unknown> }): void => {
  const { message, error, context = {} } = params;
  if (typeof error === 'object' && error !== null) {
    if (loggedErrors.has(error)) return;
    loggedErrors.add(error);
  }

  const status = statusOf({ error, context });
  const details = errorDetails(error);
  if (status !== undefined && status < 500) {
    logger.warn(message, { ...context, status, reason: details.error });
  } else {
    logger.error(message, { ...context, ...(status !== undefined && { status }), ...details });
  }
};
