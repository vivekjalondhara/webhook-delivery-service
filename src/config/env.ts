// ** Packages **
import 'dotenv/config';
import Joi from 'joi';

// ** Utils **
import { parseDurationList } from '@/utils/duration';

// ** Types **
import type { ProviderName } from '@/types/diagnosis.types';
import type { WorkerQueueRole } from '@/queue/registry/queue.registry';

// Only the settings a deployment changes come from the environment; the rest are fixed below.
const schema = Joi.object<Record<string, unknown>>({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().integer().min(1).max(65535).default(3000),
  // Number of proxies in front of the API (required in production, checked below).
  TRUST_PROXY: Joi.number().integer().min(0).default(0),
  DATABASE_URL: Joi.string()
    .uri({ scheme: ['postgres', 'postgresql'] })
    .required(),
  REDIS_URL: Joi.string()
    .uri({ scheme: ['redis', 'rediss'] })
    .default('redis://127.0.0.1:6384/0'),
  SESSION_SECRET: Joi.string().min(32).required(),
  // 32 bytes as hex. Encrypts endpoint signing secrets at rest.
  SECRET_ENCRYPTION_KEY: Joi.string().hex().length(64).required(),
  // Shared secret our internal services send as "Authorization: Bearer <token>" to publish events.
  PUBLISHER_TOKEN: Joi.string().min(32).required(),
  // Wait before each retry: the 1st failure waits the 1st value, and so on; the last value repeats
  // until the delivery TTL runs out. For a quick demo: RETRY_SCHEDULE=2s,4s,8s
  RETRY_SCHEDULE: Joi.string()
    .custom((text: string) => {
      parseDurationList(text);
      return text;
    })
    .default('10s,30s,2m,10m,30m,1h,2h,4h'),
  BREAKER_COOLDOWN_SECONDS: Joi.number().integer().min(1).default(60),
  // Which queue(s) this worker process serves: fresh, retry, or both (compose runs one of each).
  WORKER_QUEUES: Joi.string().valid('all', 'fresh', 'retry').default('all'),
  // Hostnames exempt from the SSRF rules (http allowed, internal IPs allowed). For the Docker test
  // receiver only; leave empty anywhere real. Comma separated, e.g. "receiver".
  SSRF_ALLOWLIST_HOSTS: Joi.string().allow('').default(''),
  // AI failure diagnosis.
  //   fake       no network, no key (default, tests)
  //   openrouter OpenRouter (free models end in ":free"); needs DIAGNOSIS_API_KEY
  //   openai     any OpenAI-compatible API at http://localhost:11434/v1 (Ollama)
  DIAGNOSIS_PROVIDER: Joi.string().valid('fake', 'openai', 'openrouter').default('fake'),
  DIAGNOSIS_API_KEY: Joi.string()
    .allow('')
    .default('')
    .when('DIAGNOSIS_PROVIDER', { is: 'openrouter', then: Joi.string().invalid('').min(10).required() }),
  DIAGNOSIS_MODEL: Joi.string()
    .empty('')
    .when('DIAGNOSIS_PROVIDER', {
      is: 'openrouter',
      then: Joi.string().default('particle-ai/particle-1:free'),
      otherwise: Joi.string().default('llama3.2:3b'),
    }),
  // Past this the tenant gets the rule-based answer instead.
  DIAGNOSIS_TIMEOUT_MS: Joi.number().integer().min(100).default(8000),
}).unknown(true);

// Fail at startup, not later, when a setting is missing or wrong.
const result = schema.validate(process.env, { abortEarly: false });
if (result.error) throw new Error(`Invalid environment: ${result.error.message}`);
const { value } = result;
// Production runs behind a load balancer. Without trusting it, every caller has the balancer's IP (one
// shared rate limit for everyone) and the request looks like plain http (the secure session cookie is
// never set, so login silently fails).
if (value.NODE_ENV === 'production' && value.TRUST_PROXY === 0) {
  throw new Error('Invalid environment: set TRUST_PROXY (number of proxies in front of the API) in production');
}
if (value.NODE_ENV === 'production' && String(value.SSRF_ALLOWLIST_HOSTS).trim()) {
  throw new Error('Invalid environment: SSRF_ALLOWLIST_HOSTS must be empty in production');
}

export const env = {
  nodeEnv: value.NODE_ENV as string,
  port: value.PORT as number,
  databaseUrl: value.DATABASE_URL as string,
  dbPoolMax: 10,
  dbStatementTimeoutMs: 30_000,
  databaseSsl: false,
  redisUrl: value.REDIS_URL as string,
  queuePrefix: `webhook-system:${value.NODE_ENV as string}`,
  corsOrigin: '',
  rateLimitWindowMs: 60_000,
  rateLimitMax: 100,
  trustProxy: value.TRUST_PROXY as number,
  sessionSecret: value.SESSION_SECRET as string,
  sessionTtlHours: 168,
  authRateLimitMax: 10,
  secretEncryptionKey: value.SECRET_ENCRYPTION_KEY as string,
  secretGraceSeconds: 86_400,
  publisherToken: value.PUBLISHER_TOKEN as string,
  deliveryTtlSeconds: 86_400,
  maxPayloadBytes: 262_144,
  retryScheduleMs: parseDurationList(value.RETRY_SCHEDULE as string),
  workerConcurrency: 20,
  workerQueues: value.WORKER_QUEUES as WorkerQueueRole,
  signingSecretCacheSeconds: 30,
  endpointMaxInFlight: 10,
  tenantMaxInFlight: 100,
  deliveryTimeoutMs: 10_000,
  leaseSeconds: 60,
  maxResponseBytes: 65_536,
  relayIntervalMs: 2_000,
  relayBatchSize: 500,
  relayMaxQueued: 5000,
  breakerFailureThreshold: 5,
  breakerCooldownSeconds: value.BREAKER_COOLDOWN_SECONDS as number,
  endpointDisableAfterSeconds: 86_400,
  bulkResendLimit: 1000,
  diagnosis: {
    provider: value.DIAGNOSIS_PROVIDER as ProviderName,
    baseUrl: 'http://localhost:11434/v1',
    apiKey: value.DIAGNOSIS_API_KEY as string,
    model: value.DIAGNOSIS_MODEL as string,
    jsonMode: true,
    timeoutMs: value.DIAGNOSIS_TIMEOUT_MS as number,
    maxConcurrent: 10,
    cacheSeconds: 600,
    maxAttempts: 50,
    rateLimitMax: 10,
  },
  ssrfAllowlistHosts: (value.SSRF_ALLOWLIST_HOSTS as string)
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean),
};
