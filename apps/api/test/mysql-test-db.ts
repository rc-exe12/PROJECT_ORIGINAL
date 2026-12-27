import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import mariadb from 'mariadb';
import { driverOptions, parseDatabaseUrl } from '../src/store/mysql-connection';

/** Set ORIGINAL_TEST_DATABASE_URL to run the store contract and every HTTP suite against a real MySQL database. */
export const TEST_DATABASE_URL = process.env.ORIGINAL_TEST_DATABASE_URL;

const DATA_TABLES = ['Owner', 'Setup', 'Pending', 'Ticket', 'Session', 'Item', 'AuditEvent'];

function migrationFiles(): string[] {
  const dir = resolve(process.cwd(), 'prisma/migrations');
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(dir, entry.name, 'migration.sql'))
    .sort();
}

async function connect(url: string) {
  return mariadb.createConnection({ ...driverOptions(parseDatabaseUrl(url)), multipleStatements: true });
}

/** Creates the tables from the migration files when they are missing. Safe to call repeatedly. */
export async function ensureTestSchema(url: string): Promise<void> {
  const conn = await connect(url);
  try {
    const found = await conn.query(
      "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'Owner'",
    );
    if (Number(found[0].n) === 0) {
      for (const file of migrationFiles()) await conn.query(readFileSync(file, 'utf8'));
    }
  } finally {
    await conn.end();
  }
}

/** Empties every data table and restores the lock row, so each test starts from nothing. */
export async function resetTestData(url: string): Promise<void> {
  const conn = await connect(url);
  try {
    for (const table of DATA_TABLES) await conn.query(`TRUNCATE TABLE \`${table}\``);
    await conn.query('INSERT IGNORE INTO `VaultLock` (`id`) VALUES (1)');
  } finally {
    await conn.end();
  }
}

export async function prepareTestDatabase(url: string): Promise<void> {
  await ensureTestSchema(url);
  await resetTestData(url);
}
