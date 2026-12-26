import { fromBase32, hotp, matchTotp, otpauthUri, toBase32, totpStep } from '../src/totp';

describe('TOTP (RFC 6238)', () => {
  // Appendix B of RFC 6238, SHA-1 column, 8 digits. Secret is the ASCII string "12345678901234567890".
  const secret = Buffer.from('12345678901234567890', 'ascii');
  const vectors: Array<[number, string]> = [
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ];

  it.each(vectors)('matches the RFC vector at T=%d', (t, expected) => {
    expect(hotp(secret, Math.floor(t / 30), 8)).toBe(expected);
  });

  it('accepts the current step or one step either side and reports the matched step', () => {
    const now = 1_700_000_000_000;
    const step = totpStep(now);
    expect(matchTotp(secret, hotp(secret, step - 1), now)).toBe(step - 1);
    expect(matchTotp(secret, hotp(secret, step + 1), now)).toBe(step + 1);
  });

  it('rejects codes outside the window and malformed codes', () => {
    const now = 1_700_000_000_000;
    const step = totpStep(now);
    expect(matchTotp(secret, hotp(secret, step + 5), now)).toBeNull();
    expect(matchTotp(secret, '12345', now)).toBeNull();
    expect(matchTotp(secret, 'abcdef', now)).toBeNull();
  });

  it('round-trips base32 for random secrets of several lengths', () => {
    for (let len = 0; len <= 40; len++) {
      const bytes = Buffer.from(Array.from({ length: len }, (_, i) => (i * 97 + len) & 0xff));
      expect(fromBase32(toBase32(bytes)).equals(bytes)).toBe(true);
    }
  });

  it('builds an otpauth URI that authenticator apps accept', () => {
    const uri = otpauthUri('JBSWY3DPEHPK3PXP', 'owner');
    expect(uri).toBe(
      'otpauth://totp/ORIGINAL%3Aowner?secret=JBSWY3DPEHPK3PXP&issuer=ORIGINAL&algorithm=SHA1&digits=6&period=30',
    );
  });
});
