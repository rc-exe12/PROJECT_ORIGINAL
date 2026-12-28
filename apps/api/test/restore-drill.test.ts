import { randomBytes } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { decryptItem, encryptItem, importVaultKey, type ItemData } from '@original/vault-crypto';
import { BackupError } from '../src/backup/format';
import { createBackup, readBackup, restoreVault } from '../src/backup/vault-backup';
import { MemoryStore } from '../src/store/memory-store';
import type { AuditEvent, ItemRecord, OwnerRecord } from '../src/store/types';
import { get, post, setUpOverHttp, signInOverHttp, startHttp, type Owner } from './http-helpers';
import { FakeClock } from './helpers';

const PASSPHRASE = 'five random words are plenty here';
const TITLES = ['Drill bank account', 'Drill mail'];

interface Seeded {
  readonly owner: Owner;
  readonly clock: FakeClock;
  readonly backupText: string;
  readonly sourceOwner: OwnerRecord;
  readonly sourceItems: ItemRecord[];
  readonly sourceAudit: AuditEvent[];
}

const newId = (): string => randomBytes(16).toString('base64url');

const byId = (rows: ItemRecord[]): ItemRecord[] => [...rows].sort((a, b) => a.id.localeCompare(b.id));

/** A live vault with an owner and two encrypted items, backed up while the API is still running. */
async function seedSource(): Promise<Seeded> {
  const source = await startHttp();
  try {
    const owner = await setUpOverHttp(source);
    const key = await importVaultKey(owner.vaultKey);
    for (const title of TITLES) {
      const id = newId();
      const data: ItemData = { title, category: 'login', password: `${title} password` };
      const res = await post(source, '/api/items', { id, envelope: await encryptItem(key, id, data) }, { cookie: owner.cookie });
      expect(res.status).toBe(201);
    }
    const backup = await createBackup(source.store, source.rootKey, PASSPHRASE, source.clock.now());
    return {
      owner,
      clock: source.clock,
      backupText: backup.text,
      sourceOwner: (await source.store.transact((tx) => tx.getOwner()))!,
      sourceItems: await source.store.transact((tx) => tx.listItems()),
      sourceAudit: await source.store.transact((tx) => tx.listAudit(100_000)),
    };
  } finally {
    await source.app.close();
  }
}

describe('restore drill', () => {
  let seeded: Seeded;

  beforeAll(async () => {
    seeded = await seedSource();
  });

  it('restores into an empty store, and the restored vault signs in and decrypts', async () => {
    const payload = await readBackup(seeded.backupText, PASSPHRASE);
    const target = new MemoryStore();
    expect(await restoreVault(target, payload)).toEqual({ items: 2, audit: seeded.sourceAudit.length });
    expect(await target.transact((tx) => tx.getOwner())).toEqual(seeded.sourceOwner);
    expect(byId(await target.transact((tx) => tx.listItems()))).toEqual(byId(seeded.sourceItems));
    expect(await target.transact((tx) => tx.listAudit(100_000))).toEqual(seeded.sourceAudit);

    // The restored vault runs with the backed-up server key, so the stored hashes and the sealed TOTP seed still open.
    const restored = await startHttp(
      {},
      { store: target, rootKey: Buffer.from(payload.serverRootKey, 'base64url'), clock: seeded.clock },
    );
    try {
      const cookie = await signInOverHttp(restored, seeded.owner);
      const listed = await get(restored, '/api/items', { cookie });
      expect(listed.body.items).toHaveLength(2);
      const key = await importVaultKey(seeded.owner.vaultKey);
      const titles = await Promise.all(
        listed.body.items.map(async (row: { id: string; envelope: ItemRecord['envelope'] }) => (await decryptItem(key, row.id, row.envelope)).title),
      );
      expect(titles.sort()).toEqual([...TITLES].sort());
    } finally {
      await restored.app.close();
    }
  });

  it('refuses to restore over a vault that already exists', async () => {
    const payload = await readBackup(seeded.backupText, PASSPHRASE);
    const target = new MemoryStore();
    await restoreVault(target, payload);
    await expect(restoreVault(target, payload)).rejects.toThrow(BackupError);
    expect(await target.transact((tx) => tx.getOwner())).toEqual(seeded.sourceOwner);
  });

  it('keeps the plaintext and the server key out of the backup', async () => {
    for (const title of TITLES) expect(seeded.backupText).not.toContain(title);
    expect(seeded.backupText).not.toContain(seeded.sourceOwner.authHash);
    expect(seeded.backupText).not.toContain(seeded.sourceOwner.totpSealed ?? '~');
  });
});
