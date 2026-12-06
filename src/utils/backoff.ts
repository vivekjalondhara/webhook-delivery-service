// Wait before the next try after `failedTries` failures (1 = first failure).
// The schedule's last value repeats. ±10% jitter so endpoints that failed together do not all retry
// at the same instant when they come back.
export const retryDelayMs = (params: { failedTries: number; scheduleMs: number[]; random?: () => number }): number => {
  const { failedTries, scheduleMs, random = Math.random } = params;
  const base = scheduleMs[Math.min(failedTries, scheduleMs.length) - 1];
  const jitter = 1 + (random() * 2 - 1) * 0.1;
  return Math.round(base * jitter);
};
