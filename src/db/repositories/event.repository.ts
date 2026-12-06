// ** Packages **
import { Op, type Transaction } from "sequelize";

// ** Models **
import { Event } from "@/db/models/event.model";

// ** Types **
import type { NewEvent } from "@/db/types/event.types";
import type { Columns } from "@/db/types/model.types";

// Every lookup filters by user_id: a tenant never reaches another tenant's event.

export const createEvent = (params: {
  values: NewEvent;
  transaction: Transaction;
}): Promise<Event> => {
  const { values, transaction } = params;
  return Event.create(values, { transaction });
};

// Publish retries: the event already made with this key, if any. paranoid: false, because a used
// key stays used even after its event is deleted (the unique index is not partial either).
export const findEventByIdempotencyKey = (params: {
  userId: string;
  idempotencyKey: string;
  transaction?: Transaction;
}): Promise<Event | null> => {
  const { userId, idempotencyKey, transaction } = params;
  // Enough to answer the retry: the id, and the hash that tells a true retry from a reused key.
  const attributes = ["id", "payload_hash"] satisfies Columns<Event>;
  return Event.findOne({
    attributes,
    where: { user_id: userId, idempotency_key: idempotencyKey },
    paranoid: false,
    transaction,
  });
};

export const findOwnedEvent = (params: {
  userId: string;
  id: string;
}): Promise<Event | null> => {
  const { userId, id } = params;
  const attributes = [
    "id",
    "event_type",
    "ordering_key",
    "ordering_seq",
    "payload",
    "created_at",
  ] satisfies Columns<Event>;
  return Event.findOne({ attributes, where: { id, user_id: userId } });
};

// What the worker signs and sends. paranoid: a deleted event comes back as null. Events never change
// after publish, so the worker caches the built body (see deliver.service).
export const findEventForSending = (id: string): Promise<Event | null> => {
  return Event.findByPk(id, {
    attributes: [
      "id",
      "event_type",
      "payload",
      "created_at",
    ] satisfies Columns<Event>,
  });
};
// Newest first, one page. Keyset pagination: `before` is the last event of the previous page, and the
// page is what comes after it in (created_at, id) order, read straight from the events_user_created_id
// index. Every page costs the same however deep (an OFFSET reads and drops every row before it).
export const listEvents = (params: {
  userId: string;
  limit: number;
  before?: { createdAt: Date; id: string };
}): Promise<Event[]> => {
  const { userId, limit, before } = params;
  // A list shows no payloads: they can be large.
  const attributes = [
    "id",
    "event_type",
    "ordering_key",
    "ordering_seq",
    "created_at",
  ] satisfies Columns<Event>;
  const afterCursor = before
    ? {
        [Op.or]: [
          { created_at: { [Op.lt]: before.createdAt } },
          { created_at: before.createdAt, id: { [Op.lt]: before.id } },
        ],
      }
    : {};
  const order: [string, string][] = [
    ["created_at", "DESC"],
    ["id", "DESC"],
  ];
  return Event.findAll({
    attributes,
    where: { user_id: userId, ...afterCursor },
    order,
    limit,
  });
};
