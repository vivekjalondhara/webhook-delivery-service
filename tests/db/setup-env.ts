// Point the app at the test database. Never DATABASE_URL: these tests wipe every table.
if (!process.env.TEST_DATABASE_URL) {
  throw new Error(
    'Set TEST_DATABASE_URL to an empty test database, e.g. postgres://postgres:postgres@localhost:5432/webhooks_test',
  );
}

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.SESSION_SECRET ??= 'test-session-secret-at-least-32-characters';
process.env.SECRET_ENCRYPTION_KEY ??= '0123456789abcdef'.repeat(4);
process.env.PUBLISHER_TOKEN ??= 'test-publisher-token-at-least-32-characters';
// The worker tests send to a local HTTP server; only this hostname skips the SSRF rules.
process.env.SSRF_ALLOWLIST_HOSTS = 'localhost';
process.env.RETRY_SCHEDULE = '1s';
process.env.LOG_LEVEL ??= 'error';
// Fixed settings (not read from the environment) that the tests need smaller.
// eslint-disable-next-line @typescript-eslint/no-var-requires
Object.assign(require('@/config/env').env, {
  breakerFailureThreshold: 3,
  endpointMaxInFlight: 2,
  tenantMaxInFlight: 3,
});
