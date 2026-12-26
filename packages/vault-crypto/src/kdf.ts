import { argon2id } from 'hash-wasm';
import { b64uDecode, b64uEncode, randomBytes, utf8 } from './encoding';

/** Argon2id parameters, stored with the account so the cost can be raised later without breaking old vaults. */
export interface KdfParams {
  alg: 'argon2id';
  v: 1;
  m: number; // memory in KiB
  t: number; // passes
  p: number; // lanes
  salt: string; // base64url, 16 bytes
}

export interface KdfCost {
  m: number;
  t: number;
  p: number;
}

/** Production cost: 64 MiB, 3 passes, 1 lane. */
export const DEFAULT_KDF_COST: KdfCost = { m: 65536, t: 3, p: 1 };

/** Lowest cost the client accepts (OWASP minimum for Argon2id). A hostile server cannot push it lower. */
export const MIN_KDF_COST: KdfCost = { m: 19456, t: 2, p: 1 };

export function newKdfParams(cost: KdfCost = DEFAULT_KDF_COST): KdfParams {
  return { alg: 'argon2id', v: 1, m: cost.m, t: cost.t, p: cost.p, salt: b64uEncode(randomBytes(16)) };
}

export function assertKdf(kdf: KdfParams): void {
  if (kdf.alg !== 'argon2id' || kdf.v !== 1) throw new Error('unsupported KDF');
  if (kdf.m < MIN_KDF_COST.m || kdf.t < MIN_KDF_COST.t || kdf.p < MIN_KDF_COST.p) {
    throw new Error('KDF cost below minimum');
  }
  if (b64uDecode(kdf.salt).length < 16) throw new Error('KDF salt too short');
}

/** Derives the 32-byte master key from the password. Passwords are NFKC-normalised so keyboards agree. */
export async function deriveMasterKey(password: string, kdf: KdfParams): Promise<Uint8Array> {
  assertKdf(kdf);
  return argon2id({
    password: password.normalize('NFKC'),
    salt: b64uDecode(kdf.salt),
    memorySize: kdf.m,
    iterations: kdf.t,
    parallelism: kdf.p,
    hashLength: 32,
    outputType: 'binary',
  });
}

/** HKDF-SHA-256. The label provides domain separation; the input is already high-entropy. */
export async function hkdf(ikm: Uint8Array, label: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: utf8(label) },
    key,
    256,
  );
  return new Uint8Array(bits);
}
