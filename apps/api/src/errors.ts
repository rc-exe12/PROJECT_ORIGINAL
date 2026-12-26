export type ErrorDetails = Readonly<Record<string, string | number | boolean>>;

/** An error with an HTTP status and a stable machine-readable code. Messages never contain secrets. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly headers: Readonly<Record<string, string>> = {},
    readonly details: ErrorDetails = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
