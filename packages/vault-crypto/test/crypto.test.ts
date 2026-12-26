import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  accountPayloadSchema,
  b64uEncode,
  base32Decode,
  base32Encode,
  changePassword,
  createKeyBundle,
  decryptItem,
  deriveAuthVerifier,
  deriveMasterKey,
  encryptItem,
  formatRecoveryKey,
  generatePassword,
  importAesKey,
  importVaultKey,
  newKdfParams,
  newVaultKey,
  open,
  parseRecoveryKey,
  recoverAccount,
  seal,
  unwrapVaultKey,
  utf8,
  utf8Decode,
} from '../src';

// Test-only Argon2id cost (the client minimum). Production defaults are asserted separately.
const FAST = { m: 19456, t: 2, p: 1 };
const PW = 'a long test password 2026';

const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b));

describe('encoding', () => {
  it('base32 round-trips arbitrary bytes', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 64 }), (bytes) => {
        expect(same(base32Decode(base32Encode(bytes)), bytes)).toBe(true);
      }),
    );
  });

  it('formats recovery keys as 11 groups and rejects a mistyped character', () => {
    const key = Uint8Array.from({ length: 32 }, (_, i) => (i * 37 + 11) & 0xff);
    const text = formatRecoveryKey(key);
    expect(text.split('-')).toHaveLength(11);
    expect(same(parseRecoveryKey(text), key)).toBe(true);
    expect(same(parseRecoveryKey(text.toLowerCase().replace(/-/g, ' ')), key)).toBe(true);

    const chars = text.replace(/-/g, '');
    const typo = chars.slice(0, 7) + (chars[7] === '0' ? '1' : '0') + chars.slice(8);
    expect(() => parseRecoveryKey(typo)).toThrow(/checksum/);
  });
});

describe('key derivation', () => {
  it('is deterministic for the same password and parameters', async () => {
    const kdf = newKdfParams(FAST);
    expect(same(await deriveMasterKey(PW, kdf), await deriveMasterKey(PW, kdf))).toBe(true);
  });

  it('normalises Unicode so composed and decomposed passwords match', async () => {
    const kdf = newKdfParams(FAST);
    const composed = 'caf\u00e9 passphrase 2026';
    const decomposed = 'cafe\u0301 passphrase 2026';
    expect(same(await deriveMasterKey(composed, kdf), await deriveMasterKey(decomposed, kdf))).toBe(true);
  });

  it('refuses KDF parameters below the client minimum, so a hostile server cannot weaken them', async () => {
    const kdf = newKdfParams(FAST);
    await expect(deriveMasterKey(PW, { ...kdf, m: 8192 })).rejects.toThrow(/below minimum/);
  });

  it('uses production defaults when no cost is given', () => {
    expect(newKdfParams()).toMatchObject({ alg: 'argon2id', v: 1, m: 65536, t: 3, p: 1 });
  });
});

describe('authenticated encryption', () => {
  it('round-trips, binds associated data, and detects tampering', async () => {
    const key = await importAesKey(newVaultKey());
    const env = await seal(key, utf8('hello'), 'aad-1');
    expect(utf8Decode(await open(key, env, 'aad-1'))).toBe('hello');
    await expect(open(key, env, 'aad-2')).rejects.toThrow();

    const flipped = env.ct[0] === 'A' ? 'B' : 'A';
    await expect(open(key, { ...env, ct: flipped + env.ct.slice(1) }, 'aad-1')).rejects.toThrow();

    const otherKey = await importAesKey(newVaultKey());
    await expect(open(otherKey, env, 'aad-1')).rejects.toThrow();
  });

  it('uses a fresh nonce for every encryption', async () => {
    const key = await importAesKey(newVaultKey());
    const a = await seal(key, utf8('same input'), 'aad');
    const b = await seal(key, utf8('same input'), 'aad');
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
  });
});

