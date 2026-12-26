import { b64uDecode, b64uEncode, randomBytes, utf8 } from './encoding';

/** Serialised AES-256-GCM ciphertext. The associated data is supplied at seal and open time and never stored. */
export interface Envelope {
  v: 1;
  alg: 'A256GCM';
  iv: string;
  ct: string;
}

export class CryptoFailure extends Error {
  constructor(message = 'decryption failed or data was tampered with') {
    super(message);
    this.name = 'CryptoFailure';
  }
}

/** Imports raw 32-byte material as a non-extractable AES-256-GCM key. */
export async function importAesKey(
  raw: Uint8Array,
  usages: KeyUsage[] = ['encrypt', 'decrypt'],
): Promise<CryptoKey> {
  if (raw.length !== 32) throw new Error('AES-256 keys must be 32 bytes');
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, usages);
}

export async function seal(key: CryptoKey, plaintext: Uint8Array, aad: string): Promise<Envelope> {
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: utf8(aad), tagLength: 128 },
    key,
    plaintext,
  );
  return { v: 1, alg: 'A256GCM', iv: b64uEncode(iv), ct: b64uEncode(new Uint8Array(ct)) };
}

export async function open(key: CryptoKey, env: Envelope, aad: string): Promise<Uint8Array> {
  if (env.v !== 1 || env.alg !== 'A256GCM') throw new CryptoFailure('unsupported envelope version');
  const iv = b64uDecode(env.iv);
  if (iv.length !== 12) throw new CryptoFailure('invalid nonce length');
  let plaintext: ArrayBuffer;
  try {
    plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: utf8(aad), tagLength: 128 },
      key,
      b64uDecode(env.ct),
    );
  } catch {
    throw new CryptoFailure();
  }
  return new Uint8Array(plaintext);
}
