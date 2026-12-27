import { randomBytes } from 'node:crypto';
import {
  accountPayloadSchema,
  envelopeSchema,
  kdfSchema,
  type AccountPayload,
  type KdfParams,
} from '@original/vault-crypto';
import { z } from 'zod';
import { ApiError } from '../errors';
import { fail, ok, type Result } from '../result';
import { keyedHash, openSecret, safeEqual, sealSecret, sha256, token as randomToken } from '../server-crypto';
import type { OwnerRecord, SessionRecord, TicketRecord, VaultTx } from '../store/types';
import type { AppContext } from '../tokens';
import { matchTotp, newTotpSecret, otpauthUri, toBase32 } from '../totp';
import { afterFailure, isLocked, retryAfterSec, type LockoutState } from './lockout';
import { OPAQUE_TOKEN, grantStepUp, openSession, resolveSession, sessionIdOf, type RequestMeta } from './sessions';

const MAX_SETUP_ATTEMPTS = 5;
const MAX_ENROLLMENT_ATTEMPTS = 5;
const MAX_TICKET_ATTEMPTS = 5;
const ENROLLMENT_ID_BYTES = 16;
const TICKET_BYTES = 32;

/** Held while MFA is being confirmed. Contains verifier hashes and wrapped keys only, never raw verifiers. */
const draftSchema = z
  .object({
    kdf: kdfSchema,
    authHash: z.string().min(40),
    recoveryHash: z.string().min(40),
    wrappedVaultKey: envelopeSchema,
    wrappedVaultKeyRecovery: envelopeSchema,
  })
  .strict();

export interface BeginSetupInput {
  readonly setupCode: string;
  readonly account: AccountPayload;
}

export interface CompleteSetupInput {
  readonly enrollmentId: string;
  readonly code: string;
}

export interface SetupEnrollment {
  readonly enrollmentId: string;
  /** Base32 TOTP seed. Returned once, so the owner can add it to an authenticator app. */
  readonly secret: string;
  readonly otpauthUri: string;
  readonly expiresAt: number;
}

export interface SignedIn {
  readonly token: string;
  readonly session: SessionRecord;
}

export type LoginOutcome =
  | { readonly status: 'signed_in'; readonly token: string; readonly session: SessionRecord }
  | { readonly status: 'mfa_required'; readonly ticket: string; readonly expiresAt: number };

/** Accepts the setup code in any case, with or without hyphens or spaces. */
export const normalizeSetupCode = (input: string): string => input.toUpperCase().replace(/[\s-]/g, '');
export const formatSetupCode = (raw: string): string => (raw.match(/.{1,4}/g) ?? []).join('-');
const normalizeOtp = (input: string): string => input.replace(/\s/g, '');

const notInitialized = (): ApiError => new ApiError(409, 'not_initialized', 'The vault has not been set up yet.');
const notSignedIn = (): ApiError => new ApiError(401, 'not_signed_in', 'Sign in first.');
const invalidCredentials = (): ApiError => new ApiError(401, 'invalid_credentials', 'Incorrect master password.');
const invalidCode = (): ApiError =>
  new ApiError(401, 'invalid_code', 'The authenticator code is incorrect or was already used.');

function lockoutOf(owner: OwnerRecord): LockoutState {
  return { failedAttempts: owner.failedAttempts, lockedUntil: owner.lockedUntil };
}

function lockedError(state: LockoutState, nowMs: number): ApiError {
  return new ApiError(429, 'locked', 'Too many failed attempts. Wait before trying again.', {
    'Retry-After': String(retryAfterSec(state, nowMs)),
  });
}

async function audit(tx: VaultTx, nowMs: number, meta: RequestMeta, type: string, detail: string | null = null): Promise<void> {
  await tx.appendAudit({ at: nowMs, type, ip: meta.ip, userAgent: meta.userAgent.slice(0, 256), detail });
}

/** Records one failed credential check. Returns the lock error if this failure starts a lock, otherwise `invalid`. */
async function countFailure(
  ctx: AppContext,
  tx: VaultTx,
  owner: OwnerRecord,
  nowMs: number,
  meta: RequestMeta,
  type: string,
  invalid: ApiError,
): Promise<Result<never>> {
  const next = afterFailure(lockoutOf(owner), nowMs, ctx.cfg.lockout);
  await tx.putOwner({ ...owner, failedAttempts: next.failedAttempts, lockedUntil: next.lockedUntil });
  await audit(tx, nowMs, meta, type, `failures=${next.failedAttempts}`);
  return fail(isLocked(next, nowMs) ? lockedError(next, nowMs) : invalid);
}

