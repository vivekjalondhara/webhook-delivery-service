// ** Packages **
import type { Transaction } from 'sequelize';

// ** Config **
import { env } from '@/config/env';

// ** Common **
import { logger } from '@/common/logger';

// ** Constants **
import { NOTIFICATION_MESSAGES } from '@/modules/notifications/constants/notification.constant';

// ** Repositories **
import {
  countEndpointFailure,
  disableFailingEndpoint,
  markEndpointHealthy,
  openCircuit,
} from '@/db/repositories/endpoint.repository';
import { parkPendingDeliveries, releaseParkedDeliveries } from '@/db/repositories/delivery-worker.repository';
import { createNotification } from '@/db/repositories/notification.repository';

const describeDuration = (ms: number): string => {
  if (ms < 120_000) return `${Math.round(ms / 1000)} seconds`;
  const minutes = Math.round(ms / 60_000);
  if (minutes < 120) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  return `${Math.round(minutes / 60)} hours`;
};

// What changed for the endpoint because of this try.
export type HealthChange = 'none' | 'recovered' | 'circuit_opened' | 'circuit_reopened' | 'disabled';

interface TryOutcome {
  deliveryId: string; // the delivery whose try this is
  endpointId: string;
  userId: string;
  succeeded: boolean;
  now: Date;
  transaction: Transaction; // the one that records the try
}

// Called by the worker for every finished try, in the same transaction that records it.
//   success                         -> streak and circuit reset
//   BREAKER_FAILURE_THRESHOLD fails -> circuit open for BREAKER_COOLDOWN_SECONDS: no tries, so a
//                                      broken endpoint stops holding worker slots; owner notified once.
//                                      Its other pending deliveries are parked (out of the due range)
//   cooldown over                   -> one probe try (claimDelivery); fail -> open again, park new arrivals;
//                                      success -> closed, parked deliveries due again
//   failing ENDPOINT_DISABLE_AFTER  -> disabled; owner notified. Pending deliveries stay parked; the owner
//                                      turns it back on (PATCH status active) or they expire.
// An error rolls back the whole transaction, try result included: the delivery stays in_flight until
// its lease runs out and is then tried again. Nothing is lost; the receiver may get it twice.
export const recordEndpointHealth = async (params: TryOutcome): Promise<HealthChange> => {
  const { deliveryId, endpointId, userId, succeeded, now, transaction } = params;

  if (succeeded) {
    const circuitClosed = await markEndpointHealthy({ endpointId, transaction });
    if (circuitClosed) {
      const released = await releaseParkedDeliveries({ endpointId, now, transaction });
      logger.info('Endpoint circuit closed', { endpointId, userId, released });
    }
    return 'recovered';
  }

  const endpoint = await countEndpointFailure({ endpointId, now, transaction });
  if (!endpoint || endpoint.status !== 'active') return 'none';

  const failingForMs = now.getTime() - (endpoint.failing_since ?? now).getTime();
  if (failingForMs >= env.endpointDisableAfterSeconds * 1000) {
    const failingFor = describeDuration(failingForMs);
    const reason = `Every delivery failed for ${failingFor}`;
    const disabled = await disableFailingEndpoint({ endpointId, reason, transaction });
    if (!disabled) return 'none';
    await parkPendingDeliveries({ endpointId, exceptId: deliveryId, transaction });

    const message = NOTIFICATION_MESSAGES.TEMPLATES.ENDPOINT_DISABLED({ url: endpoint.url, failingFor });
    const notification = { user_id: userId, endpoint_id: endpointId, type: 'endpoint_disabled' as const, message };
    await createNotification({ values: notification, transaction });
    logger.warn('Endpoint disabled after failing too long', { endpointId, userId, failingForMs });
    return 'disabled';
  }

  const openUntil = endpoint.circuit_open_until;
  if (openUntil && openUntil > now) return 'none'; // already open: a try that started before it opened
  if (endpoint.consecutive_failures < env.breakerFailureThreshold) return 'none';

  const until = new Date(now.getTime() + env.breakerCooldownSeconds * 1000);
  await openCircuit({ endpointId, until, transaction });
  await parkPendingDeliveries({ endpointId, exceptId: deliveryId, transaction });
  if (openUntil) return 'circuit_reopened'; // the probe failed: owner already notified

  const message = NOTIFICATION_MESSAGES.TEMPLATES.ENDPOINT_FAILING({
    url: endpoint.url,
    failures: endpoint.consecutive_failures,
  });
  const notification = { user_id: userId, endpoint_id: endpointId, type: 'endpoint_failing' as const, message };
  await createNotification({ values: notification, transaction });
  logger.warn('Endpoint circuit opened', { endpointId, userId, failures: endpoint.consecutive_failures });
  return 'circuit_opened';
};
