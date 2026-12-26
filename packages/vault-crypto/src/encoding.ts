// Byte, text and encoding helpers shared by the browser and Node.

const te = new TextEncoder();
const td = new TextDecoder();

export const utf8 = (s: string): Uint8Array => te.encode(s);
export const utf8Decode = (b: Uint8Array): string => td.decode(b);

/** Cryptographically secure random bytes from the Web Crypto API (available in browsers and Node 22). */
export function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  crypto.getRandomValues(out);
  return out;
}

/** Overwrites secret buffers. JavaScript cannot guarantee that engine copies are erased; this is best effort. */
export function wipe(...buffers: Uint8Array[]): void {
  for (const b of buffers) b.fill(0);
}

export function b64uEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64uDecode(input: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(input) || input.length % 4 === 1) {
    throw new Error('invalid base64url');
  }
  const std = input.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(std.padEnd(Math.ceil(std.length / 4) * 4, '='));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

// Crockford base32 omits I, L, O and U, so recovery keys are easy to read aloud and type.
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function base32Encode(bytes: Uint8Array): string {
  let buffer = 0;
  let bits = 0;
  let out = '';
  for (const byte of bytes) {
    buffer = ((buffer << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += B32[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(buffer << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Uint8Array {
  let buffer = 0;
  let bits = 0;
  const out: number[] = [];
  for (const ch of text) {
    const v = B32.indexOf(ch);
    if (v < 0) throw new Error('invalid base32 character');
    buffer = ((buffer << 5) | v) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((buffer >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}

/** Maps common typing variants to canonical Crockford characters and strips spaces and hyphens. */
export function normalizeRecoveryText(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}

function crc16(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

/**
 * Formats a 32-byte recovery key as 55 base32 characters in 11 groups of five.
 * The 2-byte checksum catches typing mistakes. It is not a security control.
 */
export function formatRecoveryKey(key: Uint8Array): string {
  if (key.length !== 32) throw new Error('recovery key must be 32 bytes');
  const payload = new Uint8Array(34);
  const check = crc16(key);
  payload.set(key, 0);
  payload[32] = check >>> 8;
  payload[33] = check & 0xff;
  return (base32Encode(payload).match(/.{1,5}/g) ?? []).join('-');
}

export function parseRecoveryKey(text: string): Uint8Array {
  const s = normalizeRecoveryText(text);
  if (s.length !== 55 || !/^[0-9A-HJKMNP-TV-Z]+$/.test(s)) {
    throw new Error('invalid recovery key format');
  }
  const payload = base32Decode(s);
  const key = payload.slice(0, 32);
  if (crc16(key) !== (payload[32] << 8) + payload[33]) {
    throw new Error('recovery key checksum mismatch');
  }
  return key;
}
