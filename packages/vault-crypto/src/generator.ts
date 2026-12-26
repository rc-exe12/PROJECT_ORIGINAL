const SETS = {
  lower: 'abcdefghijkmnopqrstuvwxyz',
  upper: 'ABCDEFGHJKLMNPQRSTUVWXYZ',
  digits: '23456789',
  symbols: '!@#$%^&*-_=+?',
} as const;

type SetName = keyof typeof SETS;

export interface GeneratorOptions {
  length?: number;
  lower?: boolean;
  upper?: boolean;
  digits?: boolean;
  symbols?: boolean;
}

/** Uniform integer in [0, n) by rejection sampling, so no character is favoured by modulo bias. */
export function randomInt(n: number): number {
  if (!Number.isInteger(n) || n < 1 || n > 2 ** 32) throw new Error('invalid range');
  const limit = Math.floor(2 ** 32 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % n;
  }
}

/** Generates a password that contains at least one character from every selected set. */
export function generatePassword(options: GeneratorOptions = {}): string {
  const length = options.length ?? 24;
  if (!Number.isInteger(length) || length < 8 || length > 128) {
    throw new Error('length must be between 8 and 128');
  }
  const names = (Object.keys(SETS) as SetName[]).filter((name) => options[name] ?? true);
  if (names.length === 0) throw new Error('enable at least one character set');
  if (length < names.length) throw new Error('length is too short for the selected sets');

  const pool = names.map((name) => SETS[name]).join('');
  const chars: string[] = names.map((name) => SETS[name][randomInt(SETS[name].length)]);
  while (chars.length < length) chars.push(pool[randomInt(pool.length)]);

  // Fisher-Yates shuffle, so the guaranteed characters are not always at the front.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}
