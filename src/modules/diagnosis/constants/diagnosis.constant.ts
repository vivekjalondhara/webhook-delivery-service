export const DIAGNOSIS_MESSAGES = {
  SUCCESS: {
    DIAGNOSED: "Here's what we found about this webhook's recent deliveries.",
  },
  ERROR: {
    TOO_MANY_REQUESTS: "You've asked for a lot of diagnoses in a short time. Please wait a minute and try again.",
  },
} as const;
