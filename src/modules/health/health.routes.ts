// ** Core **
import { Router, type RequestHandler } from 'express';

// ** Common **
import { generalResponse } from '@/common/general-response';
import { errorDetails, logger } from '@/common/logger';
import { redis } from '@/common/redis';

// ** Constants **
import { COMMON_MESSAGES } from '@/constants/common.constant';

// ** Database **
import { sequelize } from '@/db/sequelize';

export const healthRouter = Router();

// A dependency that hangs must not hang the probe: the balancer would wait instead of moving on.
const CHECK_TIMEOUT_MS = 2000;

// Set by server.ts on SIGTERM: ready answers 503 so the balancer stops sending new requests while
// the ones in progress finish.
let shuttingDown = false;
export const markShuttingDown = (): void => {
  shuttingDown = true;
};

const check = async (params: { name: string; probe: () => Promise<unknown> }): Promise<'ok' | 'down'> => {
  const { name, probe } = params;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${name} check timed out after ${CHECK_TIMEOUT_MS}ms`)),
      CHECK_TIMEOUT_MS,
    );
  });
  try {
    await Promise.race([probe(), timeout]);
    return 'ok';
  } catch (error) {
    logger.warn('Readiness check failed', { dependency: name, ...errorDetails(error) });
    return 'down';
  } finally {
    clearTimeout(timer);
  }
};

// Liveness: the process answers. Never checks dependencies, so a database outage does not make the
// orchestrator restart every API process (that would not fix the database).
const live: RequestHandler = (_req, res) => {
  const responseData = { status: 'ok' as const };
  const message = COMMON_MESSAGES.SUCCESS.HEALTHY;
  return generalResponse({ res, data: responseData, message, responseType: 'success', toast: false, statusCode: 200 });
};

healthRouter.get('/', live);
healthRouter.get('/live', live);

// Readiness: can this process serve requests now? Postgres and Redis (sessions) both answer, and
// it is not shutting down. 503 otherwise, so the balancer sends traffic elsewhere.
healthRouter.get('/ready', async (_req, res) => {
  const [database, redisStatus] = await Promise.all([
    check({ name: 'database', probe: () => sequelize.authenticate() }),
    check({ name: 'redis', probe: () => redis.ping() }),
  ]);
  const ready = !shuttingDown && database === 'ok' && redisStatus === 'ok';
  const responseData = {
    status: ready ? 'ok' : 'unavailable',
    database,
    redis: redisStatus,
    shutting_down: shuttingDown,
  };
  if (ready) {
    const message = COMMON_MESSAGES.SUCCESS.READY;
    return generalResponse({
      res,
      data: responseData,
      message,
      responseType: 'success',
      toast: false,
      statusCode: 200,
    });
  }
  const message = COMMON_MESSAGES.ERROR.NOT_READY;
  return generalResponse({ res, data: responseData, message, responseType: 'error', toast: false, statusCode: 503 });
});
