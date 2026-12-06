// ** Prompts **
import { SYSTEM_PROMPT } from './diagnosis.system-prompt';

// ** Types **
import type { ChatMessage, DiagnosisFacts } from '@/types/diagnosis.types';

export const buildMessages = (facts: DiagnosisFacts): ChatMessage[] => {
  const systemMessage: ChatMessage = { role: 'system', content: SYSTEM_PROMPT };
  const userMessage: ChatMessage = { role: 'user', content: JSON.stringify(facts) };
  return [systemMessage, userMessage];
};
