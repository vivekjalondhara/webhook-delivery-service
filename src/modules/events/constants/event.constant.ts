// Publishing is used by our own services (developers), so those messages name the exact field or header.
export const EVENT_MESSAGES = {
  SUCCESS: {
    ACCEPTED: 'Event accepted and will be delivered shortly.',
    ALREADY_ACCEPTED: 'This event was already accepted. No new event was created.',
    LISTED: 'Events loaded.',
    FETCHED: 'Event loaded.',
  },
  ERROR: {
    // Also for another tenant's event: never reveal that it exists.
    NOT_FOUND: "We couldn't find this event.",
    PUBLISHER_TOKEN_REQUIRED: 'Please send the publisher token in the Authorization header.',
    PUBLISHER_TOKEN_INVALID: "The publisher token isn't valid. Please check it and try again.",
    TENANT_CANNOT_PUBLISH: "You don't have permission to publish events. Only our internal services can do this.",
    USER_NOT_ACTIVE: "We couldn't find an active account for this user_id. Please check it and try again.",
    UNKNOWN_EVENT_TYPE: (name: string) => `The event type ${name} doesn't exist or is turned off.`,
    IDEMPOTENCY_KEY_REUSED:
      'This Idempotency-Key was already used for a different event. Please send the new event with a new Idempotency-Key.',
    PAYLOAD_TOO_LARGE: (params: { bytes: number; limit: number }) => {
      const { bytes, limit } = params;
      return `The payload is too large (${bytes} bytes). Please keep it under ${limit} bytes and try again.`;
    },
    IDEMPOTENCY_KEY_FORMAT: 'Idempotency-Key may only use printable characters, without spaces.',
  },
} as const;
