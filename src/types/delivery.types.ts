// ** Types **
import type { ErrorClass } from '@/db/types/delivery.types';
import type { components } from '@/generated/openapi';

// API
export type DeliveryHistoryDto = components['schemas']['DeliveryHistory'];
export type DeliveryAttemptDto = components['schemas']['DeliveryAttempt'];
export type BulkResendInput = components['schemas']['BulkResendRequest'];
export type ResendResultDto = components['schemas']['ResendResult'];

// Queue (BullMQ)
// What a job carries: only the id; the deliveries row is the source of truth.
export interface DeliveryJobData {
  deliveryId: string;
}

export interface DeliveryJob {
  deliveryId: string;
  attemptCount: number; // tries already made; part of the job id
  delayMs?: number;
}

// Worker: one HTTP try
export interface WebhookRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
  maxResponseBytes: number;
}

// What one HTTP try ended with: a status code, or a network-level error class, or both null on success.
export interface TryResult {
  statusCode: number | null;
  errorClass: ErrorClass | null;
}

export interface WebhookResult extends TryResult {
  durationMs: number;
  responseSnippet: string | null;
  retryAfterMs?: number | null;
}

// What the delivery does next after a try.
export type Outcome = 'succeeded' | 'retry' | 'dead';

// What one worker run did with a delivery. skipped: nothing sent (already done, not due yet, waiting for
// an earlier ordered delivery, endpoint not active, or another worker has it). lease_lost: sent, but too
// slowly; another worker took over.
export type DeliverResult = Outcome | 'skipped' | 'lease_lost';

// Receiver side: the result of checking a signature.
export type VerifyResult = 'valid' | 'missing_headers' | 'stale_timestamp' | 'bad_signature';

// Services
// Manual re-send: the new deliveries; limitReached = more may be left, call again.
export interface ResendResult {
  deliveryIds: string[];
  limitReached: boolean;
}
