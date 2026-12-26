import type { ApiError } from './errors';

/**
 * Transactions return a Result when a failure must still be committed (for example, a failed login
 * that increments the lockout counter). Throwing rolls a transaction back; returning fail() commits it.
 */
export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: ApiError };

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const fail = (error: ApiError): Result<never> => ({ ok: false, error });
