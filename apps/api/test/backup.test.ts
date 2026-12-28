import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BackupError } from '../src/backup/format';
import { assertPassphrase, createBackup, readBackup, restoreVault } from '../src/backup/vault-backup';
import { MemoryStore } from '../src/store/memory-store';
import type { AuditEvent, ItemRecord, OwnerRecord, VaultStore } from '../src/store/types';

const PASS = 'five random words are plenty here';
const NOW = 1_800_000_000_000;
const ROOT = randomBytes(32);

const OWNER: OwnerRecord = {
  createdAt: NOW,
  kdf: { alg: 'argon2id', v: 1, m: 19456, t: 2, p: 1, salt: 'c2FsdHNhbHRzYWx0c2FsdA' },
  authHash: 'a'.repeat(43),
  recoveryHash: 'b'.repeat(43),
  wrappedVaultKey: { v: 1, alg: 'A256GCM', iv: 'i'.repeat(16), ct: 'c'.repeat(64) },
  wrappedVaultKeyRecovery: { v: 1, alg: 'A256GCM', iv: 'j'.repeat(16), ct: 'd'.repeat(64) },
  totpSealed: 'sealed-totp-secret',
  totpLastStep: 5,
  failedAttempts: 0,
  lockedUntil: 0,
};

const item = (id: string): ItemRecord => ({
  id,
  revision: 1,
  envelope: { v: 1, alg: 'A256GCM', iv: 'i'.repeat(16), ct: 'e'.repeat(48) },
  createdAt: NOW,
  updatedAt: NOW,
  deletedAt: null,
});

const audit = (n: number): AuditEvent => ({
  at: NOW + n,
  type: 'contract.test',
  ip: '127.0.0.1',
  userAgent: 'test-agent',
  detail: `n=${n}`,
});

async function populated(): Promise<VaultStore> {
  const store = new MemoryStore();
  await store.transact(async (tx) => {
    await tx.putOwner(OWNER);
    await tx.putItem(item('item-one'));
    await tx.putItem(item('item-two'));
    for (let n = 1; n <= 3; n++) await tx.appendAudit(audit(n));
  });
  return store;
}

describe('encrypted backup file', () => {
  it('round-trips the whole vault through an encrypted file', async () => {
    const backup = await createBackup(await populated(), ROOT, PASS, NOW);
    expect(backup).toMatchObject({ items: 2, audit: 3 });

    const payload = await readBackup(backup.text, PASS);
    expect(payload.owner).toEqual(OWNER);
    expect(payload.serverRootKey).toBe(ROOT.toString('base64url'));
    expect(payload.items.map((row) => row.id).sort()).toEqual(['item-one', 'item-two']);
    expect(payload.audit.map((event) => event.detail)).toEqual(['n=3', 'n=2', 'n=1']);
  });

  it('refuses the wrong passphrase', async () => {
    const backup = await createBackup(await populated(), ROOT, PASS, NOW);
    await expect(readBackup(backup.text, 'a different passphrase here')).rejects.toThrow(/passphrase is wrong/);
  });

  it('refuses a file whose readable header was edited', async () => {
    const backup = await createBackup(await populated(), ROOT, PASS, NOW);
    const edited = JSON.parse(backup.text);
    edited.createdAt = NOW + 1;
    await expect(readBackup(JSON.stringify(edited), PASS)).rejects.toThrow(/file has been changed/);
  });

  it('refuses a file whose ciphertext was edited', async () => {
    const backup = await createBackup(await populated(), ROOT, PASS, NOW);
    const edited = JSON.parse(backup.text);
    edited.envelope.ct = (edited.envelope.ct[0] === 'A' ? 'B' : 'A') + edited.envelope.ct.slice(1);
    await expect(readBackup(JSON.stringify(edited), PASS)).rejects.toThrow(/file has been changed/);
  });

  it('refuses a file that is not a backup', async () => {
    await expect(readBackup('{"hello":1}', PASS)).rejects.toThrow(/not an ORIGINAL backup/);
  });

  it('refuses a short passphrase before doing any work', async () => {
    expect(() => assertPassphrase('too short')).toThrow(BackupError);
    await expect(createBackup(await populated(), ROOT, 'too short', NOW)).rejects.toThrow(BackupError);
  });

  it('refuses to back up a store that has no owner', async () => {
    await expect(createBackup(new MemoryStore(), ROOT, PASS, NOW)).rejects.toThrow(/no owner account/);
  });

  it('keeps the plaintext and the server key out of the file', async () => {
    const backup = await createBackup(await populated(), ROOT, PASS, NOW);
    expect(backup.text).not.toContain('sealed-totp-secret');
    expect(backup.text).not.toContain(ROOT.toString('base64url'));
    expect(backup.text).not.toContain('n=3');
    expect(backup.text).not.toContain('contract.test');
  });

  it('restores into an empty store once, and refuses a second restore', async () => {
    const payload = await readBackup((await createBackup(await populated(), ROOT, PASS, NOW)).text, PASS);
    const target = new MemoryStore();
    expect(await restoreVault(target, payload)).toEqual({ items: 2, audit: 3 });
    expect(await target.transact((tx) => tx.getOwner())).toEqual(OWNER);
    await expect(restoreVault(target, payload)).rejects.toThrow(/already holds a vault/);
    expect(await target.transact((tx) => tx.getOwner())).toEqual(OWNER);
  });
});
