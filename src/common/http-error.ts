// An error we expect and can show to the caller (wrong input, not found, no access...).
// Anything else becomes a 500 with a generic message.
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}