/** Runs at startup. While no owner exists, issues a fresh setup code for printing. Returns null once set up. */
export async function rotateSetupCode(ctx: AppContext): Promise<string | null> {
  return ctx.store.transact(async (tx) => {
    const nowMs = ctx.clock.now();
    if (await tx.getOwner()) {
      await tx.deleteSetup();
      return null;
    }
    const code = formatSetupCode(toBase32(randomBytes(10)));
    await tx.putSetup({
      hash: keyedHash(ctx.keys.setupPepper, normalizeSetupCode(code)),
      expiresAt: nowMs + ctx.cfg.setupCodeSec * 1000,
      attempts: 0,
    });
    return code;
  });
}

/** Argon2id parameters and salt. Public by design: the browser needs them before it can derive anything. */
export async function kdfParams(ctx: AppContext): Promise<Result<KdfParams>> {
  return ctx.store.transact(async (tx): Promise<Result<KdfParams>> => {
    const owner = await tx.getOwner();
    return owner ? ok(owner.kdf) : fail(notInitialized());
  });
}

/** Step 1 of setup: checks the setup code, then holds the account until the authenticator code is confirmed. */
export async function beginSetup(ctx: AppContext, meta: RequestMeta, input: BeginSetupInput): Promise<Result<SetupEnrollment>> {
  const account = accountPayloadSchema.parse(input.account);
  return ctx.store.transact(async (tx): Promise<Result<SetupEnrollment>> => {
    const nowMs = ctx.clock.now();
    if (await tx.getOwner()) return fail(new ApiError(409, 'already_initialized', 'The vault is already set up.'));
    const setup = await tx.getSetup();
    if (!setup || nowMs >= setup.expiresAt) {
      return fail(new ApiError(410, 'setup_code_expired', 'The setup code has expired. Restart the local app to get a new one.'));
    }
    if (setup.attempts >= MAX_SETUP_ATTEMPTS) {
      return fail(new ApiError(429, 'setup_locked', 'Too many wrong setup codes. Restart the local app to get a new one.'));
    }
    if (!safeEqual(keyedHash(ctx.keys.setupPepper, normalizeSetupCode(input.setupCode)), setup.hash)) {
      await tx.putSetup({ ...setup, attempts: setup.attempts + 1 });
      await audit(tx, nowMs, meta, 'setup.bad_code');
      return fail(new ApiError(401, 'invalid_setup_code', 'The setup code is incorrect.'));
    }
    const secret = newTotpSecret();
    const secretBase32 = toBase32(secret);
    const enrollmentId = randomToken(ENROLLMENT_ID_BYTES);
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
      purpose: 'setup',
      sessionId: null,
      totpSealed: sealSecret(ctx.keys.totpKey, secret),
      draft: JSON.stringify(draft),
      attempts: 0,
      expiresAt,
    });
    return ok({ enrollmentId, secret: secretBase32, otpauthUri: otpauthUri(secretBase32, 'owner'), expiresAt });
  });
}

