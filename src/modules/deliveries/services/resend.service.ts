// ** Packages **
import { UniqueConstraintError } from 'sequelize';

// ** Config **
import { env } from '@/config/env';

// ** Common **
import { HttpError } from '@/common/http-error';
import { logError, logger } from '@/common/logger';
import { enqueueDeliveries } from '@/queue';

// ** Constants **
import { DELIVERY_MESSAGES } from '@/modules/deliveries/constants/delivery.constant';
import { ENDPOINT_MESSAGES } from '@/modules/endpoints/constants/endpoint.constant';

// ** Database **
import { sequelize } from '@/db/sequelize';

// ** Models **
import type { Delivery } from '@/db/models/delivery.model';

// ** Repositories **
import {
  createResends,
  findOwnedDelivery,
  findResendCandidates,
  hasLiveReplay,
} from '@/db/repositories/delivery.repository';
import { findOwnedEndpoint } from '@/db/repositories/endpoint.repository';

// ** Types **
import type { NewDelivery } from '@/db/types/delivery.types';
import type { BulkResendInput, ResendResult } from '@/types/delivery.types';

// Re-sending to a deleted or disabled endpoint would only wait and die again.
const assertEndpointCanReceive = async (params: { userId: string; endpointId: string }): Promise<void> => {
  const { userId, endpointId } = params;
  const endpoint = await findOwnedEndpoint({ userId, id: endpointId });
  if (!endpoint) throw new HttpError(404, ENDPOINT_MESSAGES.ERROR.NOT_FOUND);
  if (endpoint.status !== 'active') throw new HttpError(409, DELIVERY_MESSAGES.ERROR.ENDPOINT_DISABLED);
};

// A re-send is a new delivery: new id (webhook-id), attempt count 0, a fresh 24-hour window from now.
// It points at the original, never at an earlier re-send, so "is this already re-sent?" is one lookup.
// No ordering key: a re-send is a manual, out-of-order action, and it must not hold back newer
// events of the same key.
const buildResend = (params: { original: Delivery; userId: string; now: Date }): NewDelivery => {
  const { original, userId, now } = params;
  const expiresAt = new Date(now.getTime() + env.deliveryTtlSeconds * 1000);
  return {
    event_id: original.event_id,
    endpoint_id: original.endpoint_id,
    user_id: original.user_id,
    ordering_key: null,
    ordering_seq: null,
    next_attempt_at: now,
    expires_at: expiresAt,
    replayed_from: original.replayed_from ?? original.id,
    created_by: userId,
    updated_by: userId,
  };
};

// After commit. A failed enqueue loses nothing: the relay picks pending deliveries up.
const dispatch = async (params: { deliveryIds: string[]; context: Record<string, unknown> }): Promise<void> => {
  const { deliveryIds, context } = params;
  try {
    const jobs = deliveryIds.map((deliveryId) => ({ deliveryId, attemptCount: 0 }));
    await enqueueDeliveries(jobs);
  } catch (error) {
    logError({ message: 'Enqueue after re-send failed; the relay will pick the deliveries up', error, context });
  }
};

export const resendDelivery = async (params: { userId: string; deliveryId: string }): Promise<ResendResult> => {
  const { userId, deliveryId } = params;
  const context = { userId, deliveryId };
  try {
    const delivery = await findOwnedDelivery({ userId, id: deliveryId });
    if (!delivery) throw new HttpError(404, DELIVERY_MESSAGES.ERROR.NOT_FOUND);
    if (delivery.status !== 'dead') throw new HttpError(409, DELIVERY_MESSAGES.ERROR.NOT_FAILED(delivery.status));

    const rootId = delivery.replayed_from ?? delivery.id;
    const alreadyResent = await hasLiveReplay(rootId);
    if (alreadyResent) throw new HttpError(409, DELIVERY_MESSAGES.ERROR.ALREADY_RESENT);
    await assertEndpointCanReceive({ userId, endpointId: delivery.endpoint_id });

    const now = new Date();
    const resend = buildResend({ original: delivery, userId, now });
    const created = await sequelize.transaction((transaction) => createResends({ rows: [resend], transaction }));
    // Lost the race to another re-send of the same delivery (deliveries_one_open_replay).
    if (!created.length) throw new HttpError(409, DELIVERY_MESSAGES.ERROR.ALREADY_RESENT);

    const deliveryIds = created.map((row) => row.id);
    logger.info('Delivery re-sent', { ...context, newDeliveryId: deliveryIds[0] });
    await dispatch({ deliveryIds, context });
    return { deliveryIds, limitReached: false };
  } catch (error) {
    const failure =
      error instanceof UniqueConstraintError ? new HttpError(409, DELIVERY_MESSAGES.ERROR.ALREADY_RESENT) : error;
    logError({ message: 'Re-send delivery failed', error: failure, context });
    throw failure;
  }
};

// Every failed delivery of one endpoint in a time range, up to BULK_RESEND_LIMIT per call.
export const resendDeliveries = async (params: { userId: string; input: BulkResendInput }): Promise<ResendResult> => {
  const { userId, input } = params;
  const { endpoint_id: endpointId, from: fromInput, to: toInput } = input;
  const context = { userId, endpointId };
  try {
    await assertEndpointCanReceive({ userId, endpointId });

    const now = new Date();
    const from = new Date(fromInput);
    const to = toInput ? new Date(toInput) : now;
    const limit = env.bulkResendLimit;
    const { deliveries: candidates, more } = await findResendCandidates({ userId, endpointId, from, to, limit });

    const resends = candidates.map((original) => buildResend({ original, userId, now }));
    const created = resends.length
      ? await sequelize.transaction((transaction) => createResends({ rows: resends, transaction }))
      : [];

    const deliveryIds = created.map((row) => row.id);
    logger.info('Deliveries re-sent in bulk', { ...context, found: candidates.length, queued: deliveryIds.length });
    await dispatch({ deliveryIds, context });
    return { deliveryIds, limitReached: more };
  } catch (error) {
    logError({ message: 'Bulk re-send failed', error, context });
    throw error;
  }
};
