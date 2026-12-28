import {
  DEFAULT_KDF_COST,
  b64uEncode,
  createKeyBundle,
  deriveAuthVerifier,
  deriveMasterKey,
  importVaultKey,
  newKdfParams,
  newVaultKey,
  randomBytes,
  unwrapVaultKey,
  wipe,
  type AccountPayload,
  type Envelope,
  type KdfParams,
} from '@original/vault-crypto';

export const MIN_PASSWORD_LENGTH = 12;

/** A plain-language reason the master password is not acceptable, or null when it is. */
export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  return null;
}

export interface NewAccount {
  readonly payload: AccountPayload;
  /** The recovery key in its printable form. The person must keep it; it is not stored anywhere else. */
  readonly recoveryKey: string;
  /** The raw vault key. Whoever takes it must erase it. */
  readonly vaultKey: Uint8Array;
}

/** Everything a new account needs. The password is used here, and it is never stored. */
export async function createAccount(password: string): Promise<NewAccount> {
  const vaultKey = newVaultKey();
  const { payload, recoveryKey } = await createKeyBundle(password, vaultKey, newKdfParams(DEFAULT_KDF_COST));
  return { payload, recoveryKey, vaultKey };
}

export interface PasswordStep {
  /** What the server checks. It cannot be turned back into the password. */
  readonly authVerifier: string;
  /** Kept in memory only, until the vault is unlocked or the attempt ends. */
  readonly masterKey: Uint8Array;
}

/** The password step of sign-in: derives the verifier the server checks, and the master key for unlocking. */
export async function passwordStep(password: string, kdf: KdfParams): Promise<PasswordStep> {
  const masterKey = await deriveMasterKey(password, kdf);
  const verifier = await deriveAuthVerifier(masterKey);
  const authVerifier = b64uEncode(verifier);
  wipe(verifier);
  return { authVerifier, masterKey };
}

/** Unlocks the vault. The result is a non-extractable key, and the raw vault key bytes are erased. */
export async function unlockVault(masterKey: Uint8Array, wrapped: Envelope): Promise<CryptoKey> {
  const raw = await unwrapVaultKey(masterKey, wrapped);
  try {
    return await importVaultKey(raw);
  } finally {
    wipe(raw);
  }
}

/** Imports the vault key of a new account, then erases the raw copy. */
export async function adoptVaultKey(raw: Uint8Array): Promise<CryptoKey> {
  try {
    return await importVaultKey(raw);
  } finally {
    wipe(raw);
  }
}

/** A random item id: 16 bytes, base64url, which the API accepts as 22 characters. */
export const newItemId = (): string => b64uEncode(randomBytes(16));

/** Splits a secret into groups of four, so it can be typed in by eye. */
export function groupSecret(secretBase32: string): string {
  return secretBase32.replace(/(.{4})(?=.)/g, '$1 ');
}

/** Only web addresses become links. Anything else, such as javascript: or data:, is shown as plain text. */
export function safeLink(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}
