import { buildFacts } from '@/modules/diagnosis/facts/diagnosis-facts.builder';
import { ruleDiagnosis } from '@/modules/diagnosis/domain/diagnosis-rules';
import { diagnosisFingerprint } from '@/modules/diagnosis/services/diagnosis-fingerprint';
import type { AttemptInput, EndpointInput } from '@/types/diagnosis.types';

const endpoint: EndpointInput = {
  url: 'https://hooks.example.com/orders',
  status: 'active',
  consecutive_failures: 1,
  circuit_open_until: null,
  disabled_reason: null,
};

const attempt: AttemptInput = {
  started_at: new Date('2026-12-05T10:00:00Z'),
  duration_ms: 100,
  status_code: 500,
  error_class: 'http_5xx',
  response_snippet: null,
};

it('returns unknown when failures have no usable evidence', () => {
  const facts = buildFacts({
    endpoint,
    attempts: [{ ...attempt, error_class: null, status_code: null }],
    timeoutMs: 10_000,
    now: new Date(),
  });
  expect(ruleDiagnosis({ ...facts, failures: 1, failure_groups: [] }).category).toBe('unknown');
});

it('keeps the same fingerprint for the same failure pattern', () => {
  const facts = buildFacts({ endpoint, attempts: [attempt], timeoutMs: 10_000, now: new Date() });
  const changedTimestamp = { ...facts, last_attempt_at: '2026-12-05T11:00:00.000Z' };
  expect(diagnosisFingerprint(facts)).toBe(diagnosisFingerprint(changedTimestamp));
});

describe('response text refines the status code', () => {
  const categoryOf = (input: Partial<AttemptInput>) =>
    ruleDiagnosis(buildFacts({ endpoint, attempts: [{ ...attempt, ...input }], timeoutMs: 10_000, now: new Date() }))
      .category;

  it('calls a 403 from a firewall page firewall, not auth', () => {
    expect(
      categoryOf({
        status_code: 403,
        error_class: 'http_4xx',
        response_snippet: '<title>Attention Required! | Cloudflare</title><h1>Sorry, you have been blocked</h1>',
      }),
    ).toBe('firewall');
  });

  it('calls a 500 with a JSON parse error payload_rejected', () => {
    expect(categoryOf({ response_snippet: '{"error":"SyntaxError: Unexpected token { in JSON at position 0"}' })).toBe(
      'payload_rejected',
    );
  });

  it('keeps the status code answer when the text says nothing special', () => {
    expect(
      categoryOf({ status_code: 403, error_class: 'http_4xx', response_snippet: '{"error":"bad signature"}' }),
    ).toBe('auth_rejected');
    expect(categoryOf({ response_snippet: 'Internal Server Error' })).toBe('server_error');
  });
});
