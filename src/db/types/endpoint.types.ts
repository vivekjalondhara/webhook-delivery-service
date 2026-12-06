// Shape of rows in the endpoints table, as repositories write them.

// endpoints.status, same list as endpoints_status_check.
export type EndpointStatus = 'active' | 'disabled';

export interface NewEndpoint {
  user_id: string;
  url: string;
  description: string | null;
  created_by: string;
  updated_by: string;
}

// Only these fields can change; user_id and id never do.
export interface EndpointChanges {
  url?: string;
  description?: string | null;
  status?: EndpointStatus;
  updated_by: string; // required: every change records who made it
  // Reset when the owner turns the endpoint back on.
  consecutive_failures?: number;
  failing_since?: Date | null;
  circuit_open_until?: Date | null;
  disabled_reason?: string | null;
}
