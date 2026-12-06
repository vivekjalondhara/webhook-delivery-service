// ** Common **
import { redis } from './redis';

const RELAY_LOCK_KEY = 'webhook-deliveries:relay-lock';

// "If I still own it, then act": one Lua script, which Redis runs atomically. With a separate GET
// and PEXPIRE (or GET and DEL) the lock could expire and pass to another worker between the two
// commands, and we would then renew or delete that worker's lock.
const RENEW_IF_OWNER = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) else return 0 end`;
const RELEASE_IF_OWNER = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end`;

// One relay at a time across all workers. true = `owner` holds the lock for the next ttlMs (taken now,
// or renewed because it already had it). If the holder dies the lock expires and another worker takes
// over. Rejects when Redis is down: the caller then runs the relay anyway. The lock is an optimisation
// (one reader of a large backlog), not what keeps deliveries correct: that is the claim in Postgres.
export const holdRelayLock = async (params: { owner: string; ttlMs: number }): Promise<boolean> => {
  const { owner, ttlMs } = params;
  const expiration = { type: 'PX', value: ttlMs } as const;
  const taken = await redis.set(RELAY_LOCK_KEY, owner, { expiration, condition: 'NX' });
  if (taken === 'OK') return true;
  const ttlArgument = String(ttlMs);
  const renewed = await redis.eval(RENEW_IF_OWNER, { keys: [RELAY_LOCK_KEY], arguments: [owner, ttlArgument] });
  return renewed === 1;
};

// On shutdown, so another worker takes over at once instead of after the lock expires.
export const releaseRelayLock = async (owner: string): Promise<void> => {
  await redis.eval(RELEASE_IF_OWNER, { keys: [RELAY_LOCK_KEY], arguments: [owner] });
};
