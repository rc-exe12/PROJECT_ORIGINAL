import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clientAccount } from './helpers';
import {
  codeAt,
  get,
  post,
  setCookieOf,
  setUpOverHttp,
  signInOverHttp,
  startHttp,
  wrongVerifierFor,
  type HttpHarness,
} from './http-helpers';

let h: HttpHarness;

beforeEach(async () => {
  h = await startHttp();
});

afterEach(async () => {
  await h.app.close();
});

describe('first run over HTTP', () => {
  it('reports an uninitialised vault and refuses the KDF lookup', async () => {
    const status = await get(h, '/api/status');
    expect(status.status).toBe(200);
    expect(status.body).toEqual({ initialized: false });

    const kdf = await get(h, '/api/auth/kdf');
    expect(kdf.status).toBe(409);
    expect(kdf.body.error.code).toBe('not_initialized');
  });

  it('completes setup and sets a hardened session cookie', async () => {
    const owner = await setUpOverHttp(h);
    const cookie = setCookieOf(owner.setupResult);
    expect(cookie).toMatch(/^original_session=[A-Za-z0-9_-]{43};/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/');
  });

  it('keeps the session token out of the JSON body', async () => {
    const owner = await setUpOverHttp(h);
    const token = owner.cookie.split('=')[1];
    expect(JSON.stringify(owner.setupResult.body)).not.toContain(token);
  });

  it('serves the KDF parameters once the owner exists, and refuses a second setup', async () => {
    await setUpOverHttp(h);
    expect((await get(h, '/api/status')).body).toEqual({ initialized: true });

    const kdf = await get(h, '/api/auth/kdf');
    expect(kdf.status).toBe(200);
    expect(kdf.body).toMatchObject({ alg: 'argon2id', v: 1 });

    const { account } = await clientAccount();
    const again = await post(h, '/api/setup/begin', { setupCode: 'AAAA-AAAA-AAAA-AAAA', account });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('already_initialized');
  });
});

describe('sessions over HTTP', () => {
  it('reads the session only when the cookie is sent', async () => {
    const owner = await setUpOverHttp(h);
    expect((await get(h, '/api/session')).status).toBe(401);

    const session = await get(h, '/api/session', { cookie: owner.cookie });
    expect(session.status).toBe(200);
    expect(session.body.signedIn).toBe(true);
    expect(typeof session.body.idleExpiresAt).toBe('number');
  });

  it('logs out and makes the old cookie useless', async () => {
    const owner = await setUpOverHttp(h);
    const out = await post(h, '/api/auth/logout', undefined, { cookie: owner.cookie });
    expect(out.status).toBe(200);
    expect(setCookieOf(out)).toMatch(/^original_session=;/);
    expect((await get(h, '/api/session', { cookie: owner.cookie })).status).toBe(401);
  });

  it('revokes every session on logout-everywhere', async () => {
    const owner = await setUpOverHttp(h);
    const second = await signInOverHttp(h, owner);
    const all = await post(h, '/api/auth/logout-all', undefined, { cookie: owner.cookie });
    expect(all.status).toBe(200);
    expect(all.body.revoked).toBe(2);
    expect((await get(h, '/api/session', { cookie: second })).status).toBe(401);
  });
});

describe('sign-in over HTTP', () => {
  it('signs in with the password, then the authenticator code', async () => {
    const owner = await setUpOverHttp(h);
    h.clock.advance(30_000);

    const first = await post(h, '/api/auth/login', { authVerifier: owner.account.authVerifier });
    expect(first.status).toBe(200);
    expect(first.body.status).toBe('mfa_required');
    expect(first.body.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first.headers['set-cookie']).toBeUndefined();

    const second = await post(h, '/api/auth/mfa', { ticket: first.body.ticket, code: codeAt(h.clock, owner.secret) });
    expect(second.status).toBe(200);
    expect(second.body.status).toBe('signed_in');
    expect(setCookieOf(second)).toContain('original_session=');
  });

  it('refuses to accept the same authenticator code twice', async () => {
    const owner = await setUpOverHttp(h);
    h.clock.advance(30_000);
    const code = codeAt(h.clock, owner.secret);

    const first = await post(h, '/api/auth/login', { authVerifier: owner.account.authVerifier });
    expect((await post(h, '/api/auth/mfa', { ticket: first.body.ticket, code })).status).toBe(200);

    const again = await post(h, '/api/auth/login', { authVerifier: owner.account.authVerifier });
    const replay = await post(h, '/api/auth/mfa', { ticket: again.body.ticket, code });
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('invalid_code');
  });

  it('locks after five wrong passwords and says how long to wait', async () => {
    const owner = await setUpOverHttp(h);
    const wrong = await wrongVerifierFor(owner);
    for (let i = 0; i < 4; i++) {
      expect((await post(h, '/api/auth/login', { authVerifier: wrong })).status).toBe(401);
    }
    const fifth = await post(h, '/api/auth/login', { authVerifier: wrong });
    expect(fifth.status).toBe(429);
    expect(fifth.headers['retry-after']).toBe('30');
    expect(fifth.body.error.code).toBe('locked');

    // Even the right password is refused while the lock runs.
    const correct = await post(h, '/api/auth/login', { authVerifier: owner.account.authVerifier });
    expect(correct.status).toBe(429);
  });

  it('requires the password and a current code for step-up', async () => {
    const owner = await setUpOverHttp(h);
    const cookie = await signInOverHttp(h, owner);

    const noCode = await post(h, '/api/auth/step-up', { authVerifier: owner.account.authVerifier }, { cookie });
    expect(noCode.status).toBe(400);
    expect(noCode.body.error.code).toBe('code_required');

    const wrong = await post(
      h,
      '/api/auth/step-up',
      { authVerifier: await wrongVerifierFor(owner), code: codeAt(h.clock, owner.secret) },
      { cookie },
    );
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe('invalid_credentials');

    h.clock.advance(30_000);
    const ok = await post(
      h,
      '/api/auth/step-up',
      { authVerifier: owner.account.authVerifier, code: codeAt(h.clock, owner.secret) },
      { cookie },
    );
    expect(ok.status).toBe(200);
    expect(typeof ok.body.stepUpUntil).toBe('number');
  });
});
