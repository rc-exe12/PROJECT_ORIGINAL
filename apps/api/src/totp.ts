import { createHmac, randomBytes } from 'node:crypto';
import { safeEqual } from './server-crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const TOTP_PERIOD_SEC = 30;
export const TOTP_DIGITS = 6;

export function toBase32(bytes: Buffer): string {
  let value = 0;
  let bits = 0;
  let out = '';
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function fromBase32(text: string): Buffer {
  let value = 0;
  let bits = 0;
  const out: number[] = [];
  for (const ch of text.replace(/=+$/, '').toUpperCase()) {
    const v = B32.indexOf(ch);
    if (v < 0) throw new Error('invalid base32');
    value = ((value << 5) | v) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const newTotpSecret = (): Buffer => randomBytes(20);
export const totpStep = (nowMs: number): number => Math.floor(nowMs / 1000 / TOTP_PERIOD_SEC);

/** RFC 4226 HOTP with HMAC-SHA-1, the algorithm authenticator apps expect. */
export function hotp(secret: Buffer, counter: number, digits = TOTP_DIGITS): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', secret).update(msg).digest();
  const o = h[h.length - 1] & 0x0f;
  const bin = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

/**
 * Returns the time step of the matching code within one step either side of now, or null.
 * Every candidate is compared, so timing does not reveal which step matched.
 */
export function matchTotp(secret: Buffer, code: string, nowMs: number): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const step = totpStep(nowMs);
  let matched: number | null = null;
  for (const candidate of [step - 1, step, step + 1]) {
    if (candidate >= 0 && safeEqual(hotp(secret, candidate), code)) matched = candidate;
  }
  return matched;
}

export function otpauthUri(secretBase32: string, account: string): string {
  const label = encodeURIComponent(`ORIGINAL:${account}`);
  return `otpauth://totp/${label}?secret=${secretBase32}&issuer=ORIGINAL&algorithm=SHA1&digits=6&period=30`;
}
