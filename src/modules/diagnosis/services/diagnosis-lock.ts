import { randomUUID } from 'node:crypto';
import { redis } from '@/common/redis';

// ** Types **
import type { DiagnosisLock } from '@/types/diagnosis.types';

const LOCK_PREFIX = 'diagnosis:lock:';

export const acquireDiagnosisLock = async (params: {
  cacheKey: string;
  ttlMs: number;
}): Promise<DiagnosisLock | null | false> => {
  const { cacheKey, ttlMs } = params;
  const lock = { key: `${LOCK_PREFIX}${cacheKey}`, owner: randomUUID() };
  try {
    const result = await redis.set(lock.key, lock.owner, { NX: true, expiration: { type: 'PX', value: ttlMs } });
    if (result === 'OK') return lock;
    if (result === null) return false;
    return null;
  } catch {
    return null;
  }
};

export const releaseDiagnosisLock = async (lock: DiagnosisLock): Promise<void> => {
  try {
    const owner = await redis.get(lock.key);
    if (owner === lock.owner) await redis.del([lock.key]);
  } catch {
    // The TTL is the recovery path when Redis is unavailable during release.
  }
};
