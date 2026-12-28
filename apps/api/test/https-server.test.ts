import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net, { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHttpApp } from '../src/bootstrap';
import { makeConfig } from '../src/config';
import { deriveServerKeys } from '../src/server-crypto';
import { MemoryStore } from '../src/store/memory-store';
import type { AppContext } from '../src/tokens';
import { FakeClock } from './helpers';

const HAS_OPENSSL = spawnSync('openssl', ['version']).status === 0;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

interface Reply {
  readonly status: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly body: string;
}

function httpsGet(port: number, ca: Buffer, options: https.RequestOptions = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: '127.0.0.1',
        port,
        path: '/api/status',
        method: 'GET',
        headers: { Host: `localhost:${port}` },
        ca,
        servername: 'localhost',
        ...options,
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

/** Plain HTTP sent to the HTTPS port. Resolves to 'refused' when the connection is dropped. */
function plainGet(port: number): Promise<number | 'refused'> {
  return new Promise((resolve) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: '/api/status', headers: { Host: `localhost:${port}` } },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.on('error', () => resolve('refused'));
    req.setTimeout(5000, () => {
      req.destroy();
      resolve('refused');
    });
    req.end();
  });
}

describe.skipIf(!HAS_OPENSSL)('HTTPS listener', () => {
  let app: NestExpressApplication;
  let port: number;
  let ca: Buffer;
  let dir: string;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'original-tls-'));
    const keyPath = join(dir, 'key.pem');
    const certPath = join(dir, 'cert.pem');
    const made = spawnSync(
      'openssl',
      [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath, '-out', certPath, '-days', '2',
        '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1,IP:::1',
      ],
      { encoding: 'utf8' },
    );
    if (made.status !== 0) throw new Error('openssl could not create the test certificate');
    ca = readFileSync(certPath);
    port = await freePort();
    const cfg = makeConfig({
      port,
      printSetupCode: false,
      hsts: true,
      tls: { certFile: certPath, keyFile: keyPath },
    });
    const ctx: AppContext = {
      cfg,
      clock: new FakeClock(1_800_000_000_000),
      keys: deriveServerKeys(randomBytes(32)),
      store: new MemoryStore(),
    };
    const tlsOptions = { key: readFileSync(keyPath), cert: readFileSync(certPath), minVersion: 'TLSv1.2' as const };
    app = await createHttpApp(ctx, { httpsOptions: tlsOptions });
    await app.listen(port, '127.0.0.1');
  });

  afterAll(async () => {
    await app?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('serves the API over HTTPS, with HSTS and no caching', async () => {
    const res = await httpsGet(port, ca);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ initialized: false });
    expect(res.headers['strict-transport-security']).toBe('max-age=31536000');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('does not answer plain HTTP on the HTTPS port', async () => {
    expect(await plainGet(port)).not.toBe(200);
  });

  it('refuses clients that only offer TLS 1.1', async () => {
    await expect(httpsGet(port, ca, { minVersion: 'TLSv1.1', maxVersion: 'TLSv1.1' })).rejects.toThrow();
  });
});
