// Shape of rows in the events table, as repositories write them.

// Postgres BIGINT comes back from the pg driver as a string (it can exceed Number.MAX_SAFE_INTEGER).
export type BigIntString = string;

export interface NewEvent {
  user_id: string;
  event_type: string;
  payload: unknown;
  payload_hash: string;
  idempotency_key: string;
  ordering_key: string | null;
  ordering_seq: BigIntString | null;
}
