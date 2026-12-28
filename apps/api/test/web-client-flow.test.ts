import { createServer, type AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decryptItem, encryptItem, wipe, type ItemData } from '@original/vault-crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createHttpApp } from '../src/bootstrap';
import { makeConfig } from '../src/config';
import { rotateSetupCode } from '../src/domain/auth';
import { deriveServerKeys } from '../src/server-crypto';
import { MemoryStore } from '../src/store/memory-store';
import { fromBase32, hotp, totpStep } from '../src/totp';
import type { AppContext } from '../src/tokens';
import { FakeClock } from './helpers';
import { ApiClient, ApiFailure, type FetchLike, type MfaRequired } from '../../web/lib/api';
import { adoptVaultKey, createAccount, newItemId, passwordStep, unlockVault } from '../../web/lib/vault';

/**
 * The web app's own client code, run against the real API over HTTP. The browser sends the Origin header and the
 * session cookie by itself; this test does the same with a small cookie jar, so the flow is the one the page runs.
 */

const PASSWORD = 'correct horse battery staple 2026';
const WRONG_PASSWORD = 'not the password 2026';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

function browserFetch(origin: string): FetchLike {
  let session: string | null = null;
  return async (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set('Origin', origin);
    if (session) headers.set('Cookie', `original_session=${session}`);
    const res = await fetch(input, { ...init, headers });
    for (const line of res.headers.getSetCookie()) {
      const match = /^original_session=([^;]*)/.exec(line);
      if (match) session = match[1] ? match[1] : null;
    }
    return res;
  };
}

describe('the web app client, against the real API', () => {
  let app: NestExpressApplication;
  let clock: FakeClock;
  let ctx: AppContext;
  let client: ApiClient;

  beforeAll(async () => {
    const port = await freePort();
    const origin = `http://localhost:${port}`;
    clock = new FakeClock(1_800_000_000_000);
    const cfg = makeConfig({ port, appOrigin: origin, printSetupCode: false });
    ctx = { cfg, clock, keys: deriveServerKeys(randomBytes(32)), store: new MemoryStore() };
    app = await createHttpApp(ctx);
    await app.listen(port, '127.0.0.1');
    client = new ApiClient(`http://127.0.0.1:${port}`, browserFetch(origin));
  });

  afterAll(async () => {
    await app.close();
  });

  it('creates the owner account, signs in with the password and the code, and keeps items safe', async () => {
    expect(await client.status()).toEqual({ initialized: false });

    // Setup: the account is created in the browser, and the setup code and the authenticator complete it.
    const code = await rotateSetupCode(ctx);
    expect(code).not.toBeNull();
    const account = await createAccount(PASSWORD);
    const enrollment = await client.setupBegin(code!, account.payload);
    const secret = fromBase32(enrollment.secret);
    const setup = await client.setupComplete(enrollment.enrollmentId, hotp(secret, totpStep(clock.now())));
    expect(setup.status).toBe('signed_in');
    const vaultKey = await adoptVaultKey(account.vaultKey);
    expect(await client.status()).toEqual({ initialized: true });

    // A later sign-in: the password proof, then a code from a new authenticator step, then the wrapped key.
    await client.logout();
    clock.advance(30_000);
    const kdf = await client.kdf();
    const step = await passwordStep(PASSWORD, kdf);
    const login = await client.login(step.authVerifier);
    expect(login.status).toBe('mfa_required');
    const ticket = (login as MfaRequired).ticket;
    const signedIn = await client.mfa(ticket, hotp(secret, totpStep(clock.now())));
    expect(signedIn.status).toBe('signed_in');
    const { wrappedVaultKey } = await client.wrappedKey();
    const unlocked = await unlockVault(step.masterKey, wrappedVaultKey);
    wipe(step.masterKey);

    // Items: create, read back, edit, detect a stale edit, trash, and restore.
    const id = newItemId();
    const first: ItemData = { title: 'Bank', category: 'login', username: 'alex', password: 'p4ss-word-9', url: 'https://bank.example', notes: 'Branch 12' };
    const created = await client.createItem(id, await encryptItem(vaultKey, id, first));
    expect(created).toMatchObject({ id, revision: 1, deletedAt: null });

    const listed = await client.listItems('active');
    expect(listed.items.map((item) => item.id)).toEqual([id]);
    expect(await decryptItem(unlocked, id, listed.items[0]!.envelope)).toEqual(first);

    const edited: ItemData = { ...first, password: 'new-p4ss-word-10' };
    const updated = await client.updateItem(id, 1, await encryptItem(unlocked, id, edited));
    expect(updated.revision).toBe(2);
    expect(await decryptItem(unlocked, id, updated.envelope)).toEqual(edited);

    const stale = client.updateItem(id, 1, await encryptItem(unlocked, id, first));
    await expect(stale).rejects.toMatchObject({ status: 409, currentRevision: 2 });

    const trashed = await client.trashItem(id, 2);
    expect(trashed.deletedAt).not.toBeNull();
    expect((await client.listItems('active')).items).toEqual([]);
    expect((await client.listItems('trash')).items.map((item) => item.id)).toEqual([id]);

    const restored = await client.restoreItem(id, 3);
    expect(restored).toMatchObject({ revision: 4, deletedAt: null });
    expect((await client.listItems('active')).items.map((item) => item.id)).toEqual([id]);

    // Sign-out ends the session: nothing can be read afterwards.
    await client.logout();
    await expect(client.wrappedKey()).rejects.toBeInstanceOf(ApiFailure);
  }, 60_000);

  it('refuses the wrong password before any code is asked for', async () => {
    const kdf = await client.kdf();
    const wrong = await passwordStep(WRONG_PASSWORD, kdf);
    const refused = client.login(wrong.authVerifier);
    await expect(refused).rejects.toMatchObject({ status: 401 });
    wipe(wrong.masterKey);
  }, 60_000);
});
