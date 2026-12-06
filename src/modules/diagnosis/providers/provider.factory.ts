// ** Types **
import type { DiagnosisProvider, ProviderConfig } from '@/types/diagnosis.types';

// ** Providers **
import { fakeProvider } from './fake.provider';
import { createOpenAiProvider } from './openai.provider';
import { createOpenRouterProvider } from './openrouter.provider';

export const createProvider = (config: ProviderConfig): DiagnosisProvider => {
  const { provider } = config;
  switch (provider) {
    case 'openai':
      return createOpenAiProvider(config);
    case 'openrouter':
      return createOpenRouterProvider(config);
    default:
      return fakeProvider;
  }
};
