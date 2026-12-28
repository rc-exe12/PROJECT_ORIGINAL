import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

export interface AppConfig {
  readonly host: string;
  readonly port: number;
  /** The origin the browser uses for the web app. State-changing requests must come from it. */
  readonly appOrigin: string;
  readonly allowedHosts: readonly string[];
  /** Origins that may change data: the web app's origin, and its 127.0.0.1 alias when that origin uses localhost. */
  readonly allowedOrigins: readonly string[];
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
  /** HTTPS certificate and key files. Null means plain HTTP, which only ORIGINAL_ALLOW_HTTP=1 permits. */
  readonly tls: { readonly certFile: string; readonly keyFile: string } | null;
  /** Send Strict-Transport-Security. Only meaningful with tls set. */
  readonly hsts: boolean;
  /** Allows plain HTTP when no certificate is present. For local testing only. */
  readonly allowHttp: boolean;
  /** The built web app: index.html and its assets. Null when no web app is served. */
  readonly webDir: string | null;
}

export type ConfigInput = Partial<Omit<AppConfig, 'allowedHosts' | 'allowedOrigins'>>;

const BASE: Omit<AppConfig, 'allowedHosts' | 'allowedOrigins'> = {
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
  tls: null,
  hsts: false,
  allowHttp: false,
  webDir: null,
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
  // The browser may reach the same page through 127.0.0.1 instead of localhost, so both count as the web app.
  const origins = [origin.origin];
  if (origin.hostname === 'localhost') {
    origins.push(`${origin.protocol}//127.0.0.1${origin.port ? `:${origin.port}` : ''}`);
  }
  return {
    ...c,
    appOrigin: origin.origin,
    allowedHosts: [...hosts].map((h) => h.toLowerCase()),
    allowedOrigins: origins,
  };
}

const envSchema = z.object({
  ORIGINAL_HOST: z.string().default('127.0.0.1'),
  ORIGINAL_PORT: z.coerce.number().int().min(1024).max(65535).default(4000),
  ORIGINAL_APP_ORIGIN: z.string().optional(),
  ORIGINAL_DATA_DIR: z.string().default('./secrets'),
  ORIGINAL_DATABASE_URL: z.string().optional(),
  ORIGINAL_TLS_CERT_FILE: z.string().optional(),
  ORIGINAL_TLS_KEY_FILE: z.string().optional(),
  ORIGINAL_ALLOW_HTTP: z.enum(['0', '1']).default('0'),
  ORIGINAL_HSTS: z.enum(['on', 'off']).default('on'),
  ORIGINAL_WEB_DIR: z.string().optional(),
});

export function loadConfigFromEnv(env: NodeJS.ProcessEnv): AppConfig {
  const e = envSchema.parse(env);
  const certFile = e.ORIGINAL_TLS_CERT_FILE ?? join(__dirname, '..', 'certs', 'local-cert.pem');
  const keyFile = e.ORIGINAL_TLS_KEY_FILE ?? join(__dirname, '..', 'certs', 'local-key.pem');
  const certFound = existsSync(certFile);
  if (certFound !== existsSync(keyFile)) {
    throw new Error('found only one of the certificate and key files. Both must exist, or neither.');
  }
  const tls = certFound ? { certFile, keyFile } : null;
  const scheme = tls ? 'https' : 'http';
  return makeConfig({
    host: e.ORIGINAL_HOST,
    port: e.ORIGINAL_PORT,
    // The API serves the web app itself, so the browser's origin is the API's own address.
    appOrigin: e.ORIGINAL_APP_ORIGIN ?? `${scheme}://localhost:${e.ORIGINAL_PORT}`,
    dataDir: e.ORIGINAL_DATA_DIR,
    databaseUrl: e.ORIGINAL_DATABASE_URL ?? null,
    tls,
    hsts: tls !== null && e.ORIGINAL_HSTS === 'on',
    allowHttp: e.ORIGINAL_ALLOW_HTTP === '1',
    // apps/web/out sits beside apps/api, whichever folder the command runs from.
    webDir: e.ORIGINAL_WEB_DIR ?? join(__dirname, '..', '..', 'web', 'out'),
  });
}
