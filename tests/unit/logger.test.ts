// ** Common **
import { HttpError } from '@/common/http-error';
import { logError, logger, requestContext } from '@/common/logger';

describe('logError', () => {
  const warn = jest.spyOn(logger, 'warn').mockImplementation(() => logger);
  const error = jest.spyOn(logger, 'error').mockImplementation(() => logger);

  it('logs an expected HttpError as a warning, with its status and reason', () => {
    logError({
      message: 'Login failed',
      error: new HttpError(401, 'Invalid email or password'),
      context: { email: 'a@x.com' },
    });

    expect(warn).toHaveBeenCalledWith('Login failed', {
      email: 'a@x.com',
      status: 401,
      reason: 'Invalid email or password',
    });
    expect(error).not.toHaveBeenCalled();
  });

  it('logs an unexpected error with its stack', () => {
    logError({ message: 'Register failed', error: new Error('database down') });

    expect(error).toHaveBeenCalledWith(
      'Register failed',
      expect.objectContaining({ error: 'database down', stack: expect.any(String) }),
    );
  });

  it('logs the same error only once as it passes through several catch blocks', () => {
    const failure = new Error('boom');
    logError({ message: 'Service failed', error: failure });
    logError({ message: 'Controller failed', error: failure });
    logError({ message: 'Request failed', error: failure });

    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith('Service failed', expect.anything());
  });

  it('logs a frozen error without throwing, and still only once', () => {
    const frozen = Object.freeze(new Error('frozen'));
    expect(() => logError({ message: 'Failed', error: frozen })).not.toThrow();
    logError({ message: 'Failed again', error: frozen });
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("treats a body-parser style 4xx (expose: true) as the caller's fault", () => {
    const tooLarge = Object.assign(new Error('request entity too large'), { status: 413, expose: true });
    logError({ message: 'Request failed', error: tooLarge });
    expect(warn).toHaveBeenCalledWith('Request failed', { status: 413, reason: 'request entity too large' });
  });

  it('does not trust any "status" field: an outbound 404 is our server error', () => {
    const upstream = Object.assign(new Error('upstream answered 404'), { status: 404 });
    logError({ message: 'Model call failed', error: upstream });
    expect(error).toHaveBeenCalledWith(
      'Model call failed',
      expect.objectContaining({ error: 'upstream answered 404' }),
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it('shows a thrown object and an error cause as text', () => {
    logError({ message: 'Object thrown', error: { code: 'E_BAD', detail: 'x' } });
    expect(error).toHaveBeenCalledWith('Object thrown', { error: '{"code":"E_BAD","detail":"x"}' });
    logError({ message: 'Wrapped', error: Object.assign(new Error('save failed'), { cause: new Error('disk full') }) });
    expect(error).toHaveBeenLastCalledWith(
      'Wrapped',
      expect.objectContaining({ error: 'save failed', cause: 'disk full' }),
    );
  });
});

const captureLines = (run: () => void): Record<string, unknown>[] => {
  const lines: Record<string, unknown>[] = [];
  const write = jest.spyOn(logger.transports[0], 'log' as never).mockImplementation(((
    info: Record<string, unknown>,
    next: () => void,
  ) => {
    lines.push(info);
    next();
  }) as never);
  logger.silent = false;
  try {
    run();
  } finally {
    logger.silent = true;
    write.mockRestore();
  }
  return lines;
};

describe('sensitive fields in logs', () => {
  it('never writes passwords, tokens, secrets, cookies or auth headers, at any depth', () => {
    const [line] = captureLines(() =>
      logger.info('Something happened', {
        userId: 'u1',
        password: 'hunter2',
        headers: { Authorization: 'Bearer abc', cookie: 'sid=1', 'x-request-id': 'r1' },
        config: { api_key: 'sk-1', nested: [{ signing_secret: 'whsec_1', secretId: 's1' }] },
      }),
    );
    expect(line).toMatchObject({
      userId: 'u1',
      password: '[redacted]',
      headers: { Authorization: '[redacted]', cookie: '[redacted]', 'x-request-id': 'r1' },
      config: { api_key: '[redacted]', nested: [{ signing_secret: '[redacted]', secretId: 's1' }] },
    });
    expect(JSON.stringify(line)).not.toMatch(/hunter2|Bearer abc|sid=1|sk-1|whsec_1/);
  });
});

describe('request id in logs', () => {
  it('adds the current request id to every log line', () => {
    const lines: Record<string, unknown>[] = [];
    const transport = logger.transports[0];
    const write = jest.spyOn(transport, 'log' as never).mockImplementation(((
      info: Record<string, unknown>,
      next: () => void,
    ) => {
      lines.push(info);
      next();
    }) as never);
    logger.silent = false;

    requestContext.run({ requestId: 'req-123' }, () => logger.info('inside a request'));
    logger.info('outside a request');

    logger.silent = true;
    write.mockRestore();
    expect(lines[0]).toMatchObject({ message: 'inside a request', requestId: 'req-123' });
    expect(lines[1].requestId).toBeUndefined();
  });
});
