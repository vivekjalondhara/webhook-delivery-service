import { runDiagnosis } from '@/modules/diagnosis/services/diagnosis-runner.service';
import { buildFacts } from '@/modules/diagnosis/facts/diagnosis-facts.builder';
import {
  createProvider,
  fakeProvider,
  ModelApiError,
  OPENROUTER_BASE_URL,
  withCircuitBreaker,
  withRateLimitRetry,
} from '@/modules/diagnosis/providers';
import { adviceFor } from '@/modules/diagnosis/domain/diagnosis-rules';
import { ACTIONS_BY_CATEGORY } from '@/modules/diagnosis/domain/action-catalog';
import type { AttemptInput, EndpointInput, ProviderConfig } from '@/types/diagnosis.types';

const NOW = new Date('2026-12-04T12:00:00Z');
const endpoint: EndpointInput = {
  url: 'https://hooks.example.com/in?token=QUERYTOKEN',
  status: 'active',
  consecutive_failures: 6,
  circuit_open_until: null,
  disabled_reason: null,
};
const attempts: AttemptInput[] = Array.from({ length: 6 }, () => ({
  started_at: NOW,
  duration_ms: 30,
  status_code: 401,
  error_class: 'http_4xx' as const,
  response_snippet: 'invalid signature; secret=whsec_LEAKCANARY0000 for ops@example.com',
}));
const facts = buildFacts({ endpoint: endpoint, attempts: attempts, timeoutMs: 10_000, now: NOW });

const config = (overrides: Partial<ProviderConfig> = {}): ProviderConfig => ({
  provider: 'openrouter',
  baseUrl: 'http://ignored.example',
  apiKey: 'sk-or-test-key-123',
  model: 'particle-ai/particle-1:free',
  jsonMode: true,
  ...overrides,
});

const goodAnswer = {
  category: 'auth_rejected',
  summary: 'Your server rejects our signature.',
  action_ids: ACTIONS_BY_CATEGORY.auth_rejected,
  evidence_ids: ['failure_group_1'],
};
const completion = (content: string | null) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

let fetchMock: jest.SpyInstance;
beforeEach(() => {
  fetchMock = jest.spyOn(global, 'fetch');
});
afterEach(() => fetchMock.mockRestore());

const sentRequest = () => {
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return { url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) };
};

describe('OpenRouter provider', () => {
  it('calls the OpenRouter chat API with the key, model, JSON mode and the masked facts', async () => {
    fetchMock.mockResolvedValue(completion(JSON.stringify(goodAnswer)));
    const provider = createProvider(config());

    const raw = await provider.complete({ facts, signal: AbortSignal.timeout(1000) });

    expect(JSON.parse(raw)).toEqual(goodAnswer);
    expect(provider).toMatchObject({ name: 'openrouter', model: 'particle-ai/particle-1:free' });
    const { url, headers, body } = sentRequest();
    expect(url).toBe(`${OPENROUTER_BASE_URL}/chat/completions`);
    expect(headers).toMatchObject({
      authorization: 'Bearer sk-or-test-key-123',
      'x-title': 'Webhook Delivery Service',
    });
    expect(body).toMatchObject({ model: 'particle-ai/particle-1:free', temperature: 0, max_tokens: 400 });
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages.map((message: { role: string }) => message.role)).toEqual(['system', 'user']);
  });

  it('never sends a secret, an email or the URL query to the model', async () => {
    fetchMock.mockResolvedValue(completion(JSON.stringify(goodAnswer)));
    await createProvider(config()).complete({ facts, signal: AbortSignal.timeout(1000) });

    const sent = JSON.stringify(sentRequest().body);
    for (const leak of ['LEAKCANARY', 'ops@example.com', 'QUERYTOKEN']) expect(sent).not.toContain(leak);
    expect(sent).toContain('invalid signature'); // the useful part still goes
  });

  it('leaves JSON mode out for models that reject it', async () => {
    fetchMock.mockResolvedValue(completion(JSON.stringify(goodAnswer)));
    await createProvider(config({ jsonMode: false })).complete({ facts, signal: AbortSignal.timeout(1000) });
    expect(sentRequest().body.response_format).toBeUndefined();
  });

  it('reports a rate limit with its Retry-After', async () => {
    fetchMock.mockResolvedValue(
      new Response('{"error":"rate limited"}', { status: 429, headers: { 'retry-after': '7' } }),
    );
    const error = await createProvider(config())
      .complete({ facts, signal: AbortSignal.timeout(1000) })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ModelApiError);
    expect(error).toMatchObject({ status: 429, retryAfterMs: 7000 });
  });

  it('treats an empty answer as an error', async () => {
    fetchMock.mockResolvedValue(completion(null));
    await expect(createProvider(config()).complete({ facts, signal: AbortSignal.timeout(1000) })).rejects.toThrow(
      'no content',
    );
  });

  it('uses DIAGNOSIS_BASE_URL only for the generic provider, and fake by default', () => {
    expect(createProvider(config({ provider: 'fake' }))).toBe(fakeProvider);
    fetchMock.mockResolvedValue(completion(JSON.stringify(goodAnswer)));
    void createProvider(config({ provider: 'openai', baseUrl: 'http://localhost:11434/v1/' })).complete({
      facts,
      signal: AbortSignal.timeout(1000),
    });
    expect(sentRequest().url).toBe('http://localhost:11434/v1/chat/completions');
  });
});

