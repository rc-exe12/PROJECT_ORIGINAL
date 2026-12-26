import { authenticate, login, logout, logoutEverywhere, stepUp, verifyMfa } from '../src/domain/auth';
import { hasFreshStepUp } from '../src/domain/sessions';
import { hotp, totpStep } from '../src/totp';
import {
  META,
  SEC,
  WRONG,
  codeNow,
  errorOf,
  harness,
  setUpOwner,
  signIn,
  ticketOf,
  valueOf,
  verifierFor,
} from './helpers';

describe('sign-in', () => {
  it('locks for 30 seconds after five wrong passwords, refuses the right one meanwhile, then releases', async () => {
    const h = harness();
    const owner = await setUpOwner(h);
    const wrong = await verifierFor(WRONG, owner.account.kdf);
    for (let i = 0; i < 4; i++) {
      expect(errorOf(await login(h.ctx, META, wrong)).code).toBe('invalid_credentials');
    }
    const fifth = errorOf(await login(h.ctx, META, wrong));
    expect(fifth.status).toBe(429);
    expect(fifth.headers['Retry-After']).toBe('30');
    expect(errorOf(await login(h.ctx, META, owner.account.authVerifier)).code).toBe('locked');
    h.clock.advance(30 * SEC);
    expect(valueOf(await login(h.ctx, META, owner.account.authVerifier)).status).toBe('mfa_required');
  });

  it('doubles the lock on each further failure', async () => {
    const h = harness();
    const owner = await setUpOwner(h);
    const wrong = await verifierFor(WRONG, owner.account.kdf);
    for (let i = 0; i < 5; i++) await login(h.ctx, META, wrong);
    h.clock.advance(30 * SEC);
    expect(errorOf(await login(h.ctx, META, wrong)).headers['Retry-After']).toBe('60');
  });

  it('clears the failure counter only when the whole sign-in succeeds', async () => {
    const h = harness();
    const owner = await setUpOwner(h);
    const wrong = await verifierFor(WRONG, owner.account.kdf);
    await login(h.ctx, META, wrong);
    await login(h.ctx, META, wrong);
    await signIn(h, owner);
    // If the two earlier failures still counted, the fifth wrong guess here would lock the account.
    for (let i = 0; i < 4; i++) {
      expect(errorOf(await login(h.ctx, META, wrong)).code).toBe('invalid_credentials');
    }
  });

  it('refuses the same authenticator code twice', async () => {
    const h = harness();
    const owner = await setUpOwner(h);
    await signIn(h, owner);
    const outcome = valueOf(await login(h.ctx, META, owner.account.authVerifier));
    const replay = await verifyMfa(h.ctx, META, { ticket: ticketOf(outcome), code: codeNow(h, owner.secret) });
    expect(errorOf(replay).code).toBe('invalid_code');
  });

  it('expires the MFA ticket after two minutes', async () => {
    const h = harness();
    const owner = await setUpOwner(h);
    h.clock.advance(30 * SEC);
    const ticket = ticketOf(valueOf(await login(h.ctx, META, owner.account.authVerifier)));
    h.clock.advance(h.cfg.ticketSec * SEC);
    const late = await verifyMfa(h.ctx, META, { ticket, code: codeNow(h, owner.secret) });
    expect(errorOf(late).code).toBe('ticket_expired');
  });

  it('stops a ticket after five wrong codes, and the ticket is then gone', async () => {
    const h = harness();
    const owner = await setUpOwner(h);
    h.clock.advance(30 * SEC);
    const ticket = ticketOf(valueOf(await login(h.ctx, META, owner.account.authVerifier)));
    const wrong = hotp(owner.secret, totpStep(h.clock.now()) + 5);
    for (let i = 0; i < 4; i++) {
      expect(errorOf(await verifyMfa(h.ctx, META, { ticket, code: wrong })).code).toBe('invalid_code');
    }
    expect(errorOf(await verifyMfa(h.ctx, META, { ticket, code: wrong })).status).toBe(429);
    expect(errorOf(await verifyMfa(h.ctx, META, { ticket, code: codeNow(h, owner.secret) })).status).toBe(429);
    expect(errorOf(await verifyMfa(h.ctx, META, { ticket, code: codeNow(h, owner.secret) })).code).toBe('ticket_expired');
  });
});

describe('step-up re-authentication', () => {
  it('needs the password and a current code, then opens a five-minute window', async () => {
    const h = harness();
    const owner = await setUpOwner(h);
    const wrong = await verifierFor(WRONG, owner.account.kdf);
    h.clock.advance(30 * SEC);
    const badPassword = await stepUp(h.ctx, META, owner.token, { authVerifier: wrong, code: codeNow(h, owner.secret) });
    expect(errorOf(badPassword).code).toBe('invalid_credentials');
    const noCode = await stepUp(h.ctx, META, owner.token, { authVerifier: owner.account.authVerifier });
    expect(errorOf(noCode).code).toBe('code_required');
    valueOf(
      await stepUp(h.ctx, META, owner.token, {
        authVerifier: owner.account.authVerifier,
        code: codeNow(h, owner.secret),
      }),
    );
    const fresh = (await authenticate(h.ctx, owner.token))!;
    expect(hasFreshStepUp(fresh, h.clock.now())).toBe(true);
    h.clock.advance(5 * 60 * SEC);
    const stale = (await authenticate(h.ctx, owner.token))!;
    expect(hasFreshStepUp(stale, h.clock.now())).toBe(false);
  });
});

describe('sessions', () => {
  it('logout ends the session', async () => {
    const h = harness();
    const owner = await setUpOwner(h);
    await logout(h.ctx, META, owner.token);
    expect(await authenticate(h.ctx, owner.token)).toBeNull();
  });

  it('logout everywhere revokes every session, including the caller', async () => {
    const h = harness();
    const owner = await setUpOwner(h);
    const second = await signIn(h, owner);
    expect(valueOf(await logoutEverywhere(h.ctx, META, owner.token)).revoked).toBe(2);
    expect(await authenticate(h.ctx, owner.token)).toBeNull();
    expect(await authenticate(h.ctx, second.token)).toBeNull();
  });

  it('expires after fifteen minutes without activity', async () => {
    const h = harness();
    const owner = await setUpOwner(h);
    h.clock.advance(h.cfg.idleTimeoutSec * SEC);
    expect(await authenticate(h.ctx, owner.token)).toBeNull();
  });
});

describe('audit trail', () => {
  it('records outcomes with client metadata and never the secrets', async () => {
    const h = harness();
    const owner = await setUpOwner(h);
    await login(h.ctx, META, await verifierFor(WRONG, owner.account.kdf));
    const events = await h.store.transact((tx) => tx.listAudit(50));
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(['setup.completed', 'login.failed']));
    expect(events.every((e) => e.ip === META.ip)).toBe(true);
    const text = JSON.stringify(events);
    expect(text).not.toContain(owner.account.authVerifier);
    expect(text).not.toContain(WRONG);
  });
});
