export const EVENT_TYPE_MESSAGES = {
  SUCCESS: {
    LISTED: 'Event types loaded.',
    CREATED: 'Event type added.',
    UPDATED: 'Your changes have been saved.',
  },
  ERROR: {
    NOT_FOUND: "We couldn't find this event type.",
    ALREADY_EXISTS: 'An event type with this name already exists.',
    NAME_FORMAT: '{{#label}} must look like order.paid: lowercase letters, digits and _, separated by dots.',
  },
} as const;
