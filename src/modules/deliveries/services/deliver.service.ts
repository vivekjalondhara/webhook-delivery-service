// ** Common **
import { logError, logger } from '@/common/logger';
import { createMemoryCache } from '@/common/memory-cache';
import { enqueueDeliveries } from '@/queue';

// ** Config **
import { env } from '@/config/env';

// ** DB **
import { sequelize } from '@/db/sequelize';
import type { Event } from '@/db/models/event.model';

// ** Repositories **
import { createAttempt } from '@/db/repositories/delivery-attempt.repository';
import { claimDelivery, completeTry } from '@/db/repositories/delivery-worker.repository';
import { findSigningSecrets } from '@/db/repositories/endpoint.repository';
import { findEventForSending } from '@/db/repositories/event.repository';

// ** Services **
import { recordEndpointHealth } from '@/modules/endpoints/services/endpoint-health.service';

// ** Utils **
import { retryDelayMs } from '@/utils/backoff';
import { decideOutcome } from '@/utils/delivery-outcome';
import { decryptSecret } from '@/utils/secret';
import { signWebhook } from '@/utils/webhook-signature';
import { sendWebhook } from '@/utils/webhook-sender';

// ** Types **
import type { DeliveryResultChanges } from '@/db/types/delivery.types';
import type { DeliverResult, Outcome, WebhookResult } from '@/types/delivery.types';

// ---- In-process caches (L1) ---------------------------------------------------------------------
// The claim (Postgres) still decides every try: status, circuit, caps, ordering, and the endpoint URL
// come fresh from it. These caches only save the two reads after it.

// Request bodies by event id. Events never change after publish, so nothing to invalidate: one event
// sent to 1,000 endpoints is read and serialised once per worker instead of 1,000 times. Bounded to
// BODY_CACHE_ENTRIES bodies of at most BODY_CACHE_MAX_BYTES (~32 MB worst case); bigger ones are not kept.
const BODY_CACHE_ENTRIES = 500;
const BODY_CACHE_MAX_BYTES = 64 * 1024;
const BODY_CACHE_TTL_MS = 60_000;
const bodyCache = createMemoryCache<string>(BODY_CACHE_ENTRIES);

// Decrypted signing secrets by endpoint id. Kept in this process's memory only (never Redis, never a
// job, never a log). Invalidated three ways: a rotation publishes a message that drops the entry at once
// (forgetSigningSecrets); an entry never outlives the first of its secrets to expire (end of a grace
// period); and SIGNING_SECRET_CACHE_SECONDS bounds it if the message is missed.
const secretCache = createMemoryCache<string[]>(10_000);

export const forgetSigningSecrets = (endpointId: string): void => secretCache.delete(endpointId);
export const forgetAllSigningSecrets = (): void => secretCache.clear();

// The JSON the receiver gets. Signed exactly as sent.
const buildBody = (event: Event): string =>
  JSON.stringify({
    event_id: event.id,
    type: event.event_type,
    created_at: event.created_at.toISOString(),
    data: event.payload,
  });

// null: the event was deleted after the claim.
const loadBody = async (eventId: string): Promise<string | null> => {
  const cached = bodyCache.get(eventId);
  if (cached !== undefined) return cached;
  const event = await findEventForSending(eventId);
  if (!event) return null;
  const body = buildBody(event);
  if (Buffer.byteLength(body) <= BODY_CACHE_MAX_BYTES) bodyCache.set(eventId, body, BODY_CACHE_TTL_MS);
  return body;
};

const loadSigningSecrets = async (endpointId: string): Promise<string[]> => {
  const cached = secretCache.get(endpointId);
  if (cached) return cached;
  const now = new Date();
  const rows = await findSigningSecrets({ endpointId, now });
  const secrets = rows.map((row) => decryptSecret(row.secret_encrypted));
  const firstExpiry = Math.min(...rows.map((row) => row.expires_at?.getTime() ?? Infinity));
  const ttlMs = Math.min(env.signingSecretCacheSeconds * 1000, firstExpiry - now.getTime());
  secretCache.set(endpointId, secrets, ttlMs);
  return secrets;
};

// Signs fresh on every try: a retry after a rotation carries the new secret's signature too.
const buildHeaders = async (params: {
  deliveryId: string;
  endpointId: string;
  body: string;
}): Promise<Record<string, string>> => {
  const { deliveryId, endpointId, body } = params;
  const secrets = await loadSigningSecrets(endpointId);
  if (!secrets.length) logger.warn('Endpoint has no signing secret; sending unsigned', { endpointId });

  const timestamp = Math.floor(Date.now() / 1000);
  const signature = signWebhook({ secrets, webhookId: deliveryId, timestamp, body });
  return {
    'webhook-id': deliveryId, // stable across retries: receivers drop duplicates by it
    'webhook-timestamp': String(timestamp),
    'webhook-signature': signature,
  };
};

