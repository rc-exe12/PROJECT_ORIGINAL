import {
  DEFAULT_KDF_COST,
  b64uEncode,
  createKeyBundle,
  deriveRecoveryVerifier,
  newKdfParams,
  recoverVaultKey,
  unwrapVaultKey,
  wipe,
  type AccountPayload,
} from '@original/vault-crypto';
import type { ApiClient, NewEnrollment } from './api';
import { passwordStep } from './vault';

/** Codes may be typed with a space in the middle. The server takes six digits. */
export const normalizeCode = (code: string): string => code.replace(/\s/g, '');

/**
 * Asks for the master password and a current authenticator code again. Sensitive actions need this fresh
 * confirmation. Returns the master key, which the caller must erase.
 */
export async function confirmWithPassword(client: ApiClient, password: string, code: string): Promise<Uint8Array> {
  const kdf = await client.kdf();
  const step = await passwordStep(password, kdf);
  try {
    await client.stepUp(step.authVerifier, normalizeCode(code));
    return step.masterKey;
  } catch (err) {
    wipe(step.masterKey);
    throw err;
  }
}

/**
 * Changes the master password. The vault key does not change, so items stay readable. The browser re-wraps the
 * same key under the new password and issues a new recovery key, which the caller must show the person.
 */
export async function changeMasterPassword(
  client: ApiClient,
  currentPassword: string,
  code: string,
  newPassword: string,
): Promise<string> {
  const masterKey = await confirmWithPassword(client, currentPassword, code);
  let vaultKey: Uint8Array | null = null;
  try {
    const { wrappedVaultKey } = await client.wrappedKey();
    vaultKey = await unwrapVaultKey(masterKey, wrappedVaultKey);
    const { payload, recoveryKey } = await createKeyBundle(newPassword, vaultKey, newKdfParams(DEFAULT_KDF_COST));
    await client.changePassword(payload);
    return recoveryKey;
  } finally {
    wipe(masterKey);
    if (vaultKey) wipe(vaultKey);
  }
}

/** Starts a new authenticator. The old one keeps working until the new one is confirmed. */
export async function startAuthenticatorChange(client: ApiClient, password: string, code: string): Promise<NewEnrollment> {
  wipe(await confirmWithPassword(client, password, code));
  return client.mfaEnrollBegin();
}

/** Confirms the new authenticator with a current code. From then on the old one stops working. */
export async function finishAuthenticatorChange(client: ApiClient, enrollmentId: string, code: string): Promise<void> {
  await client.mfaEnrollComplete(enrollmentId, normalizeCode(code));
}

/** Permanently deletes a trashed item. Irreversible, so the password and a current code are asked for again. */
export async function deleteForever(
  client: ApiClient,
  password: string,
  code: string,
  id: string,
  expectedRevision: number,
): Promise<void> {
  wipe(await confirmWithPassword(client, password, code));
  await client.purgeItem(id, expectedRevision);
}

export interface RecoveryPreparation {
  /** Proves the recovery key to the server. It is derived from the key and never equals it. */
  readonly recoveryProof: string;
  /** The account data for the new password, with a new recovery key. */
  readonly payload: AccountPayload;
  /** The new recovery key, which replaces the one that was used. The person must save it. */
  readonly newRecoveryKey: string;
  /** The vault key, recovered with the old recovery key. The caller imports it once recovery completes, then erases it. */
  readonly vaultKey: Uint8Array;
}

/**
 * First half of recovery. The recovery key proves ownership and unlocks the vault key in the browser. The new
 * password and a new recovery key are prepared here. Nothing is saved until the new authenticator is confirmed.
 */
export async function prepareRecovery(
  client: ApiClient,
  recoveryKeyText: string,
  newPassword: string,
): Promise<RecoveryPreparation> {
  const verifier = await deriveRecoveryVerifier(recoveryKeyText);
  const recoveryProof = b64uEncode(verifier);
  wipe(verifier);
  const { wrappedVaultKeyRecovery } = await client.recoveryWrappedKey(recoveryProof);
  const vaultKey = await recoverVaultKey(recoveryKeyText, wrappedVaultKeyRecovery);
  try {
    const { payload, recoveryKey } = await createKeyBundle(newPassword, vaultKey, newKdfParams(DEFAULT_KDF_COST));
    return { recoveryProof, payload, newRecoveryKey: recoveryKey, vaultKey };
  } catch (err) {
    wipe(vaultKey);
    throw err;
  }
}