describe('diagnosis through OpenRouter, end to end with the fallback', () => {
  it('uses the model answer when it is well formed', async () => {
    fetchMock.mockResolvedValue(completion(`Here you go:\n${JSON.stringify(goodAnswer)}`));
    const run = await runDiagnosis({ facts, provider: createProvider(config()), timeoutMs: 1000 });
    expect(run).toMatchObject({
      source: 'model',
      diagnosis: {
        category: goodAnswer.category,
        summary: goodAnswer.summary,
        actions: adviceFor('auth_rejected').actions,
      },
      error: null,
    });
  });

  it('falls back to the rules when OpenRouter is down, and says why', async () => {
    fetchMock.mockResolvedValue(new Response('upstream error', { status: 502 }));
    const run = await runDiagnosis({ facts, provider: createProvider(config()), timeoutMs: 1000 });
    expect(run).toMatchObject({
      source: 'fallback',
      fallbackReason: 'model_error',
      diagnosis: { category: 'auth_rejected' },
    });
    expect(run.error).toContain('502');
  });

  it('falls back when OpenRouter is too slow', async () => {
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) =>
          (init?.signal as AbortSignal).addEventListener('abort', () => reject((init?.signal as AbortSignal).reason)),
        ),
    );
    const run = await runDiagnosis({ facts, provider: createProvider(config()), timeoutMs: 50 });
    expect(run).toMatchObject({ source: 'fallback', fallbackReason: 'model_timeout' });
  });

  it('rejects a model steered into a made-up category', async () => {
    fetchMock.mockResolvedValue(
      completion('{"category":"all_good","summary":"Nothing to see here.","actions":["none"]}'),
    );
    const run = await runDiagnosis({ facts, provider: createProvider(config()), timeoutMs: 1000 });
    expect(run).toMatchObject({ source: 'fallback', fallbackReason: 'invalid_output' });
  });
});

describe('rate-limit retry (eval only)', () => {
  it('waits and retries a 429, then returns the answer', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('', { status: 429, headers: { 'retry-after': '0' } }))
      .mockResolvedValueOnce(completion(JSON.stringify(goodAnswer)));
    const provider = withRateLimitRetry({ provider: createProvider(config()), retries: 3, waitMs: 10 });

    await expect(provider.complete({ facts, signal: AbortSignal.timeout(1000) })).resolves.toContain('auth_rejected');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a client error, and gives up after the retries', async () => {
    fetchMock.mockResolvedValue(new Response('bad model', { status: 400 }));
    await expect(
      withRateLimitRetry({ provider: createProvider(config()), retries: 3, waitMs: 10 }).complete({
        facts,
        signal: AbortSignal.timeout(1000),
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockClear();
    fetchMock.mockResolvedValue(new Response('', { status: 429 }));
    await expect(
      withRateLimitRetry({ provider: createProvider(config()), retries: 2, waitMs: 1 }).complete({
        facts,
        signal: AbortSignal.timeout(1000),
      }),
    ).rejects.toMatchObject({ status: 429 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('circuit breaker (API)', () => {
  it('skips the model after repeated failures, then tries again after the pause', async () => {
    jest.useFakeTimers({ now: NOW });
    try {
      const complete = jest.fn().mockRejectedValue(new Error('503'));
      const provider = withCircuitBreaker({
        provider: { name: 't', model: 't', complete },
        failures: 2,
        pauseMs: 60_000,
      });
      const call = () => provider.complete({ facts, signal: new AbortController().signal });

      await expect(call()).rejects.toThrow('503');
      await expect(call()).rejects.toThrow('503');
      await expect(call()).rejects.toThrow('paused');
      expect(complete).toHaveBeenCalledTimes(2);

      jest.advanceTimersByTime(60_001);
      complete.mockResolvedValue('ok');
      await expect(call()).resolves.toBe('ok');
      expect(complete).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });
});
