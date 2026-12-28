import { afterEach, describe, expect, it } from 'vitest';
import { get, setUpOverHttp, startHttp, type HttpHarness } from './http-helpers';

describe('GET /api/account/key', () => {
  let h: HttpHarness | undefined;

  afterEach(async () => {
    await h?.app.close();
    h = undefined;
  });

  it('gives the wrapped vault key to a signed-in browser, and to nobody else', async () => {
    h = await startHttp();
    const owner = await setUpOverHttp(h);
    const stored = await h.store.transact((tx) => tx.getOwner());
    const res = await get(h, '/api/account/key', { cookie: owner.cookie });
    expect(res.status).toBe(200);
    expect(res.body.wrappedVaultKey).toEqual(stored!.wrappedVaultKey);
    expect((await get(h, '/api/account/key')).status).toBe(401);
  });
});
