import { UNLOCKED, afterFailure, isLocked, lockSeconds, retryAfterSec } from '../src/domain/lockout';

const POLICY = { threshold: 5, baseSec: 30, maxSec: 900 };

describe('lockout policy', () => {
  it('does not lock below the threshold', () => {
    expect([1, 2, 3, 4].map((n) => lockSeconds(n, POLICY))).toEqual([0, 0, 0, 0]);
  });

  it('doubles from the threshold and never exceeds the cap', () => {
    expect([5, 6, 7, 8, 9, 10, 11].map((n) => lockSeconds(n, POLICY))).toEqual([30, 60, 120, 240, 480, 900, 900]);
  });

  it('stays finite for absurd failure counts', () => {
    expect(lockSeconds(1_000_000, POLICY)).toBe(900);
  });

  it('locks on the failure that reaches the threshold and releases exactly at the deadline', () => {
    const t0 = 1_000_000;
    let state = UNLOCKED;
    for (let i = 0; i < 4; i++) state = afterFailure(state, t0, POLICY);
    expect(isLocked(state, t0)).toBe(false);
    state = afterFailure(state, t0, POLICY);
    expect(state.failedAttempts).toBe(5);
    expect(isLocked(state, t0 + 29_999)).toBe(true);
    expect(isLocked(state, t0 + 30_000)).toBe(false);
  });

  it('reports a whole-second wait, rounded up', () => {
    expect(retryAfterSec({ failedAttempts: 5, lockedUntil: 39_200 }, 10_000)).toBe(30);
    expect(retryAfterSec({ failedAttempts: 5, lockedUntil: 10_500 }, 10_000)).toBe(1);
  });
});
