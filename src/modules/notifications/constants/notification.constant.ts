export const NOTIFICATION_MESSAGES = {
  SUCCESS: {
    LISTED: 'Notifications loaded.',
  },
  // Stored as notifications and shown to the webhook's owner.
  TEMPLATES: {
    ENDPOINT_FAILING: (params: { url: string; failures: number }) => {
      const { url, failures } = params;
      return `Your webhook ${url} has failed ${failures} deliveries in a row. We've paused it for a short time and will keep trying. If it keeps failing, we'll turn it off. Ask for a diagnosis to see what's wrong.`;
    },
    ENDPOINT_DISABLED: (params: { url: string; failingFor: string }) => {
      const { url, failingFor } = params;
      return `We've turned off your webhook ${url} because every delivery failed for ${failingFor}. Once it's fixed, turn it back on and re-send any failed deliveries.`;
    },
  },
} as const;
