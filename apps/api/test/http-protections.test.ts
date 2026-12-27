import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { get, post, startHttp, VERIFIER_SHAPE, type HttpHarness } from './http-helpers';

let h: HttpHarness;

beforeEach(async () => {
  h = await startHttp();
});

afterEach(async () => {
  await h.app.close();
});

describe('every request', () => {
  it('refuses a Host header that is not on the allowlist', async () => {
    const r = await get(h, '/api/status', { host: 'evil.example' });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('forbidden_host');
  });

  it('accepts the loopback address with the configured port', async () => {
    const r = await get(h, '/api/status', { host: '127.0.0.1:4000' });
    expect(r.status).toBe(200);
  });
});

describe('state-changing requests', () => {
  it('refuses a request that carries no Origin header', async () => {
    const r = await post(h, '/api/auth/login', { authVerifier: VERIFIER_SHAPE }, { origin: null });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('forbidden_origin');
  });

  it('refuses a request from another origin', async () => {
    const r = await post(h, '/api/auth/login', { authVerifier: VERIFIER_SHAPE }, { origin: 'https://evil.example' });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('forbidden_origin');
  });

  it('refuses a form post before it is parsed', async () => {
    const r = await post(h, '/api/auth/login', 'authVerifier=AAAA', { type: 'application/x-www-form-urlencoded' });
    expect(r.status).toBe(415);
    expect(r.body.error.code).toBe('unsupported_media_type');
  });
});

describe('request bodies', () => {
  it('rejects malformed JSON with a stable code', async () => {
    const r = await post(h, '/api/auth/login', '{"authVerifier":', { type: 'application/json' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('invalid_json');
  });

  it('rejects bodies above the configured limit', async () => {
    const r = await post(h, '/api/auth/login', { authVerifier: 'A'.repeat(300_000) });
    expect(r.status).toBe(413);
    expect(r.body.error.code).toBe('payload_too_large');
  });

  it('rejects unexpected fields without echoing their values', async () => {
    const r = await post(h, '/api/auth/login', { authVerifier: VERIFIER_SHAPE, note: 'SECRET-VALUE-123' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('invalid_request');
    expect(r.text).not.toContain('SECRET-VALUE-123');
  });

  it('checks the shape of the verifier before any password logic runs', async () => {
    const r = await post(h, '/api/auth/login', { authVerifier: 'too-short' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('invalid_request');
    expect(r.body.error.fields).toEqual(['authVerifier']);
  });
});

describe('responses', () => {
  it('answers unknown routes with a JSON error and no stack trace', async () => {
    const r = await get(h, '/api/does-not-exist');
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe('not_found');
    expect(r.text).not.toMatch(/\s+at\s+\S+\s+\(/);
  });

  it('marks every response no-store and sends the security headers', async () => {
    const r = await get(h, '/api/status');
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['content-security-policy']).toBeDefined();
    expect(r.headers['strict-transport-security']).toBeUndefined();
  });
});

describe('rate limits', () => {
  it('limits auth routes, reports Retry-After, and recovers when the window ends', async () => {
    const limited = await startHttp({ rateLimit: { auth: 3, api: 600 } });
    try {
      for (let i = 0; i < 3; i++) expect((await get(limited, '/api/auth/kdf')).status).toBe(409);
      const blocked = await get(limited, '/api/auth/kdf');
      expect(blocked.status).toBe(429);
      expect(blocked.headers['retry-after']).toBe('60');
      expect(blocked.body.error.code).toBe('rate_limited');

      limited.clock.advance(60_000);
      expect((await get(limited, '/api/auth/kdf')).status).toBe(409);
    } finally {
      await limited.app.close();
    }
  });

  it('keeps ordinary routes on their own allowance', async () => {
    const limited = await startHttp({ rateLimit: { auth: 1, api: 600 } });
    try {
      await get(limited, '/api/auth/kdf');
      for (let i = 0; i < 5; i++) expect((await get(limited, '/api/status')).status).toBe(200);
    } finally {
      await limited.app.close();
    }
  });
});
