import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { AccountPayload } from '@original/vault-crypto';
import request from 'supertest';
import { createHttpApp } from '../src/bootstrap';
import { makeConfig, type ConfigInput } from '../src/config';
import { rotateSetupCode } from '../src/domain/auth';
import { SESSION_COOKIE } from '../src/http/cookies';
import { deriveServerKeys } from '../src/server-crypto';
import { MemoryStore } from '../src/store/memory-store';
import type { AppContext } from '../src/tokens';
import { fromBase32, hotp, totpStep } from '../src/totp';
import { FakeClock, WRONG, clientAccount, verifierFor } from './helpers';
import { MysqlStore } from '../src/store/mysql-store';
import type { VaultStore } from '../src/store/types';
import { TEST_DATABASE_URL, prepareTestDatabase } from './mysql-test-db';

export const HOST = 'localhost:4000';
export const ORIGIN = 'http://localhost:3000';
/** Shaped like a real verifier (43 base64url characters) but not derived from any password. */
export const VERIFIER_SHAPE = 'A'.repeat(43);

export interface HttpResult {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: any;
  readonly text: string;
}

export interface HttpHarness {
  readonly ctx: AppContext;
  readonly clock: FakeClock;
  readonly app: NestExpressApplication;
  readonly rootKey: Buffer;
  readonly store: VaultStore;
}

export interface StartOptions {
  /** The server key to use. Random by default; the restore drill passes the key from its backup. */
  readonly rootKey?: Buffer;
  /** The store to use. The memory store by default, or MySQL when ORIGINAL_TEST_DATABASE_URL is set. */
  readonly store?: VaultStore;
  readonly clock?: FakeClock;
}

export interface SendOptions {
  readonly cookie?: string;
  /** Pass null to send no Origin header at all. */
  readonly origin?: string | null;
  readonly host?: string;
  readonly type?: string;
}

export interface Owner {
  readonly account: AccountPayload;
  readonly recoveryKey: string;
  readonly vaultKey: Uint8Array;
  readonly secret: Buffer;
  readonly cookie: string;
  readonly setupResult: HttpResult;
}

/** Builds the full HTTP application with a fake clock and an empty store. */
export async function startHttp(overrides: ConfigInput = {}, options: StartOptions = {}): Promise<HttpHarness> {
  const clock = options.clock ?? new FakeClock(1_800_000_000_000);
  const cfg = makeConfig({ printSetupCode: false, ...overrides });
  const rootKey = options.rootKey ?? randomBytes(32);
  const store: VaultStore =
    options.store ?? (TEST_DATABASE_URL ? await openTestMysql(TEST_DATABASE_URL) : new MemoryStore());
  const ctx: AppContext = { cfg, clock, keys: deriveServerKeys(rootKey), store };
  const app = await createHttpApp(ctx);
  await app.init();
  // Closing the app also releases its database connections.
  const close = app.close.bind(app);
  app.close = async () => {
    await close();
    await store.dispose?.();
  };
  return { ctx, clock, app, rootKey, store };
}

async function openTestMysql(url: string): Promise<VaultStore> {
  await prepareTestDatabase(url);
  return new MysqlStore(url);
}

function prepare(h: HttpHarness, method: 'get' | 'post' | 'put', path: string, opts: SendOptions) {
  const server = h.app.getHttpServer();
  let t = method === 'get' ? request(server).get(path) : method === 'put' ? request(server).put(path) : request(server).post(path);
  t = t.set('Host', opts.host ?? HOST);
  if (opts.origin !== null) t = t.set('Origin', opts.origin ?? ORIGIN);
  if (opts.cookie) t = t.set('Cookie', opts.cookie);
  if (opts.type) t = t.type(opts.type);
  return t;
}

async function run(pending: PromiseLike<any>): Promise<HttpResult> {
  const res: any = await pending;
  return { status: res.status, headers: res.headers, body: res.body, text: res.text ?? '' };
}

export function get(h: HttpHarness, path: string, opts: SendOptions = {}): Promise<HttpResult> {
  return run(prepare(h, 'get', path, opts));
}

export function post(h: HttpHarness, path: string, body?: string | object, opts: SendOptions = {}): Promise<HttpResult> {
  const t = prepare(h, 'post', path, opts);
  return run(body === undefined ? t : t.send(body));
}

export function put(h: HttpHarness, path: string, body: string | object, opts: SendOptions = {}): Promise<HttpResult> {
  return run(prepare(h, 'put', path, opts).send(body));
}

/** The full Set-Cookie header for the session cookie, so tests can check its attributes. */
export function setCookieOf(result: HttpResult): string {
  const values = ([] as string[]).concat(result.headers['set-cookie'] ?? []);
  const found = values.find((value) => value.startsWith(`${SESSION_COOKIE}=`));
  if (!found) throw new Error('the response did not set the session cookie');
  return found;
}

/** Just the name=value pair, which is what a browser sends back. */
export function cookiePairOf(result: HttpResult): string {
  return setCookieOf(result).split(';')[0];
}

export function codeAt(clock: FakeClock, secret: Buffer): string {
  return hotp(secret, totpStep(clock.now()));
}

/** First-run setup over HTTP, using the real client crypto. The setup code comes from the context, as the entry point would print it. */
export async function setUpOverHttp(h: HttpHarness): Promise<Owner> {
  const { account, recoveryKey, vaultKey } = await clientAccount();
  const code = await rotateSetupCode(h.ctx);
  if (!code) throw new Error('no setup code was issued');
  const begin = await post(h, '/api/setup/begin', { setupCode: code, account });
  if (begin.status !== 200) throw new Error(`setup begin returned ${begin.status}`);
  const secret = fromBase32(begin.body.secret);
  const done = await post(h, '/api/setup/complete', {
    enrollmentId: begin.body.enrollmentId,
    code: codeAt(h.clock, secret),
  });
  if (done.status !== 200) throw new Error(`setup complete returned ${done.status}`);
  return { account, recoveryKey, vaultKey, secret, cookie: cookiePairOf(done), setupResult: done };
}

/** Password, then the authenticator code, over HTTP. Moves the clock one step first so the code is new. */
export async function signInOverHttp(h: HttpHarness, owner: Pick<Owner, 'account' | 'secret'>): Promise<string> {
  h.clock.advance(30_000);
  const first = await post(h, '/api/auth/login', { authVerifier: owner.account.authVerifier });
  if (first.body?.status !== 'mfa_required') throw new Error(`login returned ${first.status}`);
  const second = await post(h, '/api/auth/mfa', { ticket: first.body.ticket, code: codeAt(h.clock, owner.secret) });
  if (second.status !== 200) throw new Error(`mfa returned ${second.status}`);
  return cookiePairOf(second);
}

export function wrongVerifierFor(owner: Pick<Owner, 'account'>): Promise<string> {
  return verifierFor(WRONG, owner.account.kdf);
}
