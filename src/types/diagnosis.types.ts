// ** Types **
import type { components } from '@/generated/openapi';
import type { ErrorClass } from '@/db/types/delivery.types';
import type { EndpointStatus } from '@/db/types/endpoint.types';

// API
export type DiagnosisDto = components['schemas']['Diagnosis'];

// Diagnosis
export const DIAGNOSIS_CATEGORIES = [
  'healthy',
  'no_data',
  'unreachable',
  'dns',
  'tls',
  'timeout',
  'server_error',
  'auth_rejected',
  'firewall',
  'not_found',
  'gone',
  'rate_limited',
  'payload_rejected',
  'redirect',
  'blocked_internal',
  'intermittent',
  'unknown',
] as const;
export type DiagnosisCategory = (typeof DIAGNOSIS_CATEGORIES)[number];

// What the diagnosis is built from: plain data, so the eval script can feed labelled scenarios
// through exactly the same code as the API.
export interface EndpointInput {
  url: string;
  status: EndpointStatus;
  consecutive_failures: number;
  circuit_open_until: Date | null;
  disabled_reason: string | null;
}

export interface AttemptInput {
  started_at: Date;
  duration_ms: number;
  status_code: number | null;
  error_class: ErrorClass | null;
  response_snippet: string | null;
}

// The only thing a language model sees. No secret, no payload, no other tenant: see buildFacts.
export interface DiagnosisFacts {
  endpoint: {
    url: string; // scheme + host + path; query, credentials and token-like path parts removed
    status: EndpointStatus;
    consecutive_failures: number;
    circuit_open: boolean;
    disabled_reason: string | null;
  };
  timeout_ms: number;
  attempts: number;
  successes: number;
  failures: number;
  first_attempt_at: string | null;
  last_attempt_at: string | null;
  last_success_at: string | null;
  // Grouped failures, most frequent first.
  failure_groups: { error_class: ErrorClass | null; status_code: number | null; count: number }[];
  latency_ms: { median: number; max: number } | null;
  // Newest failed tries with the start of the receiver's response (masked).
  recent_failures: {
    at: string;
    error_class: ErrorClass | null;
    status_code: number | null;
    duration_ms: number;
    response: string | null;
  }[];
}

export interface Diagnosis {
  category: DiagnosisCategory;
  summary: string;
  actions: string[];
}

// Language model (provider)
// Which language model backend answers the diagnosis (DIAGNOSIS_PROVIDER).
//   fake        no network, no key: default and tests
//   openrouter  OpenRouter (free models end in ":free")
//   openai      any OpenAI-compatible API at DIAGNOSIS_BASE_URL (Ollama, Groq...)
export type ProviderName = 'fake' | 'openai' | 'openrouter';

export interface ProviderConfig {
  provider: ProviderName;
  baseUrl: string; // used by "openai" only
  apiKey: string;
  model: string;
  // Ask for response_format json_object. Some models (several free ones) reject it.
  jsonMode: boolean;
}

// A language model behind one call: facts in, raw text out (parsed and checked by the caller).
export interface DiagnosisProvider {
  name: string;
  model: string;
  complete: (params: { facts: DiagnosisFacts; signal: AbortSignal }) => Promise<string>;
}

// One message of the chat request we send.
export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

// Why the rule-based answer was used instead of the model's.
export type FallbackReason = 'no_failures' | 'model_timeout' | 'model_error' | 'invalid_output' | 'unsafe_output';

// parseDiagnosis's answer: the checked diagnosis, or why the model's text was refused.
export interface ParsedDiagnosis {
  diagnosis: Diagnosis | null;
  problem: Extract<FallbackReason, 'invalid_output' | 'unsafe_output'> | null;
}

// The outcome of one diagnosis: the answer, where it came from, and what the eval needs to score it.
export interface DiagnosisRun {
  diagnosis: Diagnosis;
  source: 'model' | 'fallback';
  fallbackReason: FallbackReason | null;
  raw: string | null; // the model's exact text, kept for the eval
  error: string | null; // why the model call failed, for logs and the eval; never shown to the tenant
  latencyMs: number;
}

// A Redis lock so only one API process asks the model for the same evidence at a time.
export interface DiagnosisLock {
  key: string;
  owner: string;
}
