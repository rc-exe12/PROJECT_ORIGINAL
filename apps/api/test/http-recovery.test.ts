import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newKdfParams, recoverAccount } from '@original/vault-crypto';
import { fromBase32 } from '../src/totp';
import { clientAccount, verifierFor, WRONG } from './helpers';
import { codeAt, get, post, setCookieOf, setUpOverHttp, signInOverHttp, startHttp, type HttpHarness, type Owner } from './http-helpers';

const NEW_PASSWORD = 'the recovered passphrase 2026';
const FAST = { m: 19456, t: 2, p: 1 };

let h: HttpHarness;

beforeEach(async () => {
  h = await startHttp();
});

afterEach(async () => {
  await h.app.close();
});

/** The client side of recovery: unwrap the vault key with the recovery key, then build a new account around it. */
function recoverWith(owner: Owner) {
  return recoverAccount(owner.recoveryKey, owner.account.wrappedVaultKeyRecovery, NEW_PASSWORD, newKdfParams(FAST));
}

/** Step one of recovery as the web app sends it. Returns the client result alongside the server reply. */
async function beginRecovery(owner: Owner) {
  const client = await recoverWith(owner);
  const res = await post(h, '/api/recovery/begin', { recoveryProof: client.recoveryProof, account: client.payload });
  return { client, res };
}

describe('recovery', () => {
  it('works while password sign-in is locked out', async () => {
    const owner = await setUpOverHttp(h);
    const wrong = await verifierFor(WRONG, owner.account.kdf);
    for (let i = 0; i < 5; i++) await post(h, '/api/auth/login', { authVerifier: wrong });
    expect((await post(h, '/api/auth/login', { authVerifier: owner.account.authVerifier })).status).toBe(429);

    const { res } = await beginRecovery(owner);
    expect(res.status).toBe(200);
    expect(res.body.enrollmentId).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it('refuses a recovery key that does not belong to this vault, and changes nothing', async () => {
    const owner = await setUpOverHttp(h);
    const stranger = await clientAccount();
    const { account: payload } = await clientAccount();
    const res = await post(h, '/api/recovery/begin', { recoveryProof: stranger.account.recoveryVerifier, account: payload });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('invalid_recovery_key');

    const still = await post(h, '/api/auth/login', { authVerifier: owner.account.authVerifier });
    expect(still.body.status).toBe('mfa_required');
  });

  it('replaces the password, recovery key and authenticator, and ends every session', async () => {
    const owner = await setUpOverHttp(h);
    const otherSession = await signInOverHttp(h, owner);

    const { client, res: begun } = await beginRecovery(owner);
    expect(begun.status).toBe(200);
    const newSecret = fromBase32(begun.body.secret);
    const done = await post(h, '/api/recovery/complete', {
      enrollmentId: begun.body.enrollmentId,
      code: codeAt(h.clock, newSecret),
    });
    expect(done.status).toBe(200);
    expect(done.body.status).toBe('signed_in');
    expect(setCookieOf(done)).toContain('original_session=');

    expect((await get(h, '/api/session', { cookie: otherSession })).status).toBe(401);
    expect((await get(h, '/api/session', { cookie: owner.cookie })).status).toBe(401);

    h.clock.advance(30_000);
    const oldPassword = await post(h, '/api/auth/login', { authVerifier: owner.account.authVerifier });
    expect(oldPassword.status).toBe(401);
    const newPassword = await post(h, '/api/auth/login', {
      authVerifier: await verifierFor(NEW_PASSWORD, client.payload.kdf),
    });
    expect(newPassword.body.status).toBe('mfa_required');

    const oldCode = await post(h, '/api/auth/mfa', { ticket: newPassword.body.ticket, code: codeAt(h.clock, owner.secret) });
    expect(oldCode.status).toBe(401);
    const newCode = await post(h, '/api/auth/mfa', { ticket: newPassword.body.ticket, code: codeAt(h.clock, newSecret) });
    expect(newCode.status).toBe(200);

    const oldKey = await post(h, '/api/recovery/begin', {
      recoveryProof: owner.account.recoveryVerifier,
      account: client.payload,
    });
    expect(oldKey.status).toBe(401);
    expect(oldKey.body.error.code).toBe('invalid_recovery_key');
  });

  it('will not complete recovery with the old authenticator', async () => {
    const owner = await setUpOverHttp(h);
    const { res: begun } = await beginRecovery(owner);
    const attempt = await post(h, '/api/recovery/complete', {
      enrollmentId: begun.body.enrollmentId,
      code: codeAt(h.clock, owner.secret),
    });
    expect(attempt.status).toBe(401);
    expect(attempt.body.error.code).toBe('invalid_code');
  });

  it('refuses to complete recovery after the enrolment window closes', async () => {
    const owner = await setUpOverHttp(h);
    const { res: begun } = await beginRecovery(owner);
    h.clock.advance(h.ctx.cfg.enrollmentSec * 1000);
    const late = await post(h, '/api/recovery/complete', {
      enrollmentId: begun.body.enrollmentId,
      code: codeAt(h.clock, fromBase32(begun.body.secret)),
    });
    expect(late.status).toBe(410);
    expect(late.body.error.code).toBe('enrollment_expired');
  });
});
