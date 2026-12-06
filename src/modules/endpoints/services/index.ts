// ** Packages **
import { UniqueConstraintError } from 'sequelize';

// ** Config **
import { env } from '@/config/env';

// ** Common **
import { publishSecretsChanged } from '@/common/cache-invalidation';
import { HttpError } from '@/common/http-error';
import { logError, logger } from '@/common/logger';

// ** Constants **
import { ENDPOINT_MESSAGES } from '@/modules/endpoints/constants/endpoint.constant';

// ** Database **
import { sequelize } from '@/db/sequelize';

// ** Models **
import type { Endpoint } from '@/db/models/endpoint.model';
import type { EndpointSecret } from '@/db/models/endpoint-secret.model';

// ** Repositories **
import {
  addSubscriptions,
  createEndpoint as createRecord,
  createSecret,
  deleteEndpoint as deleteRecord,
  findOwnedEndpoint,
  findUnexpiredSecretsForUpdate,
  listEndpoints as listRecords,
  removeSubscriptions,
  setSecretsExpiry,
  updateEndpoint as updateRecord,
} from '@/db/repositories/endpoint.repository';
import { cancelPendingDeliveries } from '@/db/repositories/delivery.repository';
import { releaseParkedDeliveries } from '@/db/repositories/delivery-worker.repository';
import { findActiveEventTypes } from '@/db/repositories/event-type.repository';

// ** Utils **
import { encryptSecret, generateSecret } from '@/utils/secret';
import { assertPublicUrl } from '@/utils/url-guard';

// ** Types **
import type { EndpointChanges } from '@/db/types/endpoint.types';
import type { CreateEndpointInput, UpdateEndpointInput } from '@/types/endpoint.types';

// 404, not 403, for another tenant's endpoint: do not reveal that the id exists.
const getOwnedOrFail = async (params: { userId: string; id: string }): Promise<Endpoint> => {
  const { userId, id } = params;
  const endpoint = await findOwnedEndpoint({ userId, id });
  if (!endpoint) throw new HttpError(404, ENDPOINT_MESSAGES.ERROR.NOT_FOUND);
  return endpoint;
};

const assertActiveEventTypes = async (names: string[]): Promise<void> => {
  const activeTypes = await findActiveEventTypes(names);
  const found = new Set(activeTypes.map((type) => type.name));
  const missing = names.filter((name) => !found.has(name));
  if (missing.length) throw new HttpError(422, ENDPOINT_MESSAGES.ERROR.UNKNOWN_EVENT_TYPES(missing));
};

export const listEndpoints = async (userId: string): Promise<Endpoint[]> => {
  try {
    return await listRecords(userId);
  } catch (error) {
    logError({ message: 'List endpoints failed', error, context: { userId } });
    throw error;
  }
};

export const getEndpoint = async (params: { userId: string; id: string }): Promise<Endpoint> => {
  const { userId, id } = params;
  try {
    return await getOwnedOrFail({ userId, id });
  } catch (error) {
    logError({ message: 'Get endpoint failed', error, context: { userId, endpointId: id } });
    throw error;
  }
};

// Returns the secret's value: this response is the only time the tenant sees it.
export const createEndpoint = async (params: {
  userId: string;
  input: CreateEndpointInput;
}): Promise<{ endpoint: Endpoint; secret: string }> => {
  const { userId, input } = params;
  const { url, event_types: eventTypes, description } = input;
  try {
    await assertPublicUrl(url);
    await assertActiveEventTypes(eventTypes);

    const secret = generateSecret();
    const encryptedSecret = encryptSecret(secret);
    // All or nothing: never an endpoint without subscriptions or without a secret.
    const endpointId = await sequelize.transaction(async (transaction) => {
      const newEndpoint = {
        user_id: userId,
        url,
        description: description || null,
        created_by: userId,
        updated_by: userId,
      };
      const endpoint = await createRecord({ values: newEndpoint, transaction });
      await addSubscriptions({ endpointId: endpoint.id, eventTypes, userId, transaction });
      await createSecret({ endpointId: endpoint.id, secretEncrypted: encryptedSecret, userId, transaction });
      return endpoint.id;
    });

    logger.info('Endpoint created', { userId, endpointId });
    const endpoint = await getOwnedOrFail({ userId, id: endpointId });
    return { endpoint, secret };
  } catch (error) {
    logError({ message: 'Create endpoint failed', error, context: { userId } });
    throw error;
  }
};

