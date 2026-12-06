// ** Prompt **
import { buildMessages } from '@/modules/diagnosis/prompts/diagnosis.prompt-builder';

// ** Types **
import type { DiagnosisProvider, ProviderConfig } from '@/types/diagnosis.types';

interface ChatCompletionResponse {
  choices?: { message?: { content?: string | null } }[];
}

export class ModelApiError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs: number | null,
    detail: string,
  ) {
    super(`Model API answered ${status}${detail ? `: ${detail}` : ''}`);
    this.name = 'ModelApiError';
  }
}

const retryAfterMs = (header: string | null): number | null => {
  const seconds = Number(header);
  return header && Number.isFinite(seconds) ? seconds * 1000 : null;
};

export const createChatCompletionsProvider = (params: {
  name: string;
  baseUrl: string;
  config: ProviderConfig;
  extraHeaders?: Record<string, string>;
}): DiagnosisProvider => {
  const { name, baseUrl, config, extraHeaders = {} } = params;
  const { apiKey, model, jsonMode } = config;
  const requestUrl = `${baseUrl.replace(/\/$/, '')}/chat/completions`;

  return {
    name,
    model,
    complete: async ({ facts, signal }) => {
      const messages = buildMessages(facts);
      const requestBody = {
        model,
        messages,
        temperature: 0,
        max_tokens: 400,
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      };
      const headers = {
        'content-type': 'application/json',
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        ...extraHeaders,
      };
      const response = await fetch(requestUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody),
        signal,
      });
      if (!response.ok) {
        const detail = (await response.text().catch(() => '')).slice(0, 200);
        const retryAfter = retryAfterMs(response.headers.get('retry-after'));
        throw new ModelApiError(response.status, retryAfter, detail);
      }
      const completion = (await response.json()) as ChatCompletionResponse;
      const [choice] = completion.choices ?? [];
      const content = choice?.message?.content;
      if (!content) throw new Error('Model API returned no content');
      return content;
    },
  };
};
