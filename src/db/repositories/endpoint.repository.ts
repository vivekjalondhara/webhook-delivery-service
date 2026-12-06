// ** Packages **
import { Op, type Transaction } from "sequelize";

// ** Models **
import { Endpoint } from "@/db/models/endpoint.model";
import { EndpointEventType } from "@/db/models/endpoint-event-type.model";
import { EndpointSecret } from "@/db/models/endpoint-secret.model";

// ** Types **
import type { EndpointChanges, NewEndpoint } from "@/db/types/endpoint.types";
import type { Columns } from "@/db/types/model.types";

// Active (no expiry) or retiring (expiry still ahead at `now`).
const unexpired = (now: Date) => ({
  [Op.or]: [{ expires_at: null }, { expires_at: { [Op.gt]: now } }],
});

// What the API shows about an endpoint (presentEndpoint) and what the services check on it.
const ENDPOINT_FIELDS = [
  "id",
  "user_id",
  "url",
  "description",
  "status",
  "consecutive_failures",
  "failing_since",
  "circuit_open_until",
  "circuit_probe_until",
  "disabled_reason",
  "created_at",
  "updated_at",
] satisfies Columns<Endpoint>;

// Its subscribed event types, and its unexpired secrets as metadata only (never the secret itself).
// The API shows these as of the request, so `now` is the time of the read.
const withDetails = (now: Date) => [
  {
    association: "event_types",
    attributes: ["id", "event_type_name"] satisfies Columns<EndpointEventType>,
  },
  {
    association: "secrets",
    attributes: [
      "id",
      "expires_at",
      "created_at",
    ] satisfies Columns<EndpointSecret>,
    required: false,
    where: unexpired(now),
  },
];

export const listEndpoints = (userId: string): Promise<Endpoint[]> =>
  Endpoint.findAll({
    attributes: ENDPOINT_FIELDS,
    where: { user_id: userId },
    include: withDetails(new Date()),
    order: [["created_at", "DESC"]],
  });

export const findOwnedEndpoint = (params: {
  userId: string;
  id: string;
}): Promise<Endpoint | null> => {
  const { userId, id } = params;
  return Endpoint.findOne({
    attributes: ENDPOINT_FIELDS,
    where: { id, user_id: userId },
    include: withDetails(new Date()),
  });
};

// Publish fan-out: the user's active endpoints subscribed to this type. Deleted endpoints and
// removed subscriptions are left out by paranoid. Only ids: nothing else is needed.
export const findSubscribedEndpoints = (params: {
  userId: string;
  eventType: string;
  transaction: Transaction;
}): Promise<Endpoint[]> => {
  const { userId, eventType, transaction } = params;
  return Endpoint.findAll({
    attributes: ["id"] satisfies Columns<Endpoint>,
    where: { user_id: userId, status: "active" },
    include: [
      {
        association: "event_types",
        attributes: [],
        where: { event_type_name: eventType },
        required: true,
      },
    ],
    transaction,
  });
};

export const createEndpoint = (params: {
  values: NewEndpoint;
  transaction: Transaction;
}): Promise<Endpoint> => {
  const { values, transaction } = params;
  return Endpoint.create(values, { transaction });
};

export const updateEndpoint = (params: {
  endpoint: Endpoint;
  changes: EndpointChanges;
  transaction: Transaction;
}): Promise<Endpoint> => {
  const { endpoint, changes, transaction } = params;
  return endpoint.update(changes, { transaction });
};

export const deleteEndpoint = async (params: {
  endpoint: Endpoint;
  transaction: Transaction;
}): Promise<void> => {
  const { endpoint, transaction } = params;
  await endpoint.destroy({ transaction });
};

// Subscription and secret changes: who made them, inside the caller's transaction.
interface SubscriptionChange {
  endpointId: string;
  eventTypes: string[];
  userId: string;
  transaction: Transaction;
}

export const addSubscriptions = async (
  params: SubscriptionChange,
): Promise<void> => {
  const { endpointId, eventTypes, userId, transaction } = params;
  const rows = eventTypes.map((eventTypeName) => ({
    endpoint_id: endpointId,
    event_type_name: eventTypeName,
    created_by: userId,
    updated_by: userId,
  }));
  await EndpointEventType.bulkCreate(rows, { transaction });
};

// Soft delete: records who removed the subscription, then sets deleted_at.
export const removeSubscriptions = async (
  params: SubscriptionChange,
): Promise<void> => {
  const { endpointId, eventTypes, userId, transaction } = params;
  const where = { endpoint_id: endpointId, event_type_name: eventTypes };
  await EndpointEventType.update(
    { updated_by: userId },
    { where, transaction },
  );
  await EndpointEventType.destroy({ where, transaction });
};