/** Step 2 of setup: the first authenticator code creates the owner record and opens the first session. */
export async function completeSetup(ctx: AppContext, meta: RequestMeta, input: CompleteSetupInput): Promise<Result<SignedIn>> {
  if (!OPAQUE_TOKEN.test(input.enrollmentId)) {
    return fail(new ApiError(410, 'enrollment_expired', 'Setup timed out. Start setup again.'));
  }
  return ctx.store.transact(async (tx): Promise<Result<SignedIn>> => {
    const nowMs = ctx.clock.now();
    if (await tx.getOwner()) return fail(new ApiError(409, 'already_initialized', 'The vault is already set up.'));
    const pending = await tx.getPending(input.enrollmentId);
    if (!pending || pending.purpose !== 'setup' || pending.draft === null || nowMs >= pending.expiresAt) {
      if (pending) await tx.deletePending(pending.id);
      return fail(new ApiError(410, 'enrollment_expired', 'Setup timed out. Start setup again.'));
    }
    if (pending.attempts >= MAX_ENROLLMENT_ATTEMPTS) {
      await tx.deletePending(pending.id);
      return fail(new ApiError(429, 'too_many_attempts', 'Start setup again.'));
    }
    const step = matchTotp(openSecret(ctx.keys.totpKey, pending.totpSealed), normalizeOtp(input.code), nowMs);
    if (step === null) {
      await tx.putPending({ ...pending, attempts: pending.attempts + 1 });
      await audit(tx, nowMs, meta, 'setup.bad_totp');
      return fail(invalidCode());
    }
    const draft = draftSchema.parse(JSON.parse(pending.draft));
    await tx.putOwner({
      createdAt: nowMs,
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
    await tx.deleteSetup();
    const opened = await openSession(tx, ctx.cfg, nowMs, meta);
    await audit(tx, nowMs, meta, 'setup.completed');
    return ok({ token: opened.token, session: opened.session });
  });
}

/** Password step of sign-in. Refused while locked. A right password with MFA on returns a short-lived ticket instead of a session. */
export async function login(ctx: AppContext, meta: RequestMeta, authVerifier: string): Promise<Result<LoginOutcome>> {
  return ctx.store.transact(async (tx): Promise<Result<LoginOutcome>> => {
    const nowMs = ctx.clock.now();
    const owner = await tx.getOwner();
    if (!owner) return fail(notInitialized());
    const lock = lockoutOf(owner);
    if (isLocked(lock, nowMs)) return fail(lockedError(lock, nowMs));
    if (!safeEqual(keyedHash(ctx.keys.authPepper, authVerifier), owner.authHash)) {
      return countFailure(ctx, tx, owner, nowMs, meta, 'login.failed', invalidCredentials());
    }
    if (owner.totpSealed === null) {
      await tx.putOwner({ ...owner, failedAttempts: 0, lockedUntil: 0 });
      const opened = await openSession(tx, ctx.cfg, nowMs, meta);
      await audit(tx, nowMs, meta, 'login.success', 'password');
      return ok<LoginOutcome>({ status: 'signed_in', token: opened.token, session: opened.session });
    }
    // The password is right but sign-in is not finished, so the failure counter stays until the code is accepted.
    const raw = randomToken(TICKET_BYTES);
    const ticket: TicketRecord = { id: sha256(raw), expiresAt: nowMs + ctx.cfg.ticketSec * 1000, attempts: 0 };
    await tx.putTicket(ticket);
    return ok<LoginOutcome>({ status: 'mfa_required', ticket: raw, expiresAt: ticket.expiresAt });
  });
}

/** Second step of sign-in. Each code is accepted once (replay check), and wrong codes count against the owner's lockout. */
export async function verifyMfa(
  ctx: AppContext,
  meta: RequestMeta,
  input: { readonly ticket: string; readonly code: string },
): Promise<Result<SignedIn>> {
  if (!OPAQUE_TOKEN.test(input.ticket)) return fail(new ApiError(401, 'ticket_expired', 'Sign in again.'));
  return ctx.store.transact(async (tx): Promise<Result<SignedIn>> => {
    const nowMs = ctx.clock.now();
    const owner = await tx.getOwner();
    if (!owner) return fail(notInitialized());
    if (owner.totpSealed === null) return fail(new ApiError(400, 'mfa_not_enabled', 'Two-step sign-in is not enabled.'));
    const ticketId = sha256(input.ticket);
    const ticket = await tx.getTicket(ticketId);
    if (!ticket || nowMs >= ticket.expiresAt) {
      await tx.deleteTicket(ticketId);
      return fail(new ApiError(401, 'ticket_expired', 'Sign in again.'));
    }
    if (ticket.attempts >= MAX_TICKET_ATTEMPTS) {
      await tx.deleteTicket(ticketId);
      return fail(new ApiError(429, 'too_many_attempts', 'Sign in again.'));
    }
    const lock = lockoutOf(owner);
    if (isLocked(lock, nowMs)) return fail(lockedError(lock, nowMs));
    const step = matchTotp(openSecret(ctx.keys.totpKey, owner.totpSealed), normalizeOtp(input.code), nowMs);
    if (step === null || step <= owner.totpLastStep) {
      await tx.putTicket({ ...ticket, attempts: ticket.attempts + 1 });
      return countFailure(ctx, tx, owner, nowMs, meta, 'login.mfa_failed', invalidCode());
    }
    await tx.deleteTicket(ticketId);
    await tx.putOwner({ ...owner, totpLastStep: step, failedAttempts: 0, lockedUntil: 0 });
    const opened = await openSession(tx, ctx.cfg, nowMs, meta);
    await audit(tx, nowMs, meta, 'login.success', 'password+totp');
    return ok({ token: opened.token, session: opened.session });
  });
}

/** Re-checks the password (and the current code when MFA is on) before a sensitive action. Opens a short window. */
export async function stepUp(
  ctx: AppContext,
  meta: RequestMeta,
  rawSession: string | undefined,
  input: { readonly authVerifier: string; readonly code?: string },
): Promise<Result<{ readonly stepUpUntil: number }>> {
  const raw = rawSession;
  return ctx.store.transact(async (tx): Promise<Result<{ readonly stepUpUntil: number }>> => {
    const nowMs = ctx.clock.now();
    const session = raw ? await resolveSession(tx, ctx.cfg, nowMs, raw) : null;
    if (!session) return fail(notSignedIn());
    const owner = await tx.getOwner();
    if (!owner) return fail(notInitialized());
    const lock = lockoutOf(owner);
    if (isLocked(lock, nowMs)) return fail(lockedError(lock, nowMs));
    if (!safeEqual(keyedHash(ctx.keys.authPepper, input.authVerifier), owner.authHash)) {
      return countFailure(ctx, tx, owner, nowMs, meta, 'stepup.failed', invalidCredentials());
    }
    let lastStep = owner.totpLastStep;
    if (owner.totpSealed !== null) {
      if (!input.code) return fail(new ApiError(400, 'code_required', 'Enter the current authenticator code.'));
      const step = matchTotp(openSecret(ctx.keys.totpKey, owner.totpSealed), normalizeOtp(input.code), nowMs);
      if (step === null || step <= owner.totpLastStep) {
        return countFailure(ctx, tx, owner, nowMs, meta, 'stepup.failed', invalidCode());
      }
      lastStep = step;
    }
    await tx.putOwner({ ...owner, totpLastStep: lastStep, failedAttempts: 0, lockedUntil: 0 });
    const granted = await grantStepUp(tx, ctx.cfg, nowMs, session);
    await audit(tx, nowMs, meta, 'stepup.granted');
    return ok({ stepUpUntil: granted.stepUpUntil });
  });
}

/** Resolves a raw cookie to a live session, or null. Used by every protected route. */
export async function authenticate(ctx: AppContext, rawSession: string | undefined): Promise<SessionRecord | null> {
  const raw = rawSession;
  if (!raw) return null;
  return ctx.store.transact((tx) => resolveSession(tx, ctx.cfg, ctx.clock.now(), raw));
}

/** Ends the current session. Safe to call with an unknown or missing cookie. */
export async function logout(ctx: AppContext, meta: RequestMeta, rawSession: string | undefined): Promise<void> {
  if (!rawSession) return;
  const id = sessionIdOf(rawSession);
  await ctx.store.transact(async (tx) => {
    if (!(await tx.getSession(id))) return;
    await tx.deleteSession(id);
    await audit(tx, ctx.clock.now(), meta, 'logout');
  });
}

/** Ends every session, including the caller's. */
export async function logoutEverywhere(
  ctx: AppContext,
  meta: RequestMeta,
  rawSession: string | undefined,
): Promise<Result<{ readonly revoked: number }>> {
  const raw = rawSession;
  return ctx.store.transact(async (tx): Promise<Result<{ readonly revoked: number }>> => {
    const nowMs = ctx.clock.now();
    const session = raw ? await resolveSession(tx, ctx.cfg, nowMs, raw) : null;
    if (!session) return fail(notSignedIn());
    const revoked = await tx.deleteAllSessions();
    await audit(tx, nowMs, meta, 'logout.all', `revoked=${revoked}`);
    return ok({ revoked });
  });
}

/** Whether the single owner account exists. Reveals nothing about the account itself. */
export async function vaultInitialized(ctx: AppContext): Promise<boolean> {
  return ctx.store.transact(async (tx) => (await tx.getOwner()) !== null);
}
