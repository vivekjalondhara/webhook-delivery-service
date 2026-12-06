// ** Common **
import { errorDetails, logger } from './logger';
import { redis } from './redis';

// Tells every worker that an endpoint's signing secrets changed (rotation), so each drops its in-process
// copy at once. Pub/Sub is not durable: a worker that is disconnected misses the message, so the cache
// also has a short TTL (SIGNING_SECRET_CACHE_SECONDS) and is cleared whenever the subscriber reconnects.
const SECRETS_CHANGED_CHANNEL = 'webhook:v1:invalidate:endpoint-secrets';

// API side, after the rotation committed. Rejects if Redis is down: the caller logs it, and the worst
// case is an old secret set used for up to the TTL.
export const publishSecretsChanged = async (endpointId: string): Promise<void> => {
  await redis.publish(SECRETS_CHANGED_CHANNEL, endpointId);
};

// Worker side. `onChange(endpointId)` for one endpoint, `onReset()` after a (re)connect, when messages
// may have been missed. Returns a function that closes the subscriber connection.
export const subscribeSecretsChanged = (handlers: {
  onChange: (endpointId: string) => void;
  onReset: () => void;
}): (() => Promise<void>) => {
  const subscriber = redis.duplicate();
  subscriber.on('error', (error: unknown) => logger.warn('Invalidation subscriber error', errorDetails(error)));
  subscriber.on('ready', handlers.onReset);
  // Not awaited: Redis down at start must not stop the worker; node-redis reconnects and resubscribes.
  subscriber
    .connect()
    .then(() => subscriber.subscribe(SECRETS_CHANGED_CHANNEL, handlers.onChange))
    .catch((error: unknown) =>
      logger.warn('Invalidation subscribe failed; relying on the cache TTL', errorDetails(error)),
    );
  return async () => {
    if (subscriber.isOpen) await subscriber.close();
  };
};
