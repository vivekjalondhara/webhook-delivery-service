// Shape of rows in the event_types table, as repositories write them.

export interface NewEventType {
  name: string;
  description: string | null;
  created_by: string;
  updated_by: string;
}

// Only these fields can change; the name is permanent.
export interface EventTypeChanges {
  description?: string | null;
  is_active?: boolean;
  updated_by: string; // required: every change records who made it
}