export const updateEndpoint = async (params: {
  userId: string;
  id: string;
  input: UpdateEndpointInput;
}): Promise<Endpoint> => {
  const { userId, id, input } = params;
  try {
    // A field left out of the request is undefined: it stays as it is.
    const { url, event_types: eventTypes, description, status } = input;
    const endpoint = await getOwnedOrFail({ userId, id });
    if (url !== undefined) await assertPublicUrl(url);
    if (eventTypes !== undefined) await assertActiveEventTypes(eventTypes);

    const changes: EndpointChanges = { updated_by: userId };
    if (url !== undefined) changes.url = url;
    if (description !== undefined) changes.description = description || null;
    if (status !== undefined) {
      changes.status = status;
      // On or off by the owner: a fresh start, and no system reason left on it.
      changes.disabled_reason = null;
      changes.consecutive_failures = 0;
      changes.failing_since = null;
      changes.circuit_open_until = null;
    }

    // Only the difference changes: kept types keep their row (and created_at/created_by).
    const current = (endpoint.event_types ?? []).map((row) => row.event_type_name);
    const wanted = eventTypes ?? current;
    const added = wanted.filter((name) => !current.includes(name));
    const removed = current.filter((name) => !wanted.includes(name));

    await sequelize.transaction(async (transaction) => {
      // Always runs, so updated_at/updated_by show the endpoint changed even if only its types did.
      await updateRecord({ endpoint, changes, transaction });
      // Turned back on: deliveries parked while it was failing are due again.
      if (status === 'active') await releaseParkedDeliveries({ endpointId: endpoint.id, now: new Date(), transaction });
      if (removed.length)
        await removeSubscriptions({ endpointId: endpoint.id, eventTypes: removed, userId, transaction });
      if (added.length) await addSubscriptions({ endpointId: endpoint.id, eventTypes: added, userId, transaction });
    });

    const fields = Object.keys(input);
    logger.info('Endpoint updated', { userId, endpointId: id, fields });
    return await getOwnedOrFail({ userId, id });
  } catch (error) {
    logError({ message: 'Update endpoint failed', error, context: { userId, endpointId: id } });
    throw error;
  }
};

// Soft delete: the row stays for history; subscriptions and secrets stay with it.
// Deliveries not yet started are cancelled; in_flight ones are left to finish.
export const deleteEndpoint = async (params: { userId: string; id: string }): Promise<void> => {
  const { userId, id } = params;
  try {
    const endpoint = await getOwnedOrFail({ userId, id });
    let cancelledDeliveries = 0;
    await sequelize.transaction(async (transaction) => {
      const changes = { status: 'disabled' as const, updated_by: userId };
      await updateRecord({ endpoint, changes, transaction });
      cancelledDeliveries = await cancelPendingDeliveries({ endpointId: endpoint.id, userId, transaction });
      await deleteRecord({ endpoint, transaction });
    });
    logger.info('Endpoint deleted', { userId, endpointId: id, cancelledDeliveries });
  } catch (error) {
    logError({ message: 'Delete endpoint failed', error, context: { userId, endpointId: id } });
    throw error;
  }
};

// The old secret keeps signing for graceSeconds, so no delivery is rejected while the
// receiver switches over. graceSeconds = 0 stops every old secret at once (leaked secret).
export const rotateSecret = async (params: {
  userId: string;
  id: string;
  graceSeconds?: number;
}): Promise<{ record: EndpointSecret; secret: string }> => {
  const { userId, id, graceSeconds = env.secretGraceSeconds } = params;
  try {
    const endpoint = await getOwnedOrFail({ userId, id });
    const secret = generateSecret();
    const encryptedSecret = encryptSecret(secret);

    const record = await sequelize.transaction(async (transaction) => {
      const now = new Date(); // one clock for "still unexpired" and the new expiry
      const unexpired = await findUnexpiredSecretsForUpdate({ endpointId: endpoint.id, now, transaction });

      // At most two secrets sign at once; a third would leave the receiver guessing.
      if (graceSeconds > 0 && unexpired.some((old) => old.expires_at !== null)) {
        throw new HttpError(409, ENDPOINT_MESSAGES.ERROR.SECRET_STILL_RETIRING);
      }

      // With grace > 0 this is only the active secret; with 0 it also ends any retiring one.
      if (unexpired.length) {
        const oldSecretIds = unexpired.map((old) => old.id);
        const expiresAt = new Date(now.getTime() + graceSeconds * 1000);
        await setSecretsExpiry({ ids: oldSecretIds, expiresAt, userId, transaction });
      }
      return createSecret({ endpointId: endpoint.id, secretEncrypted: encryptedSecret, userId, transaction });
    });

    logger.info('Endpoint secret rotated', { userId, endpointId: id, secretId: record.id, graceSeconds });
    // Workers drop their cached secrets for this endpoint now. If Redis is down the rotation still
    // stands; workers then pick it up within SIGNING_SECRET_CACHE_SECONDS.
    await publishSecretsChanged(endpoint.id).catch((error: unknown) =>
      logError({
        message: 'Secret rotation not broadcast; workers catch up within the cache TTL',
        error,
        context: { endpointId: id },
      }),
    );
    return { record, secret };
  } catch (error) {
    // Two rotations at the same moment: the one-active-secret index stops the second.
    const failure =
      error instanceof UniqueConstraintError ? new HttpError(409, ENDPOINT_MESSAGES.ERROR.ROTATION_IN_PROGRESS) : error;
    logError({ message: 'Rotate secret failed', error: failure, context: { userId, endpointId: id } });
    throw failure;
  }
};
