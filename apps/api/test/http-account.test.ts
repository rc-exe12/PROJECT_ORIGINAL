import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { changePassword, deriveMasterKey, newKdfParams, unwrapVaultKey } from '@original/vault-crypto';
import { fromBase32 } from '../src/totp';
import { PASSWORD, verifierFor } from './helpers';
import { codeAt, get, post, setUpOverHttp, signInOverHttp, startHttp, type HttpHarness, type Owner } from './http-helpers';

const NEW_PASSWORD = 'the second passphrase 2026';
const THIRD_PASSWORD = 'the third passphrase 2026';
const FAST = { m: 19456, t: 2, p: 1 };

let h: HttpHarness;

beforeEach(async () => {
  h = await startHttp();
});

afterEach(async () => {
  await h.app.close();
});

/** Password and a current authenticator code, sent as a step-up. */
async function stepUp(owner: Owner, cookie: string): Promise<void> {
  h.clock.advance(30_000);
  const r = await post(
    h,
    '/api/auth/step-up',
    { authVerifier: owner.account.authVerifier, code: codeAt(h.clock, owner.secret) },
    { cookie },
  );
  if (r.status !== 200) throw new Error(`step-up returned ${r.status}`);
}

/** Password alone, which is all a step-up needs while MFA is off. */
async function stepUpPasswordOnly(owner: Owner, cookie: string): Promise<void> {
  const r = await post(h, '/api/auth/step-up', { authVerifier: owner.account.authVerifier }, { cookie });
  if (r.status !== 200) throw new Error(`step-up returned ${r.status}`);
}

/** The client side of a password change: the same vault key, wrapped under a new password. */
function changeToNewPassword(owner: Owner) {
  return changePassword(
    { password: PASSWORD, kdf: owner.account.kdf, wrappedVaultKey: owner.account.wrappedVaultKey },
    NEW_PASSWORD,
    newKdfParams(FAST),
  );
}

describe('password change', () => {
  it('changes the password, keeps the vault key, and replaces the recovery key', async () => {
    const owner = await setUpOverHttp(h);
    const cookie = await signInOverHttp(h, owner);
    await stepUp(owner, cookie);
    const before = await unwrapVaultKey(await deriveMasterKey(PASSWORD, owner.account.kdf), owner.account.wrappedVaultKey);

    const change = await changeToNewPassword(owner);
    const res = await post(h, '/api/account/password', change.payload, { cookie });
    expect(res.status).toBe(200);
    expect(res.body.revokedOtherSessions).toBe(1);

    const after = await unwrapVaultKey(await deriveMasterKey(NEW_PASSWORD, change.payload.kdf), change.payload.wrappedVaultKey);
    expect(Buffer.from(after).equals(Buffer.from(before))).toBe(true);
    expect(change.recoveryKey).not.toBe(owner.recoveryKey);
  });

  it('refuses a password change without a fresh step-up', async () => {
    const owner = await setUpOverHttp(h);
    const cookie = await signInOverHttp(h, owner);
    const change = await changeToNewPassword(owner);
    const res = await post(h, '/api/account/password', change.payload, { cookie });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('step_up_required');
  });

  it('makes the old password fail and the new one start sign-in', async () => {
    const owner = await setUpOverHttp(h);
    const cookie = await signInOverHttp(h, owner);
    await stepUp(owner, cookie);
    const change = await changeToNewPassword(owner);
    expect((await post(h, '/api/account/password', change.payload, { cookie })).status).toBe(200);

    h.clock.advance(30_000);
    const old = await post(h, '/api/auth/login', { authVerifier: owner.account.authVerifier });
    expect(old.status).toBe(401);
    expect(old.body.error.code).toBe('invalid_credentials');

    const fresh = await post(h, '/api/auth/login', { authVerifier: await verifierFor(NEW_PASSWORD, change.payload.kdf) });
    expect(fresh.status).toBe(200);
    expect(fresh.body.status).toBe('mfa_required');
  });

  it('ends other sessions, keeps this one, and asks for step-up again before the next change', async () => {
    const owner = await setUpOverHttp(h);
    const cookieA = await signInOverHttp(h, owner);
    const cookieB = await signInOverHttp(h, owner);
    await stepUp(owner, cookieA);

    const change = await changeToNewPassword(owner);
    const res = await post(h, '/api/account/password', change.payload, { cookie: cookieA });
    expect(res.status).toBe(200);
    expect(res.body.revokedOtherSessions).toBe(2);
    expect((await get(h, '/api/session', { cookie: cookieA })).status).toBe(200);
    expect((await get(h, '/api/session', { cookie: cookieB })).status).toBe(401);
    expect((await get(h, '/api/session', { cookie: owner.cookie })).status).toBe(401);

    const next = await changePassword(
      { password: NEW_PASSWORD, kdf: change.payload.kdf, wrappedVaultKey: change.payload.wrappedVaultKey },
      THIRD_PASSWORD,
      newKdfParams(FAST),
    );
    const again = await post(h, '/api/account/password', next.payload, { cookie: cookieA });
    expect(again.status).toBe(403);
    expect(again.body.error.code).toBe('step_up_required');
  });

  it('rejects a malformed password change', async () => {
    const owner = await setUpOverHttp(h);
    const cookie = await signInOverHttp(h, owner);
    await stepUp(owner, cookie);
    const res = await post(h, '/api/account/password', { authVerifier: 'short' }, { cookie });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid_request');
  });
});