describe('vault key hierarchy', () => {
  it('creates a bundle that unlocks with the password, matches the API contract, and encrypts items', async () => {
    const vaultKey = newVaultKey();
    const { payload, recoveryKey } = await createKeyBundle(PW, vaultKey, newKdfParams(FAST));
    expect(() => accountPayloadSchema.parse(payload)).not.toThrow();
    expect(() => accountPayloadSchema.parse({ ...payload, extra: true })).toThrow();
    expect(recoveryKey.split('-')).toHaveLength(11);

    const unwrapped = await unwrapVaultKey(await deriveMasterKey(PW, payload.kdf), payload.wrappedVaultKey);
    expect(same(unwrapped, vaultKey)).toBe(true);

    const key = await importVaultKey(unwrapped);
    const env = await encryptItem(key, 'item-1', { title: 'Bank', password: 'p@ss', category: 'login' });
    expect(await decryptItem(key, 'item-1', env)).toMatchObject({ title: 'Bank', password: 'p@ss' });
    // The ciphertext is bound to its record id, so moving it to another record must fail.
    await expect(decryptItem(key, 'item-2', env)).rejects.toThrow();
  });

  it('rejects a wrong password', async () => {
    const { payload } = await createKeyBundle(PW, newVaultKey(), newKdfParams(FAST));
    const wrong = await deriveMasterKey('not the password', payload.kdf);
    await expect(unwrapVaultKey(wrong, payload.wrappedVaultKey)).rejects.toThrow();
  });

  it('changes the password without changing the vault key', async () => {
    const vaultKey = newVaultKey();
    const { payload } = await createKeyBundle(PW, vaultKey, newKdfParams(FAST));
    const next = 'second password 2026!';
    const change = await changePassword(
      { password: PW, kdf: payload.kdf, wrappedVaultKey: payload.wrappedVaultKey },
      next,
      newKdfParams(FAST),
    );
    const oldVerifier = await deriveAuthVerifier(await deriveMasterKey(PW, payload.kdf));
    expect(change.currentAuthVerifier).toBe(b64uEncode(oldVerifier));
    expect(change.currentAuthVerifier).toBe(payload.authVerifier);

    const newMk = await deriveMasterKey(next, change.payload.kdf);
    expect(same(await unwrapVaultKey(newMk, change.payload.wrappedVaultKey), vaultKey)).toBe(true);
    await expect(
      unwrapVaultKey(await deriveMasterKey(PW, change.payload.kdf), change.payload.wrappedVaultKey),
    ).rejects.toThrow();
  });

  it('recovers the account with the recovery key and rotates that key', async () => {
    const vaultKey = newVaultKey();
    const { payload, recoveryKey } = await createKeyBundle(PW, vaultKey, newKdfParams(FAST));
    const next = 'recovered password 2026!';
    const recovered = await recoverAccount(recoveryKey, payload.wrappedVaultKeyRecovery, next, newKdfParams(FAST));

    expect(recovered.recoveryProof).toBe(payload.recoveryVerifier);
    expect(recovered.recoveryKey).not.toBe(recoveryKey);
    expect(recovered.payload.recoveryVerifier).not.toBe(payload.recoveryVerifier);
    const mk = await deriveMasterKey(next, recovered.payload.kdf);
    expect(same(await unwrapVaultKey(mk, recovered.payload.wrappedVaultKey), vaultKey)).toBe(true);
  });

  it('rejects a mistyped recovery key', async () => {
    const { payload, recoveryKey } = await createKeyBundle(PW, newVaultKey(), newKdfParams(FAST));
    const typo = recoveryKey.replace(/[0-9A-Z]/, (c) => (c === '2' ? '3' : '2'));
    await expect(recoverAccount(typo, payload.wrappedVaultKeyRecovery, 'x'.repeat(16))).rejects.toThrow(/checksum/);
  });
});

describe('password generator', () => {
  it('honours the requested length and character sets', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 8, max: 128 }),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        (length, upper, digits, symbols) => {
          const pw = generatePassword({ length, upper, digits, symbols });
          expect(pw).toHaveLength(length);
          expect(pw).toMatch(/^[a-zA-Z2-9!@#$%^&*\-_=+?]+$/);
          if (upper) expect(pw).toMatch(/[A-Z]/);
          if (digits) expect(pw).toMatch(/[2-9]/);
          if (symbols) expect(pw).toMatch(/[!@#$%^&*\-_=+?]/);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('rejects lengths outside 8 to 128', () => {
    expect(() => generatePassword({ length: 4 })).toThrow();
    expect(() => generatePassword({ length: 200 })).toThrow();
  });
});
