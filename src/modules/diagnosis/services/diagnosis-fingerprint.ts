import { createHash } from 'node:crypto';
import type { DiagnosisFacts } from '@/types/diagnosis.types';

export const diagnosisFingerprint = (facts: DiagnosisFacts): string => {
  const signal = {
    endpoint: facts.endpoint,
    timeout_ms: facts.timeout_ms,
    failures: facts.failures,
    successes: facts.successes,
    failure_groups: facts.failure_groups,
    latency_ms: facts.latency_ms,
    recent_failures: facts.recent_failures.map(({ error_class, status_code, duration_ms, response }) => ({
      error_class,
      status_code,
      duration_ms,
      response,
    })),
  };
  return createHash('sha256').update(JSON.stringify(signal)).digest('hex');
};
