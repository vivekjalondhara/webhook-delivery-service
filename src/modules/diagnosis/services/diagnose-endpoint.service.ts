// ** Config **
import { env } from '@/config/env';

// ** Common **
import { HttpError } from '@/common/http-error';
import { logError, logger } from '@/common/logger';
import { redis } from '@/common/redis';

// ** Constants **
import { ENDPOINT_MESSAGES } from '@/modules/endpoints/constants/endpoint.constant';

// ** Repositories **
import { listRecentEndpointAttempts } from '@/db/repositories/delivery-attempt.repository';
import { findOwnedEndpoint } from '@/db/repositories/endpoint.repository';

// ** Facts **
import { buildFacts } from '@/modules/diagnosis/facts/diagnosis-facts.builder';

// ** Prompts **
import { PROMPT_VERSION } from '@/modules/diagnosis/prompts/diagnosis.system-prompt';

// ** Providers **
import { createProvider, withCircuitBreaker, withConcurrencyLimit } from '@/modules/diagnosis/providers';

// ** Services **
import { runDiagnosis } from './diagnosis-runner.service';
import { diagnosisFingerprint } from './diagnosis-fingerprint';
import { acquireDiagnosisLock, releaseDiagnosisLock } from './diagnosis-lock';

// ** Types **
import type { DiagnosisDto, DiagnosisLock, DiagnosisProvider, DiagnosisRun } from '@/types/diagnosis.types';

const FALLBACK_CACHE_SECONDS = 60;
const BREAKER = { failures: 5, pauseMs: 60_000 };
const LOCK_POLL_MS = 100;

let provider: DiagnosisProvider | null = null;
const inFlight = new Map<string, Promise<DiagnosisRun>>();

const getProvider = (): DiagnosisProvider => {
  if (!provider) {
    const baseProvider = createProvider(env.diagnosis);
    const limitedProvider = withConcurrencyLimit({
      provider: baseProvider,
      maxConcurrent: env.diagnosis.maxConcurrent,
    });
    provider = withCircuitBreaker({ provider: limitedProvider, ...BREAKER });
  }
  return provider;
};

const readCache = async (key: string): Promise<DiagnosisDto | null> => {
  try {
    const cached = await redis.get(key);
    return cached ? (JSON.parse(cached) as DiagnosisDto) : null;
  } catch (error) {
    logError({ message: 'Diagnosis cache read failed', error, context: { key } });
    return null;
  }
};

const writeCache = async (params: { key: string; value: DiagnosisDto; seconds: number }): Promise<void> => {
  const { key, value, seconds } = params;
  if (seconds <= 0) return;

  try {
    const serialized = JSON.stringify(value);
    const expiration = { type: 'EX' as const, value: seconds };
    await redis.set(key, serialized, { expiration });
  } catch (error) {
    logError({ message: 'Diagnosis cache write failed', error, context: { key } });
  }
};

const waitForCachedDiagnosis = async (params: { key: string; timeoutMs: number }): Promise<DiagnosisDto | null> => {
  const { key, timeoutMs } = params;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS));
    const cached = await readCache(key);
    if (cached) return { ...cached, cached: true };
  }
  return null;
};

export const diagnosisCacheKey = (params: {
  userId: string;
  endpointId: string;
  latestAttemptId: string;
  endpointStatus: string;
  model: string;
  fingerprint?: string;
}): string => {
  const { userId, endpointId, latestAttemptId, endpointStatus, model } = params;
  const fingerprint = params.fingerprint ?? latestAttemptId;
  const parts = ['diagnosis', PROMPT_VERSION, model, userId, endpointId, endpointStatus, fingerprint];
  return parts.join(':');
};

export const diagnoseEndpoint = async (params: { userId: string; endpointId: string }): Promise<DiagnosisDto> => {
  const { userId, endpointId } = params;
  const context = { userId, endpointId };

  try {
    const endpoint = await findOwnedEndpoint({ userId, id: endpointId });
    if (!endpoint) throw new HttpError(404, ENDPOINT_MESSAGES.ERROR.NOT_FOUND);

    const attempts = await listRecentEndpointAttempts({ endpointId, limit: env.diagnosis.maxAttempts });
    const currentProvider = getProvider();
    const now = new Date();
    const facts = buildFacts({ endpoint, attempts, timeoutMs: env.deliveryTimeoutMs, now });
    const latestAttemptId = attempts[0]?.id ?? 'none';
    const model = `${currentProvider.name}/${currentProvider.model}`;
    const fingerprint = diagnosisFingerprint(facts);
    const cacheKey = diagnosisCacheKey({
      userId,
      endpointId,
      latestAttemptId,
      endpointStatus: endpoint.status,
      model,
      fingerprint,
    });
    const cached = await readCache(cacheKey);
    if (cached) return { ...cached, cached: true };

    const existing = inFlight.get(cacheKey);
    let lock: DiagnosisLock | null = null;
    if (!existing) {
      const acquired = await acquireDiagnosisLock({ cacheKey, ttlMs: env.diagnosis.timeoutMs + 2_000 });
      if (acquired === false) {
        const lockedResult = await waitForCachedDiagnosis({
          key: cacheKey,
          timeoutMs: env.diagnosis.timeoutMs + 1_000,
        });
        if (lockedResult) return lockedResult;
      } else if (acquired) {
        lock = acquired;
      }
    }
    const runPromise =
      existing ?? runDiagnosis({ facts, provider: currentProvider, timeoutMs: env.diagnosis.timeoutMs });
    if (!existing) inFlight.set(cacheKey, runPromise);

    let run;
    try {
      run = await runPromise;
    } catch (error) {
      if (lock) await releaseDiagnosisLock(lock);
      throw error;
    } finally {
      if (!existing) inFlight.delete(cacheKey);
    }
    const modelName = run.source === 'model' ? currentProvider.model : null;
    const result: DiagnosisDto = {
      ...run.diagnosis,
      source: run.source,
      model: modelName,
      fallback_reason: run.fallbackReason,
      based_on: { attempts: facts.attempts, from: facts.first_attempt_at, to: facts.last_attempt_at },
      generated_at: now.toISOString(),
      cached: false,
    };
    const modelFailed = run.source === 'fallback' && run.fallbackReason !== 'no_failures';
    const cacheSeconds = modelFailed
      ? Math.min(FALLBACK_CACHE_SECONDS, env.diagnosis.cacheSeconds)
      : env.diagnosis.cacheSeconds;
    await writeCache({ key: cacheKey, value: result, seconds: cacheSeconds });
    if (lock) await releaseDiagnosisLock(lock);

    const logContext = {
      ...context,
      category: result.category,
      source: run.source,
      fallbackReason: run.fallbackReason,
      modelError: run.error,
      latencyMs: run.latencyMs,
    };
    logger.info('Endpoint diagnosed', logContext);
    return result;
  } catch (error) {
    logError({ message: 'Diagnose endpoint failed', error, context });
    throw error;
  }
};
