// ** Types **
import type { DiagnosisProvider } from '@/types/diagnosis.types';

// ** Providers **
import { OPENROUTER_BASE_URL } from './provider.constants';
import { createChatCompletionsProvider } from './chat-completions.provider';

export const createOpenRouterProvider = (config: {
  apiKey: string;
  model: string;
  jsonMode: boolean;
}): DiagnosisProvider => {
  const { apiKey, model, jsonMode } = config;
  const providerConfig = { provider: 'openrouter' as const, baseUrl: OPENROUTER_BASE_URL, apiKey, model, jsonMode };
  const extraHeaders = { 'x-title': 'Webhook Delivery Service' };
  return createChatCompletionsProvider({
    name: 'openrouter',
    baseUrl: OPENROUTER_BASE_URL,
    config: providerConfig,
    extraHeaders,
  });
};
