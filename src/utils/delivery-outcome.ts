// ** Types **
import type { ErrorClass } from '@/db/types/delivery.types';
import type { Outcome, TryResult } from '@/types/delivery.types';

export const classifyStatus = (statusCode: number): ErrorClass | null => {
  if (statusCode >= 200 && statusCode < 300) return null;
  if (statusCode >= 300 && statusCode < 400) return 'redirect'; // never followed: could point inside our network
  if (statusCode >= 400 && statusCode < 500) return 'http_4xx';
  return 'http_5xx';
};

// Retry almost everything: a 401 or 404 is often a receiver mid-fix (wrong secret, deploy in progress),
// and the 24-hour limit bounds the cost. Give up at once only when retrying cannot help:
// 410 Gone (the receiver says "never again") and a blocked internal address.
export const decideOutcome = ({ statusCode, errorClass }: TryResult): Outcome => {
  if (errorClass === null) return 'succeeded';
  if (errorClass === 'ssrf_blocked' || statusCode === 410) return 'dead';
  return 'retry';
};
