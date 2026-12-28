import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHttp, type HttpHarness } from './http-helpers';

const PAGE = '<!doctype html><html><head><script>window.__boot=1</script></head><body>ORIGINAL</body></html>';
const HOST = 'localhost:4000';
const SCRIPT_HASH = `'sha256-${createHash('sha256').update('window.__boot=1', 'utf8').digest('base64')}'`;

describe('the web app served by the API', () => {
  let dir: string;
  let h: HttpHarness;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'original-web-serve-'));
    writeFileSync(join(dir, 'index.html'), PAGE);
    mkdirSync(join(dir, '_next', 'static'), { recursive: true });
    writeFileSync(join(dir, '_next', 'static', 'app.js'), 'console.log("app")');
    h = await startHttp({ webDir: dir });
  });

  afterAll(async () => {
    await h.app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('serves the page with a policy that allows only its own inline script', async () => {
    const res = await request(h.app.getHttpServer()).get('/').set('Host', HOST);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/html/);
    expect(res.text).toBe(PAGE);
    const csp: string = res.headers['content-security-policy'];
    expect(csp).toContain(SCRIPT_HASH);
    expect(csp).toContain("'wasm-unsafe-eval'");
    expect(csp).not.toMatch(/'unsafe-eval'/);
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  });

  it('serves the same page at /index.html', async () => {
    const res = await request(h.app.getHttpServer()).get('/index.html').set('Host', HOST);
    expect(res.status).toBe(200);
    expect(res.text).toBe(PAGE);
  });

  it('serves the built assets', async () => {
    const res = await request(h.app.getHttpServer()).get('/_next/static/app.js').set('Host', HOST);
    expect(res.status).toBe(200);
    expect(res.text).toBe('console.log("app")');
  });

  it('leaves the API unchanged', async () => {
    const res = await request(h.app.getHttpServer()).get('/api/status').set('Host', HOST);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ initialized: false });
  });

  it('answers unknown paths with a 404', async () => {
    const res = await request(h.app.getHttpServer()).get('/no/such/page').set('Host', HOST);
    expect(res.status).toBe(404);
  });

  it('lets the web app origin and its 127.0.0.1 alias change data, and no other origin', async () => {
    const attempt = (origin: string) =>
      request(h.app.getHttpServer()).post('/api/auth/login').set('Host', HOST).set('Origin', origin).send({});
    expect((await attempt('http://localhost:3000')).status).not.toBe(403);
    expect((await attempt('http://127.0.0.1:3000')).status).not.toBe(403);
    const refused = await attempt('https://evil.example');
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('forbidden_origin');
  });
});

describe('without a built web app', () => {
  it('serves no page at /', async () => {
    const h = await startHttp();
    try {
      const res = await request(h.app.getHttpServer()).get('/').set('Host', HOST);
      expect(res.status).toBe(404);
    } finally {
      await h.app.close();
    }
  });
});
