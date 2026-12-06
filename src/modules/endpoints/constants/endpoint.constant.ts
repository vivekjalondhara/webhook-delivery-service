export const ENDPOINT_MESSAGES = {
  SUCCESS: {
    LISTED: 'Webhooks loaded.',
    FETCHED: 'Webhook loaded.',
    CREATED: "Webhook added. Copy the signing secret now: we won't show it again.",
    UPDATED: 'Your changes have been saved.',
    DELETED: 'Webhook deleted.',
    SECRET_ROTATED: "A new signing secret has been created. Copy it now: we won't show it again.",
  },
  ERROR: {
    // Also for another tenant's webhook: never reveal that it exists.
    NOT_FOUND: "We couldn't find this webhook. It may have been deleted.",
    UNKNOWN_EVENT_TYPES: (names: string[]) =>
      `Some of the selected events aren't available: ${names.join(', ')}. Please review your selection and try again.`,
    SECRET_STILL_RETIRING:
      'Your previous signing secret is still active. Please wait until it expires, or rotate again with grace_seconds set to 0.',
    ROTATION_IN_PROGRESS: 'A new signing secret is already being created. Please try again in a moment.',
    // URL checks (utils/url-guard).
    URL_INVALID: "This doesn't look like a valid web address. Please check it and try again.",
    URL_HAS_CREDENTIALS:
      'Please remove the username and password from the web address. Use the signing secret to verify requests instead.',
    URL_NOT_HTTPS: 'Please enter a secure web address that starts with https://.',
    URL_NOT_RESOLVED: "We couldn't find this website. Please check the address and try again.",
    URL_PRIVATE:
      "This web address can't be used because it points to a private network. Please enter a publicly accessible address.",
  },
} as const;
