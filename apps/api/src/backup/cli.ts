import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { emitKeypressEvents } from 'node:readline';
import { parseDatabaseUrl } from '../store/mysql-connection';
import { MysqlStore } from '../store/mysql-store';
import { BackupError } from './format';
import { assertPassphrase, createBackup, readBackup, restoreVault } from './vault-backup';

/** Everything the command line touches from the outside, so the commands can be tested without a terminal. */
export interface CliIo {
  readonly env: NodeJS.ProcessEnv;
  readonly defaultDataDir: string;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  /** Hidden typing in a terminal; the next line of stdin when the command was told to read from stdin. */
  readonly readPassphrase: (label: string, scripted: boolean) => Promise<string>;
  readonly now: () => number;
}

const USAGE = [
  'Usage:',
  '  backup  --out <file> [--passphrase-stdin]        write an encrypted backup of the vault database',
  '  verify  --in <file> [--passphrase-stdin]         check that a backup opens with its passphrase',
  '  restore --in <file> --yes [--passphrase-stdin]   restore into an EMPTY database (stop the API first)',
].join('\n');

interface Options {
  out?: string;
  in?: string;
  yes: boolean;
  scripted: boolean;
}

function parseOptions(args: readonly string[]): Options {
  const options: Options = { yes: false, scripted: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--out' || arg === '--in') {
      const value = args[++i];
      if (!value) throw new BackupError(`${arg} needs a file path`);
      if (arg === '--out') options.out = value;
      else options.in = value;
    } else if (arg === '--yes') {
      options.yes = true;
    } else if (arg === '--passphrase-stdin') {
      options.scripted = true;
    } else {
      throw new BackupError(`unknown option ${arg}`);
    }
  }
  return options;
}

function requireDatabase(io: CliIo): string {
  const url = io.env.ORIGINAL_DATABASE_URL;
  if (!url) {
    throw new BackupError(
      'set ORIGINAL_DATABASE_URL to the vault database first. Backups read the database, and the memory store holds nothing to back up.',
    );
  }
  parseDatabaseUrl(url);
  return url;
}

function dataDirOf(io: CliIo): string {
  return io.env.ORIGINAL_DATA_DIR ?? io.defaultDataDir;
}

/** The server key must exist already. Creating one here would produce a key the vault's data was never sealed with. */
function readRootKey(dataDir: string): Buffer {
  const file = join(dataDir, 'server-root.key');
  if (!existsSync(file)) {
    throw new BackupError(`no server key found in ${dataDir}. Run the API once with this data folder first.`);
  }
  const key = readFileSync(file);
  if (key.length !== 32) throw new BackupError('the server key file is damaged');
  return key;
}

function readBackupFile(path: string): string {
  const file = resolve(path);
  if (!existsSync(file)) throw new BackupError(`no file at ${file}`);
  return readFileSync(file, 'utf8');
}

async function askNewPassphrase(io: CliIo, scripted: boolean): Promise<string> {
  const first = await io.readPassphrase('New backup passphrase (at least 16 characters): ', scripted);
  const second = await io.readPassphrase('Repeat the passphrase: ', scripted);
  if (first !== second) throw new BackupError('the two passphrases do not match');
  assertPassphrase(first);
  return first;
}

async function backupCommand(options: Options, io: CliIo): Promise<number> {
  const url = requireDatabase(io);
  if (!options.out) throw new BackupError('give the new backup file with --out');
  const outPath = resolve(options.out);
  if (existsSync(outPath)) {
    throw new BackupError('that file already exists. Choose a new name so no backup is overwritten.');
  }
  const passphrase = await askNewPassphrase(io, options.scripted);
  const rootKey = readRootKey(dataDirOf(io));

  const store = new MysqlStore(url);
  let result;
  try {
    result = await createBackup(store, rootKey, passphrase, io.now());
  } finally {
    await store.dispose();
  }
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, result.text, { flag: 'wx', mode: 0o600 });
  io.out(`Backup written: ${outPath}`);
  io.out(`It holds ${result.items} items and ${result.audit} audit events (${statSync(outPath).size} bytes).`);
  io.out('Keep the file and its passphrase apart. Anyone with both can read the vault.');
  return 0;
}

async function verifyCommand(options: Options, io: CliIo): Promise<number> {
  if (!options.in) throw new BackupError('give the backup file with --in');
  const text = readBackupFile(options.in);
  const passphrase = await io.readPassphrase('Backup passphrase: ', options.scripted);
  const payload = await readBackup(text, passphrase);
  io.out('The backup is intact and opens with this passphrase.');
  io.out(
    `Made ${new Date(payload.exportedAt).toISOString()}: ${payload.items.length} items, ${payload.audit.length} audit events.`,
  );
  return 0;
}

