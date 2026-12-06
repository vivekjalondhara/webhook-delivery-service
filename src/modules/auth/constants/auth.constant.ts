export const AUTH_MESSAGES = {
  SUCCESS: {
    REGISTERED: 'Your account is ready! Please sign in to get started.',
    LOGGED_IN: 'Signed in successfully.',
    LOGGED_OUT: 'Signed out successfully.',
    CURRENT_USER: 'Account details loaded.',
  },
  ERROR: {
    // Same message for an unknown email and a wrong password: never reveal which emails exist.
    INVALID_CREDENTIALS: "The email or password you entered isn't correct. Please try again.",
    ACCOUNT_DISABLED: 'Your account is currently unavailable. Please contact our support team for help.',
    EMAIL_TAKEN: 'This email address is already registered. Please sign in or use a different email address.',
    TOO_MANY_ATTEMPTS: "You've tried signing in too many times. Please wait a moment before trying again.",
  },
} as const;
