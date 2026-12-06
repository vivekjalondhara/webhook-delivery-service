// ** Types **
import type { DiagnosisProvider, ProviderConfig } from '@/types/diagnosis.types';

// ** Providers **
import { createChatCompletionsProvider } from './chat-completions.provider';

export const createOpenAiProvider = (config: ProviderConfig): DiagnosisProvider => {
  const { baseUrl } = config;
  return createChatCompletionsProvider({ name: 'openai', baseUrl, config });
};
