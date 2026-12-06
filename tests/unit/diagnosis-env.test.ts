// These cases test the defaults, so a developer's own .env must not fill the gaps.
jest.mock('dotenv/config', () => ({}));

// Settings are read once at load, so each case loads env with its own values.
const loadEnv = (values: Record<string, string | undefined>) => {
  const saved = { ...process.env };
  Object.assign(process.env, values);
  for (const [key, value] of Object.entries(values)) if (value === undefined) delete process.env[key];
  try {
    let loaded: typeof import('@/config/env') | undefined;
    jest.isolateModules(() => {
      loaded = require('@/config/env');
    });
    return (loaded as typeof import('@/config/env')).env;
  } finally {
    process.env = saved;
  }
};

describe('diagnosis settings', () => {
  it('defaults to the fake provider, with no key', () => {
    expect(loadEnv({ DIAGNOSIS_PROVIDER: undefined, DIAGNOSIS_API_KEY: undefined }).diagnosis).toMatchObject({
      provider: 'fake',
      jsonMode: true,
    });
  });

  it('refuses to start OpenRouter without a key', () => {
    expect(() => loadEnv({ DIAGNOSIS_PROVIDER: 'openrouter', DIAGNOSIS_API_KEY: '' })).toThrow(/DIAGNOSIS_API_KEY/);
  });

  it('picks a free OpenRouter model by default', () => {
    // An empty value (compose passes DIAGNOSIS_MODEL= when unset) means the default too.
    const { diagnosis } = loadEnv({
      DIAGNOSIS_PROVIDER: 'openrouter',
      DIAGNOSIS_API_KEY: 'sk-or-test-key-123',
      DIAGNOSIS_MODEL: '',
    });
    expect(diagnosis).toMatchObject({ provider: 'openrouter', model: 'particle-ai/particle-1:free' });
  });
});

describe('production settings', () => {
  it('refuses to start in production without TRUST_PROXY', () => {
    expect(() => loadEnv({ NODE_ENV: 'production', TRUST_PROXY: '0' })).toThrow(/TRUST_PROXY/);
  });

  it('starts in production behind one proxy', () => {
    expect(loadEnv({ NODE_ENV: 'production', TRUST_PROXY: '1' }).trustProxy).toBe(1);
  });

  it('refuses an SSRF allowlist in production', () => {
    expect(() => loadEnv({ NODE_ENV: 'production', TRUST_PROXY: '1', SSRF_ALLOWLIST_HOSTS: 'receiver' })).toThrow(
      /SSRF_ALLOWLIST_HOSTS/,
    );
  });
});
