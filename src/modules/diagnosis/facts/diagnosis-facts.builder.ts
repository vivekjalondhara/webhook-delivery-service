// ** Utils **
import { redact, safeUrl, toPlainText } from '@/modules/diagnosis/safety/redact-sensitive-data';

// ** Types **
import type { AttemptInput, DiagnosisFacts, EndpointInput } from '@/types/diagnosis.types';

const RECENT_FAILURES = 5;
const SNIPPET_CHARS = 200;
const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

export const buildFacts = (params: {
  endpoint: EndpointInput;
  attempts: AttemptInput[];
  timeoutMs: number;
  now: Date;
}): DiagnosisFacts => {
  const { endpoint, attempts, timeoutMs, now } = params;
  const failed = attempts.filter((attempt) => attempt.error_class !== null);
  const lastSuccess = attempts.find((attempt) => attempt.error_class === null);
  const groups = new Map<string, DiagnosisFacts['failure_groups'][number]>();
  for (const attempt of failed) {
    const key = `${attempt.error_class}:${attempt.status_code}`;
    const group = groups.get(key) ?? { error_class: attempt.error_class, status_code: attempt.status_code, count: 0 };
    group.count += 1;
    groups.set(key, group);
  }
  const durations = attempts.map((attempt) => attempt.duration_ms);
  const latency = attempts.length ? { median: median(durations), max: Math.max(...durations) } : null;
  const recentFailures = failed.slice(0, RECENT_FAILURES).map((attempt) => {
    const plainText = attempt.response_snippet ? toPlainText(attempt.response_snippet).slice(0, SNIPPET_CHARS) : '';
    return {
      at: attempt.started_at.toISOString(),
      error_class: attempt.error_class,
      status_code: attempt.status_code,
      duration_ms: attempt.duration_ms,
      response: plainText ? redact(plainText) || null : null,
    };
  });
  const facts: DiagnosisFacts = {
    endpoint: {
      url: safeUrl(endpoint.url),
      status: endpoint.status,
      consecutive_failures: endpoint.consecutive_failures,
      circuit_open: endpoint.circuit_open_until !== null && endpoint.circuit_open_until > now,
      disabled_reason: endpoint.disabled_reason,
    },
    timeout_ms: timeoutMs,
    attempts: attempts.length,
    successes: attempts.length - failed.length,
    failures: failed.length,
    first_attempt_at: attempts.length ? attempts[attempts.length - 1].started_at.toISOString() : null,
    last_attempt_at: attempts.length ? attempts[0].started_at.toISOString() : null,
    last_success_at: lastSuccess ? lastSuccess.started_at.toISOString() : null,
    failure_groups: [...groups.values()].sort((a, b) => b.count - a.count),
    latency_ms: latency,
    recent_failures: recentFailures,
  };
  return facts;
};
