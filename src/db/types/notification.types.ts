// Shape of rows in the notifications table, as repositories write them.

// endpoint_failing: the circuit breaker opened (tries paused for a while).
// endpoint_disabled: the endpoint kept failing for too long and was turned off.
export type NotificationType = 'endpoint_failing' | 'endpoint_disabled';

export interface NewNotification {
  user_id: string;
  endpoint_id: string | null;
  type: NotificationType;
  message: string;
}
