// ** Packages **
import { Op, type Transaction } from "sequelize";

// ** Models **
import { Delivery } from "@/db/models/delivery.model";
import type { DeliveryAttempt } from "@/db/models/delivery-attempt.model";

// ** Types **
import type { DeliveryStatus, NewDelivery } from "@/db/types/delivery.types";
import type { Columns } from "@/db/types/model.types";

// Deliveries as the API and the publisher see them: fan-out, history, manual re-send, cancel.
// What the worker and relay do with them (claim, lease, park) is in delivery-worker.repository.ts.

// A re-send in these states is still running or got through: re-sending again would deliver twice.
const LIVE_REPLAY_STATUSES = [
  "pending",
  "in_flight",
  "succeeded",
] satisfies DeliveryStatus[];

// Publish fan-out: one row per subscribed endpoint, in the same transaction as the event.
export const createDeliveries = (params: {
  rows: NewDelivery[];
  transaction: Transaction;
}): Promise<Delivery[]> => {
  const { rows, transaction } = params;
  return Delivery.bulkCreate(rows, { transaction });
};

// A publish retry answers with the same count as the first time: original deliveries only.
export const countOriginalDeliveries = (eventId: string): Promise<number> =>
  Delivery.count({ where: { event_id: eventId, replayed_from: null } });

// Re-send: what a new delivery copies from the original, and its status.
export const findOwnedDelivery = (params: {
  userId: string;
  id: string;
}): Promise<Delivery | null> => {
  const { userId, id } = params;
  const attributes = [
    "id",
    "event_id",
    "endpoint_id",
    "user_id",
    "status",
    "replayed_from",
  ] satisfies Columns<Delivery>;
  return Delivery.findOne({ attributes, where: { id, user_id: userId } });
};

// An event's full delivery history: every delivery (re-sends included) with its attempts in order.
export const listEventDeliveries = (params: {
  userId: string;
  eventId: string;
}): Promise<Delivery[]> => {
  const { userId, eventId } = params;
  const attributes = [
    "id",
    "endpoint_id",
    "status",
    "attempt_count",
    "next_attempt_at",
    "expires_at",
    "last_error_class",
    "replayed_from",
    "finished_at",
    "created_at",
  ] satisfies Columns<Delivery>;
  const attemptAttributes = [
    "id",
    "attempt_no",
    "started_at",
    "duration_ms",
    "status_code",
    "error_class",
    "response_snippet",
  ] satisfies Columns<DeliveryAttempt>;
  return Delivery.findAll({
    attributes,
    where: { user_id: userId, event_id: eventId },
    include: [{ association: "attempts", attributes: attemptAttributes }],
    order: [
      ["created_at", "ASC"],
      ["attempts", "attempt_no", "ASC"],
    ],
  });
};

// ---- Manual re-send ------------------------------------------------------------------------------

// Is a re-send of `rootId` still running, or did one get through?
export const hasLiveReplay = async (rootId: string): Promise<boolean> => {
  const count = await Delivery.count({
    where: { replayed_from: rootId, status: LIVE_REPLAY_STATUSES },
  });
  return count > 0;
};

// Bulk re-send: an endpoint's original deliveries in [from, to) that ended dead, oldest first (uses
// deliveries_endpoint_created), minus those already re-sent with a live re-send. `more`: the page
// was full, so there may be more to re-send in a next call.
export const findResendCandidates = async (params: {
  userId: string;
  endpointId: string;
  from: Date;
  to: Date;
  limit: number;
}): Promise<{ deliveries: Delivery[]; more: boolean }> => {
  const { userId, endpointId, from, to, limit } = params;
  const dead = await Delivery.findAll({
    attributes: [
      "id",
      "event_id",
      "endpoint_id",
      "user_id",
    ] satisfies Columns<Delivery>,
    where: {
      user_id: userId,
      endpoint_id: endpointId,
      replayed_from: null,
      status: "dead",
      created_at: { [Op.gte]: from, [Op.lt]: to },
    },
    order: [["created_at", "ASC"]],
    limit,
  });
  if (!dead.length) return { deliveries: [], more: false };

  const deadIds = dead.map((delivery) => delivery.id);
  const liveReplays = await Delivery.findAll({
    attributes: ["replayed_from"] satisfies Columns<Delivery>,
    where: { replayed_from: deadIds, status: LIVE_REPLAY_STATUSES },
  });
  const alreadyResent = new Set(
    liveReplays.map((replay) => replay.replayed_from),
  );
  const deliveries = dead.filter((delivery) => !alreadyResent.has(delivery.id));
  return { deliveries, more: dead.length === limit };
};

// ON CONFLICT DO NOTHING: a delivery that another request re-sent at the same moment hits
// deliveries_one_open_replay and is skipped instead of failing the whole batch. bulkCreate hands back
// every row it was given (ids are made client-side), so the rows really inserted are read back.
export const createResends = async (params: {
  rows: NewDelivery[];
  transaction: Transaction;
}): Promise<Delivery[]> => {
  const { rows, transaction } = params;
  const attempted = await Delivery.bulkCreate(rows, {
    ignoreDuplicates: true,
    transaction,
  });
  const attemptedIds = attempted.map((row) => row.id);
  return Delivery.findAll({
    attributes: ["id"] satisfies Columns<Delivery>,
    where: { id: attemptedIds },
    transaction,
  });
};

// Endpoint deleted: work not yet started stops. in_flight deliveries are left to finish.
export const cancelPendingDeliveries = async (params: {
  endpointId: string;
  userId: string;
  transaction: Transaction;
}): Promise<number> => {
  const { endpointId, userId, transaction } = params;
  const changes = {
    status: "cancelled" as const,
    finished_at: new Date(),
    updated_by: userId,
  };
  const [count] = await Delivery.update(changes, {
    where: { endpoint_id: endpointId, status: "pending" },
    transaction,
  });
  return count;
};
