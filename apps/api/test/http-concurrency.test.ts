import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { post, setUpOverHttp, startHttp, wrongVerifierFor, type HttpHarness } from './http-helpers';

let h: HttpHarness;

beforeEach(async () => {
  h = await startHttp();
});

afterEach(async () => {
  await h.app.close();
});

describe('parallel requests', () => {
  it('counts parallel wrong passwords exactly: four are refused and the fifth locks the account', async () => {
    const owner = await setUpOverHttp(h);
    const wrong = await wrongVerifierFor(owner);
    // Listen once up front, so the parallel requests share one server.
    const server = h.app.getHttpServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));

    const results = await Promise.all(
      Array.from({ length: 10 }, () => post(h, '/api/auth/login', { authVerifier: wrong })),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(4);
    expect(statuses.filter((s) => s === 429)).toHaveLength(6);

    const correct = await post(h, '/api/auth/login', { authVerifier: owner.account.authVerifier });
    expect(correct.status).toBe(429);
  });
});
