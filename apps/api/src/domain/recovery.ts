import { envelopeSchema, kdfSchema, type AccountPayload, type Envelope } from '@original/vault-crypto';
import { z } from 'zod';
import { ApiError } from '../errors';
import { fail, ok, type Result } from '../result';
import { keyedHash, openSecret, safeEqual, sealSecret, token as randomToken } from '../server-crypto';
import type { AppContext } from '../tokens';
import { matchTotp, newTotpSecret, otpauthUri, toBase32 } from '../totp';
import type { SignedIn } from './auth';
import { audit, normalizeOtp, notInitialized, type Enrollment } from './common';
import { openSession, type RequestMeta } from './sessions';

const MAX_ATTEMPTS = 5;

/** Account material held while the new authenticator is confirmed. Hashes and wrapped keys only. */
const draftSchema = z
  .object({
    kdf: kdfSchema,
    authHash: z.string().min(40),
    recoveryHash: z.string().min(40),
    wrappedVaultKey: envelopeSchema,
    wrappedVaultKeyRecovery: envelopeSchema,
  })
  .strict();

export interface RecoveryStart {
  readonly recoveryProof: string;
  readonly account: AccountPayload;
}

/**
 * Step one of recovery. The recovery key proves ownership, and the new password and recovery key are held until the
 * new authenticator is confirmed. Recovery is exempt from the password lockout, because it is the way back in.
 * The key has 256 bits, so guessing it is not practical, and the route is rate limited.
 */
export async function beginRecovery(ctx: AppContext, meta: RequestMeta, input: RecoveryStart): Promise<Result<Enrollment>> {
  return ctx.store.transact(async (tx): Promise<Result<Enrollment>> => {
    const nowMs = ctx.clock.now();
    const owner = await tx.getOwner();
    if (!owner) return fail(notInitialized());
    if (!safeEqual(keyedHash(ctx.keys.recoveryPepper, input.recoveryProof), owner.recoveryHash)) {
      await audit(tx, nowMs, meta, 'recovery.bad_key');
      return fail(new ApiError(401, 'invalid_recovery_key', 'That recovery key does not match this vault.'));
    }

    const { account } = input;
    const secret = newTotpSecret();
    const enrollmentId = randomToken(16);
    const expiresAt = nowMs + ctx.cfg.enrollmentSec * 1000;
    const draft = {
      kdf: account.kdf,
      authHash: keyedHash(ctx.keys.authPepper, account.authVerifier),
      recoveryHash: keyedHash(ctx.keys.recoveryPepper, account.recoveryVerifier),
      wrappedVaultKey: account.wrappedVaultKey,
      wrappedVaultKeyRecovery: account.wrappedVaultKeyRecovery,
    };
    await tx.putPending({
      id: enrollmentId,
      purpose: 'recovery',
      sessionId: null,
      totpSealed: sealSecret(ctx.keys.totpKey, secret),
      draft: JSON.stringify(draft),
      attempts: 0,
      expiresAt,
    });
    await audit(tx, nowMs, meta, 'recovery.started');
    const secretBase32 = toBase32(secret);
    return ok({ enrollmentId, secret: secretBase32, otpauthUri: otpauthUri(secretBase32, 'owner'), expiresAt });
  });
}

/**
 * Step two of recovery. The new authenticator's code completes the reset. Every existing session ends, and the
 * owner signs in on the spot. The old password, recovery key and authenticator stop working at the same moment.
 */
export async function completeRecovery(
  ctx: AppContext,
  meta: RequestMeta,
  input: { readonly enrollmentId: string; readonly code: string },
): Promise<Result<SignedIn>> {
  return ctx.store.transact(async (tx): Promise<Result<SignedIn>> => {
    const nowMs = ctx.clock.now();
    const owner = await tx.getOwner();
    if (!owner) return fail(notInitialized());

    const pending = await tx.getPending(input.enrollmentId);
    if (!pending || pending.purpose !== 'recovery' || pending.draft === null || nowMs >= pending.expiresAt) {
      return fail(new ApiError(410, 'enrollment_expired', 'Recovery timed out. Start again with your recovery key.'));
    }
    if (pending.attempts >= MAX_ATTEMPTS) {
      await tx.deletePending(pending.id);
      return fail(new ApiError(429, 'too_many_attempts', 'Start recovery again.'));
    }
    const step = matchTotp(openSecret(ctx.keys.totpKey, pending.totpSealed), normalizeOtp(input.code), nowMs);
    if (step === null) {
      await tx.putPending({ ...pending, attempts: pending.attempts + 1 });
      await audit(tx, nowMs, meta, 'recovery.bad_code');
      return fail(new ApiError(401, 'invalid_code', 'The authenticator code is incorrect or was already used.'));
    }

    const draft = draftSchema.parse(JSON.parse(pending.draft));
    await tx.putOwner({
      ...owner,
      kdf: draft.kdf,
      authHash: draft.authHash,
      recoveryHash: draft.recoveryHash,
      wrappedVaultKey: draft.wrappedVaultKey,
      wrappedVaultKeyRecovery: draft.wrappedVaultKeyRecovery,
      totpSealed: pending.totpSealed,
      totpLastStep: step,
      failedAttempts: 0,
      lockedUntil: 0,
    });
    await tx.deletePending(pending.id);
    const ended = await tx.deleteAllSessions();
    const opened = await openSession(tx, ctx.cfg, nowMs, meta);
    await audit(tx, nowMs, meta, 'recovery.completed', `sessions_ended=${ended}`);
    return ok({ token: opened.token, session: opened.session });
  });
}

/**
 * The wrapped copy of the vault key, for the recovery page. The recovery proof is derived from the recovery key,
 * so only someone who holds that key gets the envelope, and the envelope is useless without the key itself.
 */
export async function recoveryWrappedKey(
  ctx: AppContext,
  meta: RequestMeta,
  recoveryProof: string,
): Promise<Result<{ readonly wrappedVaultKeyRecovery: Envelope }>> {
  return ctx.store.transact(async (tx): Promise<Result<{ readonly wrappedVaultKeyRecovery: Envelope }>> => {
    const nowMs = ctx.clock.now();
    const owner = await tx.getOwner();
    if (!owner) return fail(notInitialized());
    if (!safeEqual(keyedHash(ctx.keys.recoveryPepper, recoveryProof), owner.recoveryHash)) {
      await audit(tx, nowMs, meta, 'recovery.bad_key');
      return fail(new ApiError(401, 'invalid_recovery_key', 'That recovery key does not match this vault.'));
    }
    await audit(tx, nowMs, meta, 'recovery.key_checked');
    return ok({ wrappedVaultKeyRecovery: owner.wrappedVaultKeyRecovery });
  });
}
