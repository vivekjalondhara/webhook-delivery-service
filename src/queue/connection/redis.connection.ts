// ** Packages **
import type { RedisOptions } from 'bullmq';

// ** Config **
import { env } from '@/config/env';

// Workers must wait for Redis to recover. Producers fail quickly so PostgreSQL relay recovery
// remains the source of truth when Redis is unavailable.
export const workerConnection = (): RedisOptions => ({
  url: env.redisUrl,
  maxRetriesPerRequest: null,
});

export const producerConnection = (): RedisOptions => ({
  url: env.redisUrl,
  maxRetriesPerRequest: 1,
});
