import { importAesKey, open, seal, type Envelope } from './aead';
import { b64uEncode, formatRecoveryKey, parseRecoveryKey, randomBytes, utf8, utf8Decode, wipe } from './encoding';
import { deriveMasterKey, hkdf, newKdfParams, type KdfParams } from './kdf';
import { itemDataSchema, type ItemData } from './schemas';

/**
 * Domain-separation labels. Each derived key or wrapped secret has its own label,
 * so a key derived for one purpose can never be mistaken for another.
 */
export const LABEL = {
  authVerifier: 'ORIGINAL|v1|auth-verifier',
  vaultKek: 'ORIGINAL|v1|vault-kek',
  wrapVault: 'ORIGINAL|v1|wrap:vault-key',
  recoveryKek: 'ORIGINAL|v1|recovery-kek',
  recoveryVerifier: 'ORIGINAL|v1|recovery-verifier',
  wrapRecovery: 'ORIGINAL|v1|wrap:vault-key:recovery',
  item: 'ORIGINAL|v1|item:',
} as const;

/** What the server stores to authenticate and unlock the account. It holds no plaintext secret. */
export interface AccountPayload {
  kdf: KdfParams;
  authVerifier: string;
  wrappedVaultKey: Envelope;
  recoveryVerifier: string;
  wrappedVaultKeyRecovery: Envelope;
}

export interface PasswordChange {
  currentAuthVerifier: string;
  payload: AccountPayload;
  recoveryKey: string;
}

export interface AccountRecovery {
  recoveryProof: string;
  payload: AccountPayload;
  recoveryKey: string;
}

/** Runs fn with a secret buffer and erases the buffer afterwards, even if fn throws. */
async function withSecret<T>(secret: Uint8Array, fn: (s: Uint8Array) => Promise<T>): Promise<T> {
  try {
    return await fn(secret);
  } finally {
    wipe(secret);
  }
}

/** Builds a non-extractable AES-256-GCM key from a secret through a labelled HKDF. */
async function keyFrom(secret: Uint8Array, label: string): Promise<CryptoKey> {
  const bytes = await hkdf(secret, label);
  try {
    return await importAesKey(bytes);
  } finally {
    wipe(bytes);
  }
}

export const newVaultKey = (): Uint8Array => randomBytes(32);

export function importVaultKey(raw: Uint8Array): Promise<CryptoKey> {
  return importAesKey(raw, ['encrypt', 'decrypt']);
}

export function deriveAuthVerifier(masterKey: Uint8Array): Promise<Uint8Array> {
  return hkdf(masterKey, LABEL.authVerifier);
}

/** Creates the password-wrapped and recovery-wrapped copies of a vault key, plus a new recovery key. */
export async function createKeyBundle(
  password: string,
  vaultKey: Uint8Array,
  kdf: KdfParams = newKdfParams(),
): Promise<{ payload: AccountPayload; recoveryKey: string }> {
  const passwordPart = await withSecret(await deriveMasterKey(password, kdf), async (mk) => ({
    wrappedVaultKey: await seal(await keyFrom(mk, LABEL.vaultKek), vaultKey, LABEL.wrapVault),
    authVerifier: b64uEncode(await deriveAuthVerifier(mk)),
  }));

  return withSecret(randomBytes(32), async (recoveryRaw) => ({
    payload: {
      kdf,
      authVerifier: passwordPart.authVerifier,
      wrappedVaultKey: passwordPart.wrappedVaultKey,
      recoveryVerifier: b64uEncode(await hkdf(recoveryRaw, LABEL.recoveryVerifier)),
      wrappedVaultKeyRecovery: await seal(
        await keyFrom(recoveryRaw, LABEL.recoveryKek),
        vaultKey,
        LABEL.wrapRecovery,
      ),
    },
    recoveryKey: formatRecoveryKey(recoveryRaw),
  }));
}

/** Unwraps the vault key with the master key. Throws when the password was wrong. */
export async function unwrapVaultKey(masterKey: Uint8Array, wrapped: Envelope): Promise<Uint8Array> {
  return open(await keyFrom(masterKey, LABEL.vaultKek), wrapped, LABEL.wrapVault);
}

export async function deriveRecoveryVerifier(recoveryKey: string): Promise<Uint8Array> {
  return withSecret(parseRecoveryKey(recoveryKey), (raw) => hkdf(raw, LABEL.recoveryVerifier));
}

/** Unwraps the vault key with the recovery key. Throws on a wrong key or a checksum failure. */
export async function recoverVaultKey(recoveryKey: string, wrapped: Envelope): Promise<Uint8Array> {
  return withSecret(parseRecoveryKey(recoveryKey), async (raw) =>
    open(await keyFrom(raw, LABEL.recoveryKek), wrapped, LABEL.wrapRecovery),
  );
}

/** Re-wraps the existing vault key under a new password. The vault key itself does not change. */
export async function changePassword(
  current: { password: string; kdf: KdfParams; wrappedVaultKey: Envelope },
  nextPassword: string,
  nextKdf: KdfParams = newKdfParams(),
): Promise<PasswordChange> {
  const proof = await withSecret(await deriveMasterKey(current.password, current.kdf), async (mk) => ({
    currentAuthVerifier: b64uEncode(await deriveAuthVerifier(mk)),
    vaultKey: await unwrapVaultKey(mk, current.wrappedVaultKey),
  }));
  const bundle = await withSecret(proof.vaultKey, (vk) => createKeyBundle(nextPassword, vk, nextKdf));
  return { currentAuthVerifier: proof.currentAuthVerifier, ...bundle };
}

/** Recovers the vault with the recovery key, sets a new password, and issues a rotated recovery key. */
export async function recoverAccount(
  recoveryKey: string,
  wrapped: Envelope,
  nextPassword: string,
  nextKdf: KdfParams = newKdfParams(),
): Promise<AccountRecovery> {
  const recoveryProof = b64uEncode(await deriveRecoveryVerifier(recoveryKey));
  const vaultKey = await recoverVaultKey(recoveryKey, wrapped);
  const bundle = await withSecret(vaultKey, (vk) => createKeyBundle(nextPassword, vk, nextKdf));
  return { recoveryProof, ...bundle };
}

/** Encrypts one item. The item id is bound as associated data, so ciphertext cannot be moved between records. */
export async function encryptItem(vaultKey: CryptoKey, itemId: string, data: ItemData): Promise<Envelope> {
  const checked = itemDataSchema.parse(data);
  return seal(vaultKey, utf8(JSON.stringify(checked)), LABEL.item + itemId);
}

export async function decryptItem(vaultKey: CryptoKey, itemId: string, env: Envelope): Promise<ItemData> {
  const plain = await open(vaultKey, env, LABEL.item + itemId);
  try {
    return itemDataSchema.parse(JSON.parse(utf8Decode(plain)));
  } finally {
    wipe(plain);
  }
}
