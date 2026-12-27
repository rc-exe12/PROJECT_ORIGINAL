import { randomBytes } from 'node:crypto';
import {
  b64uEncode,
  createKeyBundle,
  deriveAuthVerifier,
  deriveMasterKey,
  newKdfParams,
  newVaultKey,
  type AccountPayload,
  type KdfParams,
} from '@original/vault-crypto';
import { makeConfig } from '../src/config';
import {
  beginSetup,
  completeSetup,
  login,
  rotateSetupCode,
  verifyMfa,
  type LoginOutcome,
  type SignedIn,
} from '../src/domain/auth';
import type { ApiError } from '../src/errors';
import type { Result } from '../src/result';
import { deriveServerKeys } from '../src/server-crypto';
import { MemoryStore } from '../src/store/memory-store';
import type { AppContext, Clock } from '../src/tokens';
import { fromBase32, hotp, totpStep } from '../src/totp';

export const SEC = 1000;
export const PASSWORD = 'correct horse battery staple 2026';
export const WRONG = 'not the password 2026';
export const META = { ip: '127.0.0.1', userAgent: 'test-agent' };
const FAST = { m: 19456, t: 2, p: 1 };

/** A clock the tests move by hand, so lockouts and TOTP steps are deterministic. */
export class FakeClock implements Clock {
  constructor(private t: number) {}
  now(): number {
    return this.t;
  }
  advance(ms: number): void {
    this.t += ms;
  }
}

export function harness() {
  const clock = new FakeClock(1_800_000_000_000);
  const cfg = makeConfig({ printSetupCode: false });
  const store = new MemoryStore();
  const ctx: AppContext = { cfg, clock, keys: deriveServerKeys(randomBytes(32)), store };
  return { ctx, cfg, clock, store };
}
export type Harness = ReturnType<typeof harness>;

export function valueOf<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`expected success, got ${r.error.status} ${r.error.code}`);
  return r.value;
}

export function errorOf<T>(r: Result<T>): ApiError {
  if (r.ok) throw new Error('expected a failure, got success');
  return r.error;
}

export function ticketOf(outcome: LoginOutcome): string {
  if (outcome.status !== 'mfa_required') throw new Error('expected an MFA challenge');
  return outcome.ticket;
}

/** The authenticator code for the current time step. */
export const codeNow = (h: Harness, secret: Buffer): string => hotp(secret, totpStep(h.clock.now()));

/** What the browser would send: the verifier derived from the password, exactly as the client computes it. */
export async function verifierFor(password: string, kdf: KdfParams): Promise<string> {
  return b64uEncode(await deriveAuthVerifier(await deriveMasterKey(password, kdf)));
}

export async function clientAccount(): Promise<{ account: AccountPayload; recoveryKey: string; vaultKey: Uint8Array }> {
  const vaultKey = newVaultKey();
  const { payload, recoveryKey } = await createKeyBundle(PASSWORD, vaultKey, newKdfParams(FAST));
  return { account: payload, recoveryKey, vaultKey };
}

export interface Owner {
  readonly account: AccountPayload;
  readonly recoveryKey: string;
  readonly secret: Buffer;
  readonly token: string;
}

/** Runs the whole first-run flow with real client crypto and returns the owner's material. */
export async function setUpOwner(h: Harness): Promise<Owner> {
  const { account, recoveryKey } = await clientAccount();
  const code = await rotateSetupCode(h.ctx);
  if (!code) throw new Error('no setup code issued');
  const enrollment = valueOf(await beginSetup(h.ctx, META, { setupCode: code, account }));
  const secret = fromBase32(enrollment.secret);
  const done = valueOf(
    await completeSetup(h.ctx, META, { enrollmentId: enrollment.enrollmentId, code: codeNow(h, secret) }),
  );
  return { account, recoveryKey, secret, token: done.token };
}

/** Full sign-in with the correct password and a fresh TOTP step. Advances the clock one step first. */
export async function signIn(h: Harness, owner: Owner): Promise<SignedIn> {
  h.clock.advance(30 * SEC);
  const outcome = valueOf(await login(h.ctx, META, owner.account.authVerifier));
  return valueOf(await verifyMfa(h.ctx, META, { ticket: ticketOf(outcome), code: codeNow(h, owner.secret) }));
}
