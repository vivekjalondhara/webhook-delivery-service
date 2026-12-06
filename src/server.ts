// ** Config **
import { env } from './config/env';

// ** Common **
import { errorDetails, logger } from './common/logger';
import { closeQueue } from './queue';
import { redis } from './common/redis';

// ** App **
import { createApp } from './app';

// ** Database **
import { sequelize } from './db/sequelize';

// ** Routes **
import { markShuttingDown } from './modules/health/health.routes';

// Under Docker's default 10 s stop grace period.
const SHUTDOWN_TIMEOUT_MS = 8000;

const start = async () => {
  await sequelize.authenticate();
  logger.info('Database connected');
  await redis.connect();

  const server = createApp().listen(env.port, () => logger.info('Server listening', { port: env.port }));

  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return; // SIGINT then SIGTERM must not close everything twice
    stopping = true;
    logger.info('Shutting down', { signal });
    markShuttingDown(); // readiness answers 503 from now on
    // A request that never ends must not hold shutdown open: cut it off before Docker's SIGKILL (10 s),
    // so the database and Redis are still closed cleanly. Nothing is lost: a publish either committed or the publisher retries.
    setTimeout(() => {
      logger.warn('Shutdown timed out; closing open connections', { timeoutMs: SHUTDOWN_TIMEOUT_MS });
      server.closeAllConnections();
    }, SHUTDOWN_TIMEOUT_MS).unref();
    server.close(async () => {
      try {
        // The publish queue's Redis connection too: left open, it keeps the process from exiting.
        await Promise.all([sequelize.close(), redis.isOpen ? redis.close() : Promise.resolve(), closeQueue()]);
        logger.info('Shutdown complete');
      } catch (error) {
        logger.error('Shutdown failed', errorDetails(error));
        process.exitCode = 1;
      }
    });
  };
  process.once('SIGINT', () => stop('SIGINT'));
  process.once('SIGTERM', () => stop('SIGTERM'));
};

// Log anything that would otherwise crash the process silently.
process.on('unhandledRejection', (reason) => logger.error('Unhandled promise rejection', errorDetails(reason)));

void start().catch(async (error: unknown) => {
  logger.error('Startup failed', errorDetails(error));
  process.exitCode = 1;
  if (redis.isOpen) redis.destroy();
  await Promise.allSettled([closeQueue(), sequelize.close()]);
});
