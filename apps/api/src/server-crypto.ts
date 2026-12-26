import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Server-side secrets. None of these can be derived from the database alone, so a stolen database
 * is not enough to test passwords offline against the stored verifiers or to read TOTP seeds.
 */
export interface ServerKeys {
  readonly authPepper: Buffer;
  readonly recoveryPepper: Buffer;
  readonly setupPepper: Buffer;
  readonly totpKey: Buffer;
}

const derive = (root: Buffer, label: string): Buffer =>
  Buffer.from(hkdfSync('sha256', root, Buffer.alloc(32), label, 32));

export function deriveServerKeys(root: Buffer): ServerKeys {
  if (root.length !== 32) throw new Error('server root key must be 32 bytes');
  return {
    authPepper: derive(root, 'ORIGINAL|v1|server|auth-pepper'),
    recoveryPepper: derive(root, 'ORIGINAL|v1|server|recovery-pepper'),
    setupPepper: derive(root, 'ORIGINAL|v1|server|setup-pepper'),
    totpKey: derive(root, 'ORIGINAL|v1|server|totp-at-rest'),
  };
}

/** Loads the root key from the data directory, creating it on first run. It is never stored in the database. */
export function loadOrCreateRootKey(dataDir: string): Buffer {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = join(dataDir, 'server-root.key');
  if (existsSync(file)) {
    const key = readFileSync(file);
    if (key.length !== 32) throw new Error('server-root.key has an unexpected size');
    return key;
  }
  const key = randomBytes(32);
  writeFileSync(file, key, { flag: 'wx', mode: 0o600 });
  return key;
}

export const token = (bytes = 32): string => randomBytes(bytes).toString('base64url');
export const sha256 = (value: string): string => createHash('sha256').update(value).digest('base64url');
export const keyedHash = (pepper: Buffer, value: string): string =>
  createHmac('sha256', pepper).update(value).digest('base64url');

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const AT_REST_AAD = Buffer.from('ORIGINAL|v1|totp-secret');

/** AES-256-GCM sealing for secrets the server must read back (TOTP seeds). Output: iv || ciphertext || tag. */
export function sealSecret(key: Buffer, plain: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(AT_REST_AAD);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]).toString('base64url');
}

export function openSecret(key: Buffer, sealed: string): Buffer {
  const raw = Buffer.from(sealed, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  decipher.setAAD(AT_REST_AAD);
  decipher.setAuthTag(raw.subarray(raw.length - 16));
  return Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]);
}
