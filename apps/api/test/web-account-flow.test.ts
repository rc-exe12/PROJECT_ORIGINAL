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
import {
  changeMasterPassword,
  confirmWithPassword,
  deleteForever,
  finishAuthenticatorChange,
  prepareRecovery,
  startAuthenticatorChange,
} from '../../web/lib/account';
import { adoptVaultKey, createAccount, newItemId, passwordStep, unlockVault } from '../../web/lib/vault';

/**
 * The web app's account features (password, authenticator, recovery, deleting for good, activity), run by the
 * page's own client code against the live API. Every code is used in its own time step, as a real authenticator
 * would produce it, so the server's replay protection is exercised too.
 */

const PASSWORD = 'correct horse battery staple 2026';
const SECOND_PASSWORD = 'a second long master password 2026';
const RESET_PASSWORD = 'a third long master password 2026';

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

describe('the web app account features, against the real API', () => {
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

  it('changes the password, changes the authenticator, recovers, deletes for good, and keeps the activity log', async () => {
    // Setup. The owner then has one item that must stay readable through every change below.
    const code = await rotateSetupCode(ctx);
    const account = await createAccount(PASSWORD);
    const firstRecoveryKey = account.recoveryKey;
    const enrolment = await client.setupBegin(code!, account.payload);
    let secret = fromBase32(enrolment.secret);
    await client.setupComplete(enrolment.enrollmentId, hotp(secret, totpStep(clock.now())));
    const vaultKey = await adoptVaultKey(account.vaultKey);
    const mailId = newItemId();
    const mail: ItemData = { title: 'Mail', category: 'login', username: 'alex@example', password: 'mail-pass-1' };
    await client.createItem(mailId, await encryptItem(vaultKey, mailId, mail));

    // Each code is taken from a new time step, as an authenticator app would show it.
    const nextCode = (s: Buffer): string => {
      clock.advance(30_000);
      return hotp(s, totpStep(clock.now()));
    };
    const onlyItem = async (key: CryptoKey): Promise<ItemData> => {
      const listed = await client.listItems('active');
      return decryptItem(key, listed.items[0]!.id, listed.items[0]!.envelope);
    };

    // 1. Change the master password. The recovery key changes with it.
    const secondRecoveryKey = await changeMasterPassword(client, PASSWORD, nextCode(secret), SECOND_PASSWORD);
    expect(secondRecoveryKey).not.toBe(firstRecoveryKey);

    await client.logout();
    const old = await passwordStep(PASSWORD, await client.kdf());
    await expect(client.login(old.authVerifier)).rejects.toBeInstanceOf(ApiFailure);
    wipe(old.masterKey);

    const second = await passwordStep(SECOND_PASSWORD, await client.kdf());
    const ticket = ((await client.login(second.authVerifier)) as MfaRequired).ticket;
    await client.mfa(ticket, nextCode(secret));
    const unlocked = await unlockVault(second.masterKey, (await client.wrappedKey()).wrappedVaultKey);
    wipe(second.masterKey);
    expect(await onlyItem(unlocked)).toEqual(mail);

    // 2. Change the authenticator. The old one must stop working once the new one is confirmed.
    const started = await startAuthenticatorChange(client, SECOND_PASSWORD, nextCode(secret));
    const newSecret = fromBase32(started.secret);
    await finishAuthenticatorChange(client, started.enrollmentId, hotp(newSecret, totpStep(clock.now())));

    await client.logout();
    const third = await passwordStep(SECOND_PASSWORD, await client.kdf());
    const ticketA = ((await client.login(third.authVerifier)) as MfaRequired).ticket;
    await expect(client.mfa(ticketA, nextCode(secret))).rejects.toBeInstanceOf(ApiFailure);
    const ticketB = ((await client.login(third.authVerifier)) as MfaRequired).ticket;
    await client.mfa(ticketB, nextCode(newSecret));
    wipe(third.masterKey);
    secret = newSecret;

    // 3. Recover with the recovery key from step 1, which the password change replaced. The old key must now fail.
    await client.logout();
    await expect(prepareRecovery(client, firstRecoveryKey, RESET_PASSWORD)).rejects.toBeInstanceOf(ApiFailure);

    const reset = await prepareRecovery(client, secondRecoveryKey, RESET_PASSWORD);
    const resetEnrolment = await client.recoveryBegin(reset.recoveryProof, reset.payload);
    const resetSecret = fromBase32(resetEnrolment.secret);
    const recovered = await client.recoveryComplete(resetEnrolment.enrollmentId, nextCode(resetSecret));
    expect(recovered.status).toBe('signed_in');
    const recoveredKey = await adoptVaultKey(reset.vaultKey);
    expect(await onlyItem(recoveredKey)).toEqual(mail);

    await client.logout();
    const fourth = await passwordStep(SECOND_PASSWORD, await client.kdf());
    await expect(client.login(fourth.authVerifier)).rejects.toBeInstanceOf(ApiFailure);
    wipe(fourth.masterKey);
    const fifth = await passwordStep(RESET_PASSWORD, await client.kdf());
    const ticketC = ((await client.login(fifth.authVerifier)) as MfaRequired).ticket;
    await client.mfa(ticketC, nextCode(resetSecret));
    wipe(fifth.masterKey);
    secret = resetSecret;

    // 4. Deleting for good needs a fresh confirmation, even inside a signed-in session.
    const oldId = newItemId();
    const old1 = await client.createItem(oldId, await encryptItem(recoveredKey, oldId, { title: 'Old card', category: 'card', notes: 'remove me' }));
    const trashed = await client.trashItem(oldId, old1.revision);
    await expect(client.purgeItem(oldId, trashed.revision)).rejects.toBeInstanceOf(ApiFailure);
    await deleteForever(client, RESET_PASSWORD, nextCode(secret), oldId, trashed.revision);
    expect((await client.listItems('trash')).items.map((item) => item.id)).not.toContain(oldId);

    // 5. The activity log records each change, newest first.
    const events = (await client.auditEvents(200)).events;
    const types = events.map((event) => event.type);
    expect(types).toEqual(expect.arrayContaining(['password.changed', 'mfa.enrolled', 'recovery.completed', 'recovery.key_checked', 'item.purged']));
    expect(events[0]!.at).toBeGreaterThanOrEqual(events[events.length - 1]!.at);

    // A confirmation on its own can be checked without changing anything.
    wipe(await confirmWithPassword(client, RESET_PASSWORD, nextCode(secret)));
  }, 180_000);
});
