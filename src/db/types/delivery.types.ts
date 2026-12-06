// ** Types **
import type { BigIntString } from './event.types';

// Shape of rows in the deliveries and delivery_attempts tables, as repositories write them.

// deliveries.status, same list as deliveries_status_check.
// pending: waiting for its next try | in_flight: a worker holds the lease and is sending
// succeeded: got a 2xx | dead: gave up (24 hours passed, or a final error) | cancelled: endpoint deleted
export type DeliveryStatus = 'pending' | 'in_flight' | 'succeeded' | 'dead' | 'cancelled';

// Why a try failed. Same list as the delivery_attempts CHECK constraint.
export type ErrorClass =
  'timeout' | 'dns' | 'tls' | 'conn_refused' | 'http_4xx' | 'http_5xx' | 'redirect' | 'too_large' | 'ssrf_blocked';

export interface NewDelivery {
  event_id: string;
  endpoint_id: string;
  user_id: string;
  ordering_key: string | null;
  ordering_seq: BigIntString | null;
  next_attempt_at: Date;
  expires_at: Date;
  replayed_from?: string | null; // set on a manual re-send
  created_by?: string | null; // the user on a manual re-send; null when the publisher created it
  updated_by?: string | null;
}

export interface NewDeliveryAttempt {
  delivery_id: string;
  endpoint_id: string;
  attempt_no: number;
  started_at: Date;
  duration_ms: number;
  status_code: number | null;
  error_class: ErrorClass | null;
  response_snippet: string | null;
}

// Where the next page of due deliveries starts: the last row of the previous page.
export interface DuePageCursor {
  nextAttemptAt: Date;
  id: string;
}

// Most tries in flight at once to one endpoint and to one tenant (ENDPOINT_/TENANT_MAX_IN_FLIGHT).
export interface InFlightLimits {
  perEndpoint: number;
  perTenant: number;
}

// What a finished try writes on the delivery row.
export interface DeliveryResultChanges {
  status: Extract<DeliveryStatus, 'pending' | 'succeeded' | 'dead' | 'cancelled'>;
  next_attempt_at?: Date; // only when going back to pending for a retry
  finished_at?: Date; // only when the delivery is over
  last_error_class: ErrorClass | null;
}