// Turns one try into the delivery's next state. A retry that would land after the deadline is dead instead.
const nextState = (params: {
  result: WebhookResult;
  failedTries: number;
  expiresAt: Date;
  finishedAt: Date;
}): { changes: DeliveryResultChanges; outcome: Outcome; retryInMs: number | null } => {
  const { result, failedTries, expiresAt, finishedAt } = params;
  const lastError = result.errorClass;
  const outcome = decideOutcome(result);

  if (outcome === 'retry') {
    const retryInMs = Math.max(
      retryDelayMs({ failedTries, scheduleMs: env.retryScheduleMs }),
      params.result.retryAfterMs ?? 0,
    );
    const nextAttemptAt = new Date(finishedAt.getTime() + retryInMs);
    if (nextAttemptAt < expiresAt) {
      return {
        outcome,
        retryInMs,
        changes: { status: 'pending', next_attempt_at: nextAttemptAt, last_error_class: lastError },
      };
    }
  }
  const finalOutcome = outcome === 'succeeded' ? 'succeeded' : 'dead';
  return {
    outcome: finalOutcome,
    retryInMs: null,
    changes: { status: finalOutcome, finished_at: finishedAt, last_error_class: lastError },
  };
};

// One try of one delivery. Called by the BullMQ worker for each job; safe to call twice for the same
// delivery (only one claim succeeds) and safe to crash anywhere (the lease runs out, the relay re-queues).
export const deliverOnce = async (params: { deliveryId: string; workerId: string }): Promise<DeliverResult> => {
  const { deliveryId, workerId } = params;
  const context = { deliveryId, workerId };
  try {
    const now = new Date();
    const leaseUntil = new Date(now.getTime() + env.leaseSeconds * 1000);
    const limits = { perEndpoint: env.endpointMaxInFlight, perTenant: env.tenantMaxInFlight };
    const claimed = await claimDelivery({ id: deliveryId, workerId, now, leaseUntil, limits });
    if (!claimed) return 'skipped';

    const endpoint = claimed.endpoint;
    const body = endpoint ? await loadBody(claimed.event_id) : null;
    if (!endpoint || body === null) {
      // Event deleted after the claim: nothing to send any more.
      const cancelled: DeliveryResultChanges = { status: 'cancelled', finished_at: new Date(), last_error_class: null };
      await sequelize.transaction((transaction) =>
        completeTry({ id: deliveryId, workerId, leaseVersion: claimed.lease_version, changes: cancelled, transaction }),
      );
      return 'skipped';
    }

    const headers = await buildHeaders({ deliveryId, endpointId: claimed.endpoint_id, body });
    const startedAt = new Date();
    const webhookRequest = {
      url: endpoint.url,
      headers,
      body,
      timeoutMs: env.deliveryTimeoutMs,
      maxResponseBytes: env.maxResponseBytes,
    };
    const result = await sendWebhook(webhookRequest);

    const attemptNo = claimed.attempt_count; // already counts this try
    const finishedAt = new Date();
    const { changes, outcome, retryInMs } = nextState({
      result,
      failedTries: attemptNo,
      expiresAt: claimed.expires_at,
      finishedAt,
    });

    // State, attempt row and endpoint health together, and only if we still hold the lease.
    const recorded = await sequelize.transaction(async (transaction) => {
      const stillOurs = await completeTry({
        id: deliveryId,
        workerId,
        leaseVersion: claimed.lease_version,
        changes,
        transaction,
      });
      if (!stillOurs) return false;
      const attempt = {
        delivery_id: deliveryId,
        endpoint_id: claimed.endpoint_id,
        attempt_no: attemptNo,
        started_at: startedAt,
        duration_ms: result.durationMs,
        status_code: result.statusCode,
        error_class: result.errorClass,
        response_snippet: result.responseSnippet,
      };
      await createAttempt({ values: attempt, transaction });
      const succeeded = result.errorClass === null;
      await recordEndpointHealth({
        deliveryId,
        endpointId: claimed.endpoint_id,
        userId: claimed.user_id,
        succeeded,
        now: finishedAt,
        transaction,
      });
      return true;
    });

    if (!recorded) {
      logger.warn('Lease lost before the result was saved; another worker owns the delivery', context);
      return 'lease_lost';
    }

    logger.info('Delivery try finished', {
      ...context,
      attemptNo,
      outcome,
      statusCode: result.statusCode,
      errorClass: result.errorClass,
      durationMs: result.durationMs,
    });

    if (retryInMs !== null) {
      // Fast path for the retry. If it fails the relay enqueues it once it is due.
      const retryJob = { deliveryId, attemptCount: attemptNo, delayMs: retryInMs };
      try {
        await enqueueDeliveries([retryJob]);
      } catch (error) {
        logError({ message: 'Scheduling the retry failed; the relay will pick it up', error, context });
      }
    }
    return outcome;
  } catch (error) {
    logError({ message: 'Delivery try failed', error, context });
    throw error;
  }
};
