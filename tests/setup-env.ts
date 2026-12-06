process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgres://postgres:postgres@localhost:5432/backend_standalone_test';
process.env.SESSION_SECRET ??= 'test-session-secret-at-least-32-characters';
process.env.SECRET_ENCRYPTION_KEY ??= '0123456789abcdef'.repeat(4);
process.env.PUBLISHER_TOKEN ??= 'test-publisher-token-at-least-32-characters';
// Set, not ??=: a local .env with a real model must not make the tests call it (they run on the fake provider).
process.env.DIAGNOSIS_PROVIDER = 'fake';
// Set, not ??=: a local .env allowlisting the test receiver must not switch off the SSRF tests.
process.env.SSRF_ALLOWLIST_HOSTS = '';
// Fixed settings (not read from the environment) that the tests need different.
// eslint-disable-next-line @typescript-eslint/no-var-requires
require('@/config/env').env.authRateLimitMax = 1000;
