import { beginSetup, completeSetup, kdfParams, rotateSetupCode } from '../src/domain/auth';
import { fromBase32, hotp, totpStep } from '../src/totp';
import { META, PASSWORD, SEC, clientAccount, codeNow, errorOf, harness, setUpOwner, valueOf, verifierFor } from './helpers';

describe('first-run setup', () => {
  it('issues a setup code only while no owner exists', async () => {
    const h = harness();
    expect(errorOf(await kdfParams(h.ctx)).status).toBe(409);
    expect(await rotateSetupCode(h.ctx)).toMatch(/^[A-Z2-7]{4}(-[A-Z2-7]{4}){3}$/);
    await setUpOwner(h);
    expect(await rotateSetupCode(h.ctx)).toBeNull();
  });

  it('stops accepting setup codes after five wrong tries, even the right one', async () => {
    const h = harness();
    const { account } = await clientAccount();
    const code = (await rotateSetupCode(h.ctx))!;
    for (let i = 0; i < 5; i++) {
      expect(errorOf(await beginSetup(h.ctx, META, { setupCode: 'WRONG0000WRONG00', account })).code).toBe(
        'invalid_setup_code',
      );
    }
    expect(errorOf(await beginSetup(h.ctx, META, { setupCode: code, account })).status).toBe(429);
  });

  it('accepts the setup code in lower case with spaces instead of hyphens', async () => {
    const h = harness();
    const { account } = await clientAccount();
    const code = (await rotateSetupCode(h.ctx))!;
    const sloppy = code.toLowerCase().replace(/-/g, ' ');
    expect((await beginSetup(h.ctx, META, { setupCode: sloppy, account })).ok).toBe(true);
  });

  it('lets an unused setup code expire', async () => {
    const h = harness();
    const { account } = await clientAccount();
    const code = (await rotateSetupCode(h.ctx))!;
    h.clock.advance(h.cfg.setupCodeSec * SEC);
    expect(errorOf(await beginSetup(h.ctx, META, { setupCode: code, account })).code).toBe('setup_code_expired');
  });

  it('completes only with a correct authenticator code, and cannot be repeated', async () => {
    const h = harness();
    const { account } = await clientAccount();
    const code = (await rotateSetupCode(h.ctx))!;
    const enrollment = valueOf(await beginSetup(h.ctx, META, { setupCode: code, account }));
    const secret = fromBase32(enrollment.secret);
    expect(enrollment.otpauthUri.startsWith('otpauth://totp/ORIGINAL')).toBe(true);
    const wrong = hotp(secret, totpStep(h.clock.now()) + 5);
    expect(errorOf(await completeSetup(h.ctx, META, { enrollmentId: enrollment.enrollmentId, code: wrong })).code).toBe(
      'invalid_code',
    );
    const done = valueOf(
      await completeSetup(h.ctx, META, { enrollmentId: enrollment.enrollmentId, code: codeNow(h, secret) }),
    );
    expect(done.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(errorOf(await beginSetup(h.ctx, META, { setupCode: code, account })).code).toBe('already_initialized');
  });

  it('expires an enrollment that is not confirmed in time', async () => {
    const h = harness();
    const { account } = await clientAccount();
    const code = (await rotateSetupCode(h.ctx))!;
    const enrollment = valueOf(await beginSetup(h.ctx, META, { setupCode: code, account }));
    h.clock.advance(h.cfg.enrollmentSec * SEC);
    const late = await completeSetup(h.ctx, META, { enrollmentId: enrollment.enrollmentId, code: '123456' });
    expect(errorOf(late).code).toBe('enrollment_expired');
  });

  it('keeps no reusable secret in the database snapshot', async () => {
    const h = harness();
    const { account, recoveryKey } = await clientAccount();
    const code = (await rotateSetupCode(h.ctx))!;
    const enrollment = valueOf(await beginSetup(h.ctx, META, { setupCode: code, account }));
    const signed = valueOf(
      await completeSetup(h.ctx, META, {
        enrollmentId: enrollment.enrollmentId,
        code: codeNow(h, fromBase32(enrollment.secret)),
      }),
    );
    const snapshot = JSON.stringify(
      await h.store.transact(async (tx) => ({
        owner: await tx.getOwner(),
        sessions: await tx.listSessions(),
        setup: await tx.getSetup(),
        audit: await tx.listAudit(100),
      })),
    );
    for (const secret of [PASSWORD, account.authVerifier, account.recoveryVerifier, recoveryKey, code, enrollment.secret, signed.token]) {
      expect(snapshot).not.toContain(secret);
    }
    expect(snapshot).toContain('"authHash"');
  });

  it('derives the same verifier on the client as setup stored, and serves the KDF parameters', async () => {
    const h = harness();
    const owner = await setUpOwner(h);
    expect(await verifierFor(PASSWORD, owner.account.kdf)).toBe(owner.account.authVerifier);
    expect(valueOf(await kdfParams(h.ctx))).toEqual(owner.account.kdf);
  });
});
