/** Connection settings for the vault database. The database must run on this computer, like the API. */
export interface MysqlSettings {
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly password: string;
  readonly database: string;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

/** Reads ORIGINAL_DATABASE_URL, for example mysql://user:password@127.0.0.1:3307/original. Remote hosts are refused. */
export function parseDatabaseUrl(raw: string): MysqlSettings {
  const url = new URL(raw);
  if (url.protocol !== 'mysql:') throw new Error('the database URL must start with mysql://');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!LOOPBACK.has(host)) {
    throw new Error(`the database must run on this computer; "${host}" is not a loopback address`);
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!database) throw new Error('the database URL must name a database');
  return {
    host,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database,
  };
}

/**
 * Driver options. MySQL 8 authenticates with caching_sha2_password, and over a plain connection the client
 * fetches the server's public key to send the password safely. That is acceptable only on loopback, which
 * parseDatabaseUrl enforces.
 */
export function driverOptions(settings: MysqlSettings) {
  return {
    host: settings.host,
    port: settings.port,
    user: settings.user,
    password: settings.password,
    database: settings.database,
    allowPublicKeyRetrieval: true,
  };
}

export function adapterOptions(settings: MysqlSettings) {
  return { ...driverOptions(settings), connectionLimit: 5 };
}
