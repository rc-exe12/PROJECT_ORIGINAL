import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfigFromEnv } from '../src/config';
import { get, startHttp, type HttpHarness } from './http-helpers';

let dir: string | undefined;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

/** Creates placeholder files. The configuration only checks that they exist; the HTTPS tests parse real ones. */
function certificateFiles(): { cert: string; key: string } {
  dir = mkdtempSync(join(tmpdir(), 'original-tls-env-'));
  const cert = join(dir, 'cert.pem');
  const key = join(dir, 'key.pem');
  writeFileSync(cert, '-----BEGIN CERTIFICATE-----\nplaceholder\n-----END CERTIFICATE-----\n');
  writeFileSync(key, '-----BEGIN PRIVATE KEY-----\nplaceholder\n-----END PRIVATE KEY-----\n');
  return { cert, key };
}

describe('HTTPS policy from the environment', () => {
  it('uses HTTPS, the https app origin and HSTS when both certificate files exist', () => {
    const { cert, key } = certificateFiles();
    const cfg = loadConfigFromEnv({ ORIGINAL_TLS_CERT_FILE: cert, ORIGINAL_TLS_KEY_FILE: key });
    expect(cfg.tls).toEqual({ certFile: cert, keyFile: key });
    expect(cfg.hsts).toBe(true);
    expect(cfg.appOrigin).toBe('https://localhost:4000');
    expect(cfg.allowHttp).toBe(false);
  });

  it('serves plain HTTP only when ORIGINAL_ALLOW_HTTP is set', () => {
    const missing = { ORIGINAL_TLS_CERT_FILE: '/no/such/cert.pem', ORIGINAL_TLS_KEY_FILE: '/no/such/key.pem' };
    const refused = loadConfigFromEnv(missing);
    expect(refused.tls).toBeNull();
    expect(refused.allowHttp).toBe(false);
    expect(refused.hsts).toBe(false);
    expect(refused.appOrigin).toBe('http://localhost:4000');
    expect(loadConfigFromEnv({ ...missing, ORIGINAL_ALLOW_HTTP: '1' }).allowHttp).toBe(true);
  });

  it('refuses a half-installed certificate', () => {
    const { cert } = certificateFiles();
    expect(() => loadConfigFromEnv({ ORIGINAL_TLS_CERT_FILE: cert, ORIGINAL_TLS_KEY_FILE: '/no/such/key.pem' })).toThrow(
      /only one of/,
    );
  });

  it('switches HSTS off on request', () => {
    const { cert, key } = certificateFiles();
    expect(loadConfigFromEnv({ ORIGINAL_TLS_CERT_FILE: cert, ORIGINAL_TLS_KEY_FILE: key, ORIGINAL_HSTS: 'off' }).hsts).toBe(false);
  });
});

describe('Strict-Transport-Security header', () => {
  let h: HttpHarness | undefined;

  afterEach(async () => {
    await h?.app.close();
    h = undefined;
  });

  it('is sent for one year when HSTS is on', async () => {
    h = await startHttp({ hsts: true });
    expect((await get(h, '/api/status')).headers['strict-transport-security']).toBe('max-age=31536000');
  });

  it('is not sent by default', async () => {
    h = await startHttp();
    expect((await get(h, '/api/status')).headers['strict-transport-security']).toBeUndefined();
  });
});