describe('second factor', () => {
  it('turns MFA off after a fresh step-up, so sign-in then needs only the password', async () => {
    const owner = await setUpOverHttp(h);
    const cookie = await signInOverHttp(h, owner);
    await stepUp(owner, cookie);
    const off = await post(h, '/api/account/mfa/disable', undefined, { cookie });
    expect(off.status).toBe(200);
    expect(off.body.revokedOtherSessions).toBe(1);

    const login = await post(h, '/api/auth/login', { authVerifier: owner.account.authVerifier });
    expect(login.status).toBe(200);
    expect(login.body.status).toBe('signed_in');
  });

  it('refuses to turn MFA off without a fresh step-up', async () => {
    const owner = await setUpOverHttp(h);
    const cookie = await signInOverHttp(h, owner);
    const res = await post(h, '/api/account/mfa/disable', undefined, { cookie });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('step_up_required');
  });

  it('enrols a new authenticator, after which the old one no longer works', async () => {
    const owner = await setUpOverHttp(h);
    const cookie = await signInOverHttp(h, owner);
    await stepUp(owner, cookie);
    expect((await post(h, '/api/account/mfa/disable', undefined, { cookie })).status).toBe(200);
    await stepUpPasswordOnly(owner, cookie);

    const begun = await post(h, '/api/account/mfa/enroll/begin', undefined, { cookie });
    expect(begun.status).toBe(200);
    const newSecret = fromBase32(begun.body.secret);
    h.clock.advance(30_000);
    const done = await post(
      h,
      '/api/account/mfa/enroll/complete',
      { enrollmentId: begun.body.enrollmentId, code: codeAt(h.clock, newSecret) },
      { cookie },
    );
    expect(done.status).toBe(200);

    h.clock.advance(30_000);
    const login = await post(h, '/api/auth/login', { authVerifier: owner.account.authVerifier });
    expect(login.body.status).toBe('mfa_required');
    const withOld = await post(h, '/api/auth/mfa', { ticket: login.body.ticket, code: codeAt(h.clock, owner.secret) });
    expect(withOld.status).toBe(401);
    expect(withOld.body.error.code).toBe('invalid_code');
    const withNew = await post(h, '/api/auth/mfa', { ticket: login.body.ticket, code: codeAt(h.clock, newSecret) });
    expect(withNew.status).toBe(200);
  });

  it('will not complete an enrolment that another session started', async () => {
    const owner = await setUpOverHttp(h);
    const cookieA = await signInOverHttp(h, owner);
    await stepUp(owner, cookieA);
    const cookieB = await signInOverHttp(h, owner);
    await stepUp(owner, cookieB);

    const begun = await post(h, '/api/account/mfa/enroll/begin', undefined, { cookie: cookieA });
    expect(begun.status).toBe(200);
    h.clock.advance(30_000);
    const attempt = await post(
      h,
      '/api/account/mfa/enroll/complete',
      { enrollmentId: begun.body.enrollmentId, code: codeAt(h.clock, fromBase32(begun.body.secret)) },
      { cookie: cookieB },
    );
    expect(attempt.status).toBe(410);
    expect(attempt.body.error.code).toBe('enrollment_expired');
  });
});
