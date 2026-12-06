import { buildMessages } from '@/modules/diagnosis/prompts/diagnosis.prompt-builder';
import { PROMPT_VERSION } from '@/modules/diagnosis/prompts/diagnosis.system-prompt';
import { createOpenRouterProvider } from '@/modules/diagnosis/providers/openrouter.provider';
import { redact } from '@/modules/diagnosis/safety/redact-sensitive-data';
import type { DiagnosisFacts } from '@/types/diagnosis.types';

const facts: DiagnosisFacts = {
  endpoint: {
    url: 'https://example.com/hooks/orders',
    status: 'active',
    consecutive_failures: 1,
    circuit_open: false,
    disabled_reason: null,
  },
  timeout_ms: 10_000,
  attempts: 1,
  successes: 0,
  failures: 1,
  first_attempt_at: '2026-12-05T10:00:00.000Z',
  last_attempt_at: '2026-12-05T10:00:00.000Z',
  last_success_at: null,
  failure_groups: [{ error_class: 'http_5xx', status_code: 500, count: 1 }],
  latency_ms: { median: 100, max: 100 },
  recent_failures: [],
};

describe('professional diagnosis modules', () => {
  it('builds a versioned system prompt and keeps facts in the user message', () => {
    const messages = buildMessages(facts);

    expect(PROMPT_VERSION).toBe('p5');
    expect(messages[0].role).toBe('system');
    expect(messages[0].content).toContain('Reply with one JSON object');
    expect(messages[1]).toEqual({ role: 'user', content: JSON.stringify(facts) });
  });

  it('calls OpenRouter using the chat-completions contract', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"category":"server_error","summary":"Server failed."}' } }],
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      ),
    );

    const provider = createOpenRouterProvider({ apiKey: 'test-key', model: 'test-model', jsonMode: true });
    const result = await provider.complete({ facts, signal: AbortSignal.timeout(1000) });

    expect(result).toContain('server_error');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://openrouter.ai/api/v1/chat/completions',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ authorization: 'Bearer test-key' }),
      }),
    );
    fetchMock.mockRestore();
  });

  it('redacts credentials in the dedicated safety module', () => {
    expect(redact('authorization: Bearer abcdefghijklmnopqrstuvwxyz123456')).toContain('Bearer ***');
    expect(redact('whsec_abcdefghijklmnop')).toBe('whsec_***');
  });
});