export const createSecret = (params: {
  endpointId: string;
  secretEncrypted: string;
  userId: string;
  transaction: Transaction;
}): Promise<EndpointSecret> => {
  const { endpointId, secretEncrypted, userId, transaction } = params;
  const values = {
    endpoint_id: endpointId,
    secret_encrypted: secretEncrypted,
    created_by: userId,
    updated_by: userId,
  };
  return EndpointSecret.create(values, { transaction });
};

// Locks the rows (FOR UPDATE) so two rotations of one endpoint run one after the other.
export const findUnexpiredSecretsForUpdate = (params: {
  endpointId: string;
  now: Date;
  transaction: Transaction;
}): Promise<EndpointSecret[]> => {
  const { endpointId, now, transaction } = params;
  return EndpointSecret.findAll({
    attributes: ["id", "expires_at"] satisfies Columns<EndpointSecret>,
    where: { endpoint_id: endpointId, ...unexpired(now) },
    lock: true,
    transaction,
  });
};

export const setSecretsExpiry = async (params: {
  ids: string[];
  expiresAt: Date;
  userId: string;
  transaction: Transaction;
}): Promise<void> => {
  const { ids, expiresAt, userId, transaction } = params;
  await EndpointSecret.update(
    { expires_at: expiresAt, updated_by: userId },
    { where: { id: ids }, transaction },
  );
};

// Every secret that still signs: the active one, plus the retiring one during a rotation.
// expires_at: the worker caches the set no longer than its first secret stays valid.
export const findSigningSecrets = (params: {
  endpointId: string;
  now: Date;
}): Promise<EndpointSecret[]> => {
  const { endpointId, now } = params;
  return EndpointSecret.findAll({
    attributes: [
      "secret_encrypted",
      "expires_at",
    ] satisfies Columns<EndpointSecret>,
    where: { endpoint_id: endpointId, ...unexpired(now) },
  });
};

// ---- Health (written by the workers) -------------------------------------------------------------

// A success closes the circuit and ends the failure streak. Writes only when something changes,
// so a healthy endpoint's row is not rewritten on every delivery. Returns true if it closed an open
// circuit (the caller then releases the parked deliveries).
// shortcut: up to 2 UPDATEs by primary key per success (cheap); merge them if success traffic gets heavy.
export const markEndpointHealthy = async (params: {
  endpointId: string;
  transaction: Transaction;
}): Promise<boolean> => {
  const { endpointId, transaction } = params;
  const changes = {
    consecutive_failures: 0,
    failing_since: null,
    circuit_open_until: null,
    circuit_probe_until: null,
  };
  const [closed] = await Endpoint.update(changes, {
    where: { id: endpointId, circuit_open_until: { [Op.ne]: null } },
    transaction,
  });
  if (closed) return true;
  await Endpoint.update(changes, {
    where: { id: endpointId, consecutive_failures: { [Op.gt]: 0 } },
    transaction,
  });
  return false;
};

// One more failure, counted in the database so concurrent workers never lose a count:
// increment is one atomic "consecutive_failures + 1" in Postgres, and failing_since is set only by
// the first failure of a streak. Returns the row after the change; null if the endpoint was deleted.
// shortcut: 3 round trips by primary key, only on failures; fine unless failure bursts make it a hot path.
export const countEndpointFailure = async (params: {
  endpointId: string;
  now: Date;
  transaction: Transaction;
}): Promise<Endpoint | null> => {
  const { endpointId, now, transaction } = params;
  await Endpoint.increment("consecutive_failures", {
    where: { id: endpointId },
    transaction,
  });
  await Endpoint.update(
    { failing_since: now },
    { where: { id: endpointId, failing_since: null }, transaction },
  );
  const attributes = [
    "id",
    "url",
    "status",
    "consecutive_failures",
    "failing_since",
    "circuit_open_until",
    "circuit_probe_until",
  ] satisfies Columns<Endpoint>;
  return Endpoint.findByPk(endpointId, { attributes, transaction });
};

export const openCircuit = async (params: {
  endpointId: string;
  until: Date;
  transaction: Transaction;
}): Promise<void> => {
  const { endpointId, until, transaction } = params;
  await Endpoint.update(
    { circuit_open_until: until, circuit_probe_until: null },
    { where: { id: endpointId }, transaction },
  );
};

// Returns false if it was not active (the owner, or another worker, got there first).
export const disableFailingEndpoint = async (params: {
  endpointId: string;
  reason: string;
  transaction: Transaction;
}): Promise<boolean> => {
  const { endpointId, reason, transaction } = params;
  const changes = {
    status: "disabled" as const,
    disabled_reason: reason,
    circuit_open_until: null,
    circuit_probe_until: null,
  };
  const [count] = await Endpoint.update(changes, {
    where: { id: endpointId, status: "active" },
    transaction,
  });
  return count === 1;
};
