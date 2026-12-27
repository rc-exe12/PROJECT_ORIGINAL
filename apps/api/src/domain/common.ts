import { ApiError } from '../errors';
import { fail, ok, type Result } from '../result';
import type { SessionRecord, VaultTx } from '../store/types';
import type { AppContext } from '../tokens';
import { hasFreshStepUp, resolveSession, type RequestMeta } from './sessions';

/** What the browser receives when an authenticator is enrolled: the secret once, plus an otpauth URI for authenticator apps. */
export interface Enrollment {
  readonly enrollmentId: string;
  readonly secret: string;
  readonly otpauthUri: string;
  readonly expiresAt: number;
}

export const notInitialized = (): ApiError => new ApiError(409, 'not_initialized', 'The vault has not been set up yet.');
export const notSignedIn = (): ApiError => new ApiError(401, 'not_signed_in', 'Sign in first.');
export const stepUpRequired = (): ApiError =>
  new ApiError(403, 'step_up_required', 'Confirm your password and authenticator code first.');

/** Codes may be typed with a space in the middle. */
export const normalizeOtp = (input: string): string => input.replace(/\s/g, '');

export async function audit(
  tx: VaultTx,
  nowMs: number,
  meta: RequestMeta,
  type: string,
  detail: string | null = null,
): Promise<void> {
  await tx.appendAudit({ at: nowMs, type, ip: meta.ip, userAgent: meta.userAgent.slice(0, 256), detail });
}

/** The caller's live session. Sensitive actions also need a step-up window that has not expired. */
export async function currentSession(
  tx: VaultTx,
  ctx: AppContext,
  nowMs: number,
  rawSession: string | undefined,
  options: { readonly freshStepUp: boolean },
): Promise<Result<SessionRecord>> {
  const session = rawSession ? await resolveSession(tx, ctx.cfg, nowMs, rawSession) : null;
  if (!session) return fail(notSignedIn());
  if (options.freshStepUp && !hasFreshStepUp(session, nowMs)) return fail(stepUpRequired());
  return ok(session);
}

/** Ends every session except the one given. Returns how many were ended. */
export async function revokeOtherSessions(tx: VaultTx, keepId: string): Promise<number> {
  let revoked = 0;
  for (const session of await tx.listSessions()) {
    if (session.id !== keepId) {
      await tx.deleteSession(session.id);
      revoked += 1;
    }
  }
  return revoked;
}
