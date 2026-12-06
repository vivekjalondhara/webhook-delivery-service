// ** Core **
import { createHash } from 'node:crypto';

// ** Packages **
import { UniqueConstraintError } from 'sequelize';

// ** Config **
import { env } from '@/config/env';

// ** Common **
import { HttpError } from '@/common/http-error';
import { logError, logger } from '@/common/logger';
import { enqueueDeliveries } from '@/queue';

// ** Constants **
import { EVENT_MESSAGES } from '@/modules/events/constants/event.constant';

// ** Database **
import { sequelize } from '@/db/sequelize';

// ** Models **
import type { Event } from '@/db/models/event.model';

// ** Repositories **
import { countOriginalDeliveries, createDeliveries } from '@/db/repositories/delivery.repository';
import { findSubscribedEndpoints } from '@/db/repositories/endpoint.repository';
import { createEvent, findEventByIdempotencyKey } from '@/db/repositories/event.repository';
import { findActiveEventTypes } from '@/db/repositories/event-type.repository';
import { takeNextSeq } from '@/db/repositories/ordering-key.repository';
import { findUserById } from '@/db/repositories/user.repository';

// ** Types **
import type { NewDelivery } from '@/db/types/delivery.types';
import type { PublishEventInput, PublishResult } from '@/types/event.types';

// Fingerprint of everything that defines the event, not only the payload: the same key with a
// different type or ordering key is also a different request. The publisher's retry sends the
// same JSON, so JSON.stringify gives the same string and the same hash.
const hashRequest = (input: PublishEventInput): string => {
  const { event_type: eventType, ordering_key: orderingKey, payload } = input;
  const fingerprint = JSON.stringify([eventType, orderingKey ?? null, payload]);
  return createHash('sha256').update(fingerprint).digest('hex');
};

// A repeated request: the same event back if it matches, 409 if the key was used for something else.
const answerRepeat = async (params: { existing: Event; requestHash: string }): Promise<PublishResult> => {
  const { existing, requestHash } = params;
  if (existing.payload_hash !== requestHash) {
    throw new HttpError(409, EVENT_MESSAGES.ERROR.IDEMPOTENCY_KEY_REUSED);
  }
  const deliveries = await countOriginalDeliveries(existing.id);
  return { event: existing, deliveries, duplicate: true };
};

const assertPublishable = async (input: PublishEventInput): Promise<void> => {
  const { user_id: userId, event_type: eventTypeName } = input;
  const user = await findUserById(userId);
  if (!user || !user.is_active) throw new HttpError(422, EVENT_MESSAGES.ERROR.USER_NOT_ACTIVE);

  const [eventType] = await findActiveEventTypes([eventTypeName]);
  if (!eventType) throw new HttpError(422, EVENT_MESSAGES.ERROR.UNKNOWN_EVENT_TYPE(eventTypeName));
};

interface StoredEvent {
  result: PublishResult;
  deliveryIds: string[];
}

// Event, ordering number and deliveries in one transaction: once it commits, the work is in the
// database and survives any crash; if anything fails, nothing is saved and the publisher retries.
const storeEvent = (params: {
  input: PublishEventInput;
  idempotencyKey: string;
  requestHash: string;
}): Promise<StoredEvent> => {
  const { input, idempotencyKey, requestHash } = params;
  return sequelize.transaction(async (transaction) => {
    const { user_id: userId, event_type: eventType, payload, ordering_key: orderingKey } = input;
    // Locks the ordering key's row until commit: same-key publishes get 1, 2, 3 in order.
    const orderingSeq = orderingKey ? await takeNextSeq({ userId, orderingKey, transaction }) : null;

    const newEvent = {
      user_id: userId,
      event_type: eventType,
      payload,
      payload_hash: requestHash,
      idempotency_key: idempotencyKey,
      ordering_key: orderingKey ?? null,
      ordering_seq: orderingSeq,
    };
    const event = await createEvent({ values: newEvent, transaction });

    // The 24-hour clock starts when the event is accepted, not at the first attempt.
    const expiresAt = new Date(event.created_at.getTime() + env.deliveryTtlSeconds * 1000);
    const endpoints = await findSubscribedEndpoints({ userId, eventType, transaction });
    const newDeliveries: NewDelivery[] = endpoints.map((endpoint) => ({
      event_id: event.id,
      endpoint_id: endpoint.id,
      user_id: userId,
      ordering_key: event.ordering_key,
      ordering_seq: event.ordering_seq,
      next_attempt_at: event.created_at, // due at once
      expires_at: expiresAt,
    }));
    const created = newDeliveries.length ? await createDeliveries({ rows: newDeliveries, transaction }) : [];

    const result = { event, deliveries: created.length, duplicate: false };
    const deliveryIds = created.map((delivery) => delivery.id);
    return { result, deliveryIds };
  });
};

// After commit, never before: a job must not run for a row that may still roll back.
// Failing here loses nothing: the deliveries are committed, and the relay enqueues them within seconds.
const dispatch = async (params: { deliveryIds: string[]; context: Record<string, unknown> }): Promise<void> => {
  const { deliveryIds, context } = params;
  try {
    const jobs = deliveryIds.map((deliveryId) => ({ deliveryId, attemptCount: 0 }));
    await enqueueDeliveries(jobs);
  } catch (error) {
    logError({ message: 'Enqueue after publish failed; the relay will pick the deliveries up', error, context });
  }
};

export const publishEvent = async (params: {
  input: PublishEventInput;
  idempotencyKey: string;
}): Promise<PublishResult> => {
  const { input, idempotencyKey } = params;
  const { user_id: userId, event_type: eventType, payload } = input;
  const context = { userId, eventType, idempotencyKey };
  try {
    const payloadJson = JSON.stringify(payload);
    const payloadBytes = Buffer.byteLength(payloadJson);
    if (payloadBytes > env.maxPayloadBytes) {
      const message = EVENT_MESSAGES.ERROR.PAYLOAD_TOO_LARGE({ bytes: payloadBytes, limit: env.maxPayloadBytes });
      throw new HttpError(413, message);
    }

    const requestHash = hashRequest(input);

    // Fast path for a retry: no transaction, no locks.
    const existing = await findEventByIdempotencyKey({ userId, idempotencyKey });
    if (existing) return await answerRepeat({ existing, requestHash });

    await assertPublishable(input);

    try {
      const { result, deliveryIds } = await storeEvent({ input, idempotencyKey, requestHash });
      const publishedContext = { ...context, eventId: result.event.id };
      logger.info('Event published', { ...publishedContext, deliveries: result.deliveries });
      await dispatch({ deliveryIds, context: publishedContext });
      return result;
    } catch (error) {
      // Two identical requests raced past the fast path; the unique index let one win and rolled the
      // other back (its ordering number too). Answer the loser with the winner's event.
      if (!(error instanceof UniqueConstraintError)) throw error;
      const winner = await findEventByIdempotencyKey({ userId, idempotencyKey });
      if (!winner) throw error;
      return await answerRepeat({ existing: winner, requestHash });
    }
  } catch (error) {
    logError({ message: 'Publish event failed', error, context });
    throw error;
  }
};
