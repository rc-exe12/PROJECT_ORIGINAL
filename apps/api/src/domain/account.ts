import type { AccountPayload, Envelope } from '@original/vault-crypto';
import { ApiError } from '../errors';
import { fail, ok, type Result } from '../result';
import { keyedHash, openSecret, sealSecret, token as randomToken } from '../server-crypto';
import type { AppContext } from '../tokens';
import { matchTotp, newTotpSecret, otpauthUri, toBase32 } from '../totp';
import { audit, currentSession, normalizeOtp, notInitialized, revokeOtherSessions, type Enrollment } from './common';
import type { RequestMeta } from './sessions';

const MAX_ENROLLMENT_ATTEMPTS = 5;

export interface ChangeOutcome {
  readonly revokedOtherSessions: number;
}

/**
 * Replaces the password verifier, KDF parameters and wrapped keys. The browser re-wraps the same vault key,
 * so items stay readable. Other sessions end, and this session needs a new step-up before its next sensitive action.
 */
export async function changePassword(
  ctx: AppContext,
  meta: RequestMeta,
  rawSession: string | undefined,
  account: AccountPayload,
): Promise<Result<ChangeOutcome>> {
  return ctx.store.transact(async (tx): Promise<Result<ChangeOutcome>> => {
    const nowMs = ctx.clock.now();
    const current = await currentSession(tx, ctx, nowMs, rawSession, { freshStepUp: true });
    if (!current.ok) return fail(current.error);
    const owner = await tx.getOwner();
    if (!owner) return fail(notInitialized());

    await tx.putOwner({
      ...owner,
      kdf: account.kdf,
      authHash: keyedHash(ctx.keys.authPepper, account.authVerifier),
      recoveryHash: keyedHash(ctx.keys.recoveryPepper, account.recoveryVerifier),
      wrappedVaultKey: account.wrappedVaultKey,
      wrappedVaultKeyRecovery: account.wrappedVaultKeyRecovery,
    });
    const revoked = await revokeOtherSessions(tx, current.value.id);
    await tx.putSession({ ...current.value, stepUpUntil: 0 });
    await audit(tx, nowMs, meta, 'password.changed', `other_sessions_revoked=${revoked}`);
    return ok({ revokedOtherSessions: revoked });
  });
}

/** Starts a new authenticator. It replaces the current one only when completed, and it belongs to this session. */
export async function beginMfaEnrollment(
  ctx: AppContext,
  meta: RequestMeta,
  rawSession: string | undefined,
): Promise<Result<Enrollment>> {
  return ctx.store.transact(async (tx): Promise<Result<Enrollment>> => {
    const nowMs = ctx.clock.now();
    const current = await currentSession(tx, ctx, nowMs, rawSession, { freshStepUp: true });
    if (!current.ok) return fail(current.error);
    if (!(await tx.getOwner())) return fail(notInitialized());

    const secret = newTotpSecret();
    const enrollmentId = randomToken(16);
    const expiresAt = nowMs + ctx.cfg.enrollmentSec * 1000;
    await tx.putPending({
      id: enrollmentId,
      purpose: 'mfa',
      sessionId: current.value.id,
      totpSealed: sealSecret(ctx.keys.totpKey, secret),
      draft: null,
      attempts: 0,
      expiresAt,
    });
    await audit(tx, nowMs, meta, 'mfa.enroll_started');
    const secretBase32 = toBase32(secret);
    return ok({ enrollmentId, secret: secretBase32, otpauthUri: otpauthUri(secretBase32, 'owner'), expiresAt });
  });
}

/** Confirms the new authenticator with a current code. Replaces the old one and ends other sessions. */
export async function completeMfaEnrollment(
  ctx: AppContext,
  meta: RequestMeta,
  rawSession: string | undefined,
  input: { readonly enrollmentId: string; readonly code: string },
): Promise<Result<ChangeOutcome>> {
  return ctx.store.transact(async (tx): Promise<Result<ChangeOutcome>> => {
    const nowMs = ctx.clock.now();
    const current = await currentSession(tx, ctx, nowMs, rawSession, { freshStepUp: true });
    if (!current.ok) return fail(current.error);
    const owner = await tx.getOwner();
    if (!owner) return fail(notInitialized());

    // An enrolment belongs to the session that started it. Any other session gets the same answer as an unknown id.
    const pending = await tx.getPending(input.enrollmentId);
    if (!pending || pending.purpose !== 'mfa' || pending.sessionId !== current.value.id || nowMs >= pending.expiresAt) {
      return fail(new ApiError(410, 'enrollment_expired', 'Enrolment timed out or was not found. Start again.'));
    }
    if (pending.attempts >= MAX_ENROLLMENT_ATTEMPTS) {
      await tx.deletePending(pending.id);
      return fail(new ApiError(429, 'too_many_attempts', 'Start enrolment again.'));
    }
    const step = matchTotp(openSecret(ctx.keys.totpKey, pending.totpSealed), normalizeOtp(input.code), nowMs);
    if (step === null) {
      await tx.putPending({ ...pending, attempts: pending.attempts + 1 });
      await audit(tx, nowMs, meta, 'mfa.enroll_failed');
      return fail(new ApiError(401, 'invalid_code', 'The authenticator code is incorrect or was already used.'));
    }
    await tx.putOwner({ ...owner, totpSealed: pending.totpSealed, totpLastStep: step });
    await tx.deletePending(pending.id);
    const revoked = await revokeOtherSessions(tx, current.value.id);
    await tx.putSession({ ...current.value, stepUpUntil: 0 });
    await audit(tx, nowMs, meta, 'mfa.enrolled', `other_sessions_revoked=${revoked}`);
    return ok({ revokedOtherSessions: revoked });
  });
}

/** Turns the second factor off. Sign-in then needs only the password, so the web app must make this choice visible. */
export async function disableMfa(
  ctx: AppContext,
  meta: RequestMeta,
  rawSession: string | undefined,
): Promise<Result<ChangeOutcome>> {
  return ctx.store.transact(async (tx): Promise<Result<ChangeOutcome>> => {
    const nowMs = ctx.clock.now();
    const current = await currentSession(tx, ctx, nowMs, rawSession, { freshStepUp: true });
    if (!current.ok) return fail(current.error);
    const owner = await tx.getOwner();
    if (!owner) return fail(notInitialized());

    await tx.putOwner({ ...owner, totpSealed: null });
    const revoked = await revokeOtherSessions(tx, current.value.id);
    await tx.putSession({ ...current.value, stepUpUntil: 0 });
    await audit(tx, nowMs, meta, 'mfa.disabled', `other_sessions_revoked=${revoked}`);
    return ok({ revokedOtherSessions: revoked });
  });
}

/** The password-wrapped vault key, for a signed-in browser to unlock the vault. It is useless without the password. */
export async function wrappedVaultKey(
  ctx: AppContext,
  rawSession: string | undefined,
): Promise<Result<{ readonly wrappedVaultKey: Envelope }>> {
  return ctx.store.transact(async (tx): Promise<Result<{ readonly wrappedVaultKey: Envelope }>> => {
    const session = await currentSession(tx, ctx, ctx.clock.now(), rawSession, { freshStepUp: false });
    if (!session.ok) return fail(session.error);
    const owner = await tx.getOwner();
    return owner ? ok({ wrappedVaultKey: owner.wrappedVaultKey }) : fail(notInitialized());
  });
}
