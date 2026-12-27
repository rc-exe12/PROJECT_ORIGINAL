import { z } from 'zod';

export interface AppConfig {
  readonly host: string;
  readonly port: number;
  readonly appOrigin: string;
  readonly allowedHosts: readonly string[];
  readonly dataDir: string;
  /** mysql://user:password@127.0.0.1:port/database, or null to keep data in memory. */
  readonly databaseUrl: string | null;
  readonly bodyLimit: string;
  readonly idleTimeoutSec: number;
  readonly absoluteTimeoutSec: number;
  readonly stepUpSec: number;
  readonly ticketSec: number;
  readonly setupCodeSec: number;
  readonly enrollmentSec: number;
  readonly printSetupCode: boolean;
  readonly lockout: { readonly threshold: number; readonly baseSec: number; readonly maxSec: number };
  readonly rateLimit: { readonly auth: number; readonly api: number };
  readonly rateWindowSec: number;
}

export type ConfigInput = Partial<Omit<AppConfig, 'allowedHosts'>>;

const BASE: Omit<AppConfig, 'allowedHosts'> = {
  host: '127.0.0.1',
  port: 4000,
  appOrigin: 'http://localhost:3000',
  dataDir: './secrets',
  databaseUrl: null,
  bodyLimit: '256kb',
  idleTimeoutSec: 15 * 60,
  absoluteTimeoutSec: 12 * 60 * 60,
  stepUpSec: 5 * 60,
  ticketSec: 2 * 60,
  setupCodeSec: 30 * 60,
  enrollmentSec: 10 * 60,
  printSetupCode: true,
  lockout: { threshold: 5, baseSec: 30, maxSec: 15 * 60 },
  rateLimit: { auth: 30, api: 600 },
  rateWindowSec: 60,
};

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

/** Validates configuration. The API refuses to start on any non-loopback address. */
export function makeConfig(input: ConfigInput = {}): AppConfig {
  const c = { ...BASE, ...input };
  if (!LOOPBACK.has(c.host)) {
    throw new Error(`ORIGINAL_HOST must be a loopback address, got "${c.host}"`);
  }
  const origin = new URL(c.appOrigin);
  if (origin.protocol !== 'http:' && origin.protocol !== 'https:') {
    throw new Error('ORIGINAL_APP_ORIGIN must use http or https');
  }
  if (origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('ORIGINAL_APP_ORIGIN must be an origin without a path');
  }
  // Host header allowlist: blocks DNS-rebinding attacks against the loopback API.
  const hosts = new Set([origin.host, `127.0.0.1:${c.port}`, `localhost:${c.port}`, `[::1]:${c.port}`]);
  return { ...c, appOrigin: origin.origin, allowedHosts: [...hosts].map((h) => h.toLowerCase()) };
}

const envSchema = z.object({
  ORIGINAL_HOST: z.string().default('127.0.0.1'),
  ORIGINAL_PORT: z.coerce.number().int().min(1024).max(65535).default(4000),
  ORIGINAL_APP_ORIGIN: z.string().default('http://localhost:3000'),
  ORIGINAL_DATA_DIR: z.string().default('./secrets'),
  ORIGINAL_DATABASE_URL: z.string().optional(),
});

export function loadConfigFromEnv(env: NodeJS.ProcessEnv): AppConfig {
  const e = envSchema.parse(env);
  return makeConfig({
    host: e.ORIGINAL_HOST,
    port: e.ORIGINAL_PORT,
    appOrigin: e.ORIGINAL_APP_ORIGIN,
    dataDir: e.ORIGINAL_DATA_DIR,
    databaseUrl: e.ORIGINAL_DATABASE_URL ?? null,
  });
}