async function restoreCommand(options: Options, io: CliIo): Promise<number> {
  const url = requireDatabase(io);
  if (!options.in) throw new BackupError('give the backup file with --in');
  if (!options.yes) {
    throw new BackupError('a restore writes a whole vault. Run it again with --yes once verify has passed.');
  }
  const text = readBackupFile(options.in);
  const passphrase = await io.readPassphrase('Backup passphrase: ', options.scripted);
  const payload = await readBackup(text, passphrase);

  // Stage the server key first and swap it in only after the database restore succeeds, so a failure leaves the old key in place.
  const dataDir = dataDirOf(io);
  mkdirSync(dataDir, { recursive: true });
  const incoming = join(dataDir, 'server-root.key.incoming');
  if (existsSync(incoming)) unlinkSync(incoming);
  writeFileSync(incoming, Buffer.from(payload.serverRootKey, 'base64url'), { flag: 'wx', mode: 0o600 });

  const store = new MysqlStore(url);
  let counts: { readonly items: number; readonly audit: number };
  try {
    counts = await restoreVault(store, payload);
  } catch (error) {
    unlinkSync(incoming);
    throw error;
  } finally {
    await store.dispose();
  }
  activateRootKey(dataDir, incoming);
  io.out(`Restored ${counts.items} items and ${counts.audit} audit events.`);
  io.out('Start the API with the same ORIGINAL_DATA_DIR and ORIGINAL_DATABASE_URL. Any API that was already running must be stopped first.');
  return 0;
}

/** Moves the previous server key aside rather than deleting it, then puts the restored key in its place. */
function activateRootKey(dataDir: string, incoming: string): void {
  const live = join(dataDir, 'server-root.key');
  if (existsSync(live)) renameSync(live, join(dataDir, `server-root.key.replaced-${Date.now()}`));
  renameSync(incoming, live);
}

export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  try {
    const [command, ...rest] = argv;
    const options = parseOptions(rest);
    if (command === 'backup') return await backupCommand(options, io);
    if (command === 'verify') return await verifyCommand(options, io);
    if (command === 'restore') return await restoreCommand(options, io);
    io.err(USAGE);
    return 2;
  } catch (error) {
    if (error instanceof BackupError) {
      io.err(`Error: ${error.message}`);
    } else {
      io.err(`Error: the command failed (${error instanceof Error ? error.name : 'unknown'}). Check the settings and try again.`);
    }
    return 1;
  }
}

/** Reads a passphrase from the keyboard without echoing it. Needs a real terminal. */
function readHidden(label: string): Promise<string> {
  if (!process.stdin.isTTY) {
    return Promise.reject(new BackupError('no terminal for the passphrase prompt. Use --passphrase-stdin for scripted runs.'));
  }
  process.stdout.write(label);
  return new Promise((resolveText, reject) => {
    let text = '';
    const finish = (action: () => void) => {
      process.stdin.removeListener('keypress', onKey);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write('\n');
      action();
    };
    const onKey = (chunk: string | undefined, key: { name?: string; ctrl?: boolean; meta?: boolean } | undefined) => {
      if (key?.ctrl && key.name === 'c') return finish(() => reject(new BackupError('cancelled')));
      if (key?.name === 'return' || key?.name === 'enter') return finish(() => resolveText(text));
      if (key?.name === 'backspace') {
        text = text.slice(0, -1);
        return;
      }
      if (chunk && !key?.ctrl && !key?.meta) text += chunk;
    };
    emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('keypress', onKey);
  });
}

function readAllStdin(): Promise<string> {
  return new Promise((resolveText) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk: string) => (data += chunk));
    process.stdin.on('end', () => resolveText(data));
  });
}

function realIo(): CliIo {
  let stdinLines: string[] | null = null;
  return {
    env: process.env,
    defaultDataDir: join(__dirname, '..', '..', 'secrets'),
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    now: () => Date.now(),
    readPassphrase: async (label, scripted) => {
      if (!scripted) return readHidden(label);
      if (!stdinLines) stdinLines = (await readAllStdin()).split(/\r?\n/);
      const next = stdinLines.shift();
      if (next === undefined) throw new BackupError('the passphrase was not supplied on stdin');
      return next;
    },
  };
}

// Runs only when this file is started directly, not when the tests import it.
if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
  runCli(process.argv.slice(2), realIo()).then((code) => process.exit(code));
}
