// ** Providers **
import { ModelApiError } from './chat-completions.provider';

// ** Types **
import type { DiagnosisProvider } from '@/types/diagnosis.types';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const withRateLimitRetry = (params: {
  provider: DiagnosisProvider;
  retries: number;
  waitMs: number;
}): DiagnosisProvider => {
  const { provider, retries, waitMs } = params;
  return {
    ...provider,
    complete: async (completeParams) => {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await provider.complete(completeParams);
        } catch (error) {
          const retryable = error instanceof ModelApiError && (error.status === 429 || error.status >= 500);
          if (!retryable || attempt >= retries) throw error;
          const delayMs = error.retryAfterMs ?? waitMs;
          await sleep(delayMs);
        }
      }
    },
  };
};

export const withCircuitBreaker = (params: {
  provider: DiagnosisProvider;
  failures: number;
  pauseMs: number;
}): DiagnosisProvider => {
  const { provider, failures, pauseMs } = params;
  let failuresInRow = 0;
  let pausedUntil = 0;
  return {
    ...provider,
    complete: async (completeParams) => {
      if (Date.now() < pausedUntil) throw new Error('Model paused after repeated failures');
      try {
        const answer = await provider.complete(completeParams);
        failuresInRow = 0;
        return answer;
      } catch (error) {
        failuresInRow += 1;
        if (failuresInRow >= failures) {
          pausedUntil = Date.now() + pauseMs;
          failuresInRow = 0;
        }
        throw error;
      }
    },
  };
};

export const withConcurrencyLimit = (params: {
  provider: DiagnosisProvider;
  maxConcurrent: number;
}): DiagnosisProvider => {
  const { provider, maxConcurrent } = params;
  let active = 0;
  const waiters: (() => void)[] = [];
  const acquire = async (): Promise<void> => {
    if (active < maxConcurrent) {
      active += 1;
      return;
    }
    await new Promise<void>((resolve) => waiters.push(resolve));
    active += 1;
  };
  const release = (): void => {
    active -= 1;
    waiters.shift()?.();
  };
  return {
    ...provider,
    complete: async (completeParams) => {
      await acquire();
      try {
        return await provider.complete(completeParams);
      } finally {
        release();
      }
    },
  };
};
