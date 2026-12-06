// ** Domain **
import { ruleDiagnosis } from '@/modules/diagnosis/domain/diagnosis-rules';

// ** Prompts **
import { parseDiagnosis } from '@/modules/diagnosis/prompts/diagnosis.output-schema';

// ** Types **
import type { DiagnosisFacts, DiagnosisProvider, DiagnosisRun, FallbackReason } from '@/types/diagnosis.types';

export const runDiagnosis = async (params: {
  facts: DiagnosisFacts;
  provider: DiagnosisProvider;
  timeoutMs: number;
}): Promise<DiagnosisRun> => {
  const { facts, provider, timeoutMs } = params;
  const startedAt = Date.now();
  const fallback = (fallbackParams: {
    reason: FallbackReason;
    raw?: string | null;
    error?: string | null;
  }): DiagnosisRun => {
    const { reason, raw = null, error = null } = fallbackParams;
    const diagnosis = ruleDiagnosis(facts);
    const latencyMs = Date.now() - startedAt;
    return { diagnosis, source: 'fallback', fallbackReason: reason, raw, error, latencyMs };
  };
  if (!facts.failures) return fallback({ reason: 'no_failures' });
  let raw: string;
  try {
    const signal = AbortSignal.timeout(timeoutMs);
    raw = await provider.complete({ facts, signal });
  } catch (error) {
    const name = (error as { name?: string } | null)?.name;
    const timedOut = name === 'TimeoutError' || name === 'AbortError';
    const reason = timedOut ? 'model_timeout' : 'model_error';
    const errorMessage = error instanceof Error ? error.message : String(name ?? error);
    return fallback({ reason, error: errorMessage });
  }
  const { diagnosis, problem } = parseDiagnosis(raw, facts);
  if (!diagnosis) return fallback({ reason: problem ?? 'invalid_output', raw });
  const latencyMs = Date.now() - startedAt;
  return { diagnosis, source: 'model', fallbackReason: null, raw, error: null, latencyMs };
};
