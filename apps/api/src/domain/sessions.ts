import type { AppConfig } from '../config';
import { sha256, token as randomToken } from '../server-crypto';
import type { SessionRecord, VaultTx } from '../store/types';

/** Raw cookie values, tickets and enrollment ids: URL-safe base64, 22 to 64 characters. */
export const OPAQUE_TOKEN = /^[A-Za-z0-9_-]{22,64}$/;

/** Idle expiry moves forward at most once per interval, so an active page does not write on every request. */
export const TOUCH_INTERVAL_MS = 60_000;

export interface RequestMeta {
  readonly ip: string;
  readonly userAgent: string;
}

export interface OpenedSession {
  /** The raw cookie value. Only its SHA-256 is stored. */
  readonly token: string;
  readonly session: SessionRecord;
}

export const sessionIdOf = (rawToken: string): string => sha256(rawToken);

export async function openSession(tx: VaultTx, cfg: AppConfig, nowMs: number, meta: RequestMeta): Promise<OpenedSession> {
  const token = randomToken(32);
  const session: SessionRecord = {
    id: sessionIdOf(token),
    createdAt: nowMs,
    lastSeenAt: nowMs,
    idleExpiresAt: nowMs + cfg.idleTimeoutSec * 1000,
    absoluteExpiresAt: nowMs + cfg.absoluteTimeoutSec * 1000,
    stepUpUntil: 0,
    ip: meta.ip,
    userAgent: meta.userAgent.slice(0, 256),
  };
  await tx.putSession(session);
  return { token, session };
}

/** Returns the live session for a raw token and slides its idle window. Expired sessions are deleted. */
export async function resolveSession(tx: VaultTx, cfg: AppConfig, nowMs: number, rawToken: string): Promise<SessionRecord | null> {
  if (!OPAQUE_TOKEN.test(rawToken)) return null;
  const id = sessionIdOf(rawToken);
  const session = await tx.getSession(id);
  if (!session) return null;
  if (nowMs >= session.idleExpiresAt || nowMs >= session.absoluteExpiresAt) {
    await tx.deleteSession(id);
    return null;
  }
  if (nowMs - session.lastSeenAt < TOUCH_INTERVAL_MS) return session;
  const touched: SessionRecord = {
    ...session,
    lastSeenAt: nowMs,
    idleExpiresAt: Math.min(nowMs + cfg.idleTimeoutSec * 1000, session.absoluteExpiresAt),
  };
  await tx.putSession(touched);
  return touched;
}

export const hasFreshStepUp = (session: SessionRecord, nowMs: number): boolean => session.stepUpUntil > nowMs;

/** Marks the session as re-authenticated, for the step-up window only. */
export async function grantStepUp(tx: VaultTx, cfg: AppConfig, nowMs: number, session: SessionRecord): Promise<SessionRecord> {
  const granted: SessionRecord = {
    ...session,
    stepUpUntil: Math.min(nowMs + cfg.stepUpSec * 1000, session.absoluteExpiresAt),
  };
  await tx.putSession(granted);
  return granted;
}
