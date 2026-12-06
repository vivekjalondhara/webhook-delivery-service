export const DELIVERY_MESSAGES = {
  SUCCESS: {
    RESENT: "We'll send this delivery again shortly.",
    BULK_RESENT: (count: number) =>
      count === 0
        ? 'There are no failed deliveries to send again in this time range.'
        : `${count} failed ${count === 1 ? 'delivery is' : 'deliveries are'} now scheduled to be sent again.`,
  },
  ERROR: {
    // Also for another tenant's delivery: never reveal that it exists.
    NOT_FOUND: "We couldn't find this delivery.",
    NOT_FAILED: (status: string) =>
      status === 'succeeded'
        ? "This delivery already succeeded, so it doesn't need to be sent again."
        : "This delivery hasn't failed, so it doesn't need to be sent again. It is still being delivered.",
    ALREADY_RESENT: 'This delivery has already been sent again.',
    ENDPOINT_DISABLED: 'This webhook is currently turned off. Please turn it on before trying again.',
  },
} as const;
