import {
  DEFAULT_KDF_COST,
  deriveMasterKey,
  hkdf,
  importAesKey,
  newKdfParams,
  open,
  seal,
  utf8,
  utf8Decode,
  wipe,
  type KdfParams,
} from '@original/vault-crypto';
import type { VaultStore } from '../store/types';
import {
  AUDIT_LIMIT,
  BACKUP_FORMAT,
  BACKUP_VERSION,
  BackupError,
  MIN_PASSPHRASE_LENGTH,
  headerAad,
  headerSchema,
  payloadSchema,
  type BackupPayload,
} from './format';

const KEY_LABEL = 'ORIGINAL|v1|backup-kek';

export interface BackupResult {
  readonly text: string;
  readonly items: number;
  readonly audit: number;
}

export function assertPassphrase(passphrase: string): void {
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new BackupError(
      `the backup passphrase needs at least ${MIN_PASSPHRASE_LENGTH} characters. Five random words work well.`,
    );
  }
}

/** The backup key is separate from the vault key and from the server keys. It comes from the passphrase alone. */
async function backupKey(passphrase: string, kdf: KdfParams): Promise<CryptoKey> {
  const master = await deriveMasterKey(passphrase, kdf);
  try {
    const raw = await hkdf(master, KEY_LABEL);
    try {
      return await importAesKey(raw);
    } finally {
      wipe(raw);
    }
  } finally {
    wipe(master);
  }
}

/**
 * Reads the whole vault, encrypts it under the passphrase, and then decrypts the result to prove it can be read
 * back. A backup that cannot be opened is worse than none, so nothing is reported as a success until it opens.
 */
export async function createBackup(
  store: VaultStore,
  rootKey: Buffer,
  passphrase: string,
  nowMs: number,
): Promise<BackupResult> {
  assertPassphrase(passphrase);
  const payload: BackupPayload = await store.transact(async (tx) => {
    const owner = await tx.getOwner();
    if (!owner) throw new BackupError('there is no owner account to back up yet');
    return {
      exportedAt: nowMs,
      serverRootKey: rootKey.toString('base64url'),
      owner,
      items: await tx.listItems(),
      audit: await tx.listAudit(AUDIT_LIMIT),
    };
  });

  const kdf = newKdfParams(DEFAULT_KDF_COST);
  const header = { format: BACKUP_FORMAT, version: BACKUP_VERSION, createdAt: nowMs, kdf };
  const key = await backupKey(passphrase, kdf);
  const envelope = await seal(key, utf8(JSON.stringify(payload)), headerAad(header));
  const text = `${JSON.stringify({ ...header, envelope }, null, 2)}\n`;

  await readBackup(text, passphrase);
  return { text, items: payload.items.length, audit: payload.audit.length };
}

/** Checks the header, decrypts the payload, and validates its contents. Any change to the file fails here. */
export async function readBackup(text: string, passphrase: string): Promise<BackupPayload> {
  let header: ReturnType<typeof headerSchema.parse>;
  try {
    header = headerSchema.parse(JSON.parse(text));
  } catch {
    throw new BackupError('this is not an ORIGINAL backup file, or the file is damaged');
  }
  const key = await backupKey(passphrase, header.kdf);
  let plain: Uint8Array;
  try {
    plain = await open(key, header.envelope, headerAad(header));
  } catch {
    throw new BackupError('the passphrase is wrong, or the file has been changed');
  }
  try {
    return payloadSchema.parse(JSON.parse(utf8Decode(plain))) as BackupPayload;
  } catch {
    throw new BackupError('the backup decrypted, but its contents are not a valid vault');
  }
}

/**
 * Writes a verified backup into an empty store, in one transaction. If the store already holds anything, nothing
 * is written. A restore therefore never merges into a live vault.
 */
export async function restoreVault(
  store: VaultStore,
  payload: BackupPayload,
): Promise<{ readonly items: number; readonly audit: number }> {
  return store.transact(async (tx) => {
    const occupied =
      (await tx.getOwner()) !== null || (await tx.countItems()) > 0 || (await tx.listAudit(1)).length > 0;
    if (occupied) {
      throw new BackupError('the target database already holds a vault. Restore only into an empty database.');
    }
    await tx.putOwner(payload.owner);
    for (const item of payload.items) await tx.putItem(item);
    // listAudit returns newest first, so write oldest first to keep the original order.
    for (const event of [...payload.audit].reverse()) await tx.appendAudit(event);
    return { items: payload.items.length, audit: payload.audit.length };
  });
}
