import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCli, type CliIo } from '../src/backup/cli';
import { MysqlStore } from '../src/store/mysql-store';
import type { OwnerRecord } from '../src/store/types';
import { prepareTestDatabase, resetTestData, TEST_DATABASE_URL } from './mysql-test-db';

const PASS = 'five random words are plenty here';
const ROOT = randomBytes(32);

const OWNER: OwnerRecord = {
  createdAt: 1_800_000_000_000,
  kdf: { alg: 'argon2id', v: 1, m: 19456, t: 2, p: 1, salt: 'c2FsdHNhbHRzYWx0c2FsdA' },
  authHash: 'a'.repeat(43),
  recoveryHash: 'b'.repeat(43),
  wrappedVaultKey: { v: 1, alg: 'A256GCM', iv: 'i'.repeat(16), ct: 'c'.repeat(64) },
  wrappedVaultKeyRecovery: { v: 1, alg: 'A256GCM', iv: 'j'.repeat(16), ct: 'd'.repeat(64) },
  totpSealed: 'sealed-totp-secret',
  totpLastStep: 5,
  failedAttempts: 0,
  lockedUntil: 0,
};

/** The command line with its terminal replaced by a list of passphrases in the order they are asked for. */
function io(env: Record<string, string>, passphrases: string[], out: string[], err: string[]): CliIo {
  const queue = [...passphrases];
  return {
    env,
    defaultDataDir: join(tmpdir(), 'original-unused-data-dir'),
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    now: () => 1_800_000_000_000,
    readPassphrase: async () => queue.shift() ?? '',
  };
}

describe.skipIf(!TEST_DATABASE_URL)('backup command line on MySQL', () => {
  let url: string;
  let dir: string;

  beforeEach(async () => {
    url = TEST_DATABASE_URL!;
    await prepareTestDatabase(url);
    dir = mkdtempSync(join(tmpdir(), 'original-cli-'));
    writeFileSync(join(dir, 'server-root.key'), ROOT);
    const store = new MysqlStore(url);
    await store.transact((tx) => tx.putOwner(OWNER));
    await store.dispose();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const env = () => ({ ORIGINAL_DATABASE_URL: url, ORIGINAL_DATA_DIR: dir });

  it('writes a backup that verifies with its passphrase', async () => {
    const file = join(dir, 'backups', 'vault.originalbackup');
    const out: string[] = [];
    const err: string[] = [];
    expect(await runCli(['backup', '--out', file, '--passphrase-stdin'], io(env(), [PASS, PASS], out, err))).toBe(0);
    expect(existsSync(file)).toBe(true);
    expect(out.join('\n')).toContain('Backup written');
    expect(err).toEqual([]);
    expect(await runCli(['verify', '--in', file, '--passphrase-stdin'], io(env(), [PASS], out, err))).toBe(0);
    expect(out.join('\n')).toContain('opens with this passphrase');
  });

  it('will not overwrite an existing backup', async () => {
    const file = join(dir, 'vault.originalbackup');
    writeFileSync(file, 'keep me');
    const err: string[] = [];
    expect(await runCli(['backup', '--out', file, '--passphrase-stdin'], io(env(), [PASS, PASS], [], err))).toBe(1);
    expect(err.join('\n')).toMatch(/already exists/);
    expect(readFileSync(file, 'utf8')).toBe('keep me');
  });

  it('refuses a backup when the two passphrases differ', async () => {
    const err: string[] = [];
    const file = join(dir, 'vault.originalbackup');
    expect(await runCli(['backup', '--out', file, '--passphrase-stdin'], io(env(), [PASS, 'something else entirely'], [], err))).toBe(1);
    expect(err.join('\n')).toMatch(/do not match/);
    expect(existsSync(file)).toBe(false);
  });

  it('refuses a restore without --yes', async () => {
    const err: string[] = [];
    expect(await runCli(['restore', '--in', join(dir, 'missing.originalbackup'), '--passphrase-stdin'], io(env(), [PASS], [], err))).toBe(1);
    expect(err.join('\n')).toMatch(/--yes/);
  });

  it('reports a missing database address before touching anything', async () => {
    const err: string[] = [];
    const file = join(dir, 'vault.originalbackup');
    expect(await runCli(['backup', '--out', file, '--passphrase-stdin'], io({ ORIGINAL_DATA_DIR: dir }, [PASS, PASS], [], err))).toBe(1);
    expect(err.join('\n')).toMatch(/ORIGINAL_DATABASE_URL/);
    expect(existsSync(file)).toBe(false);
  });

  it('refuses a wrong passphrase at verify time', async () => {
    const file = join(dir, 'vault.originalbackup');
    expect(await runCli(['backup', '--out', file, '--passphrase-stdin'], io(env(), [PASS, PASS], [], []))).toBe(0);
    const err: string[] = [];
    expect(await runCli(['verify', '--in', file, '--passphrase-stdin'], io(env(), ['a wrong passphrase, long enough'], [], err))).toBe(1);
    expect(err.join('\n')).toMatch(/passphrase is wrong/);
  });

  it('restores into an empty database and keeps any previous server key aside', async () => {
    const file = join(dir, 'vault.originalbackup');
    expect(await runCli(['backup', '--out', file, '--passphrase-stdin'], io(env(), [PASS, PASS], [], []))).toBe(0);
    await resetTestData(url);

    const restoreDir = mkdtempSync(join(tmpdir(), 'original-restore-'));
    try {
      writeFileSync(join(restoreDir, 'server-root.key'), randomBytes(32));
      const restoreEnv = { ORIGINAL_DATABASE_URL: url, ORIGINAL_DATA_DIR: restoreDir };
      const out: string[] = [];
      expect(await runCli(['restore', '--in', file, '--passphrase-stdin', '--yes'], io(restoreEnv, [PASS], out, []))).toBe(0);
      expect(out.join('\n')).toContain('Restored 0 items');
      expect(readFileSync(join(restoreDir, 'server-root.key')).equals(ROOT)).toBe(true);
      expect(readdirSync(restoreDir).some((name) => name.startsWith('server-root.key.replaced-'))).toBe(true);

      // The database now holds a vault, so a second restore must change nothing.
      const err: string[] = [];
      expect(await runCli(['restore', '--in', file, '--passphrase-stdin', '--yes'], io(restoreEnv, [PASS], [], err))).toBe(1);
      expect(err.join('\n')).toMatch(/already holds a vault/);
      expect(readFileSync(join(restoreDir, 'server-root.key')).equals(ROOT)).toBe(true);
      expect(existsSync(join(restoreDir, 'server-root.key.incoming'))).toBe(false);
    } finally {
      rmSync(restoreDir, { recursive: true, force: true });
    }
  });
});
