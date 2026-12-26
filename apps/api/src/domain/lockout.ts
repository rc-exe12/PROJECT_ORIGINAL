import type { AppConfig } from '../config';

export type LockoutPolicy = AppConfig['lockout'];

/** Consecutive failed credential checks, and the moment until which sign-in is refused (0 when not locked). */
export interface LockoutState {
  readonly failedAttempts: number;
  readonly lockedUntil: number;
}

export const UNLOCKED: LockoutState = { failedAttempts: 0, lockedUntil: 0 };

/** Lock length in seconds after N consecutive failures: none below the threshold, then doubling up to the cap. */
export function lockSeconds(failures: number, policy: LockoutPolicy): number {
  if (failures < policy.threshold) return 0;
  const doublings = Math.min(failures - policy.threshold, 30);
  return Math.min(policy.maxSec, policy.baseSec * 2 ** doublings);
}

export const isLocked = (state: LockoutState, nowMs: number): boolean => state.lockedUntil > nowMs;

/** Whole seconds to wait, rounded up, never less than one. */
export function retryAfterSec(state: LockoutState, nowMs: number): number {
  return Math.max(1, Math.ceil((state.lockedUntil - nowMs) / 1000));
}

/** State after one more failed check. The lock starts on the failure that reaches the threshold. */
export function afterFailure(state: LockoutState, nowMs: number, policy: LockoutPolicy): LockoutState {
  const failedAttempts = state.failedAttempts + 1;
  const seconds = lockSeconds(failedAttempts, policy);
  return { failedAttempts, lockedUntil: seconds > 0 ? nowMs + seconds * 1000 : 0 };
}
