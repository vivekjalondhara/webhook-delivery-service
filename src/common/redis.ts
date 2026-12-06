// ** Packages **
import { createClient } from 'redis';

// ** Config **
import { env } from '@/config/env';

// ** Common **
import { errorDetails, logger } from './logger';

// Stores login sessions (see DECISIONS.md).
export const redis = createClient({
  url: env.redisUrl,
  disableOfflineQueue: true,
  socket: {
    connectTimeout: 5000,
    reconnectStrategy: (retries) => Math.min(100 * 2 ** retries, 5000),
  },
});

redis.on('ready', () => logger.info('Redis connected'));
redis.on('reconnecting', () => logger.warn('Redis reconnecting'));
redis.on('error', (error: unknown) => logger.error('Redis connection error', errorDetails(error)));
