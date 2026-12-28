import { afterEach, describe, expect, it } from 'vitest';
import { b64uEncode, deriveRecoveryVerifier } from '@original/vault-crypto';
import { post, setUpOverHttp, startHttp, type HttpHarness } from './http-helpers';

describe('POST /api/recovery/wrapped-key', () => {
  let h: HttpHarness | undefined;

  afterEach(async () => {
    await h?.app.close();
    h = undefined;
  });

  it('gives the wrapped recovery copy only to someone who holds the recovery key', async () => {
    h = await startHttp();
    const owner = await setUpOverHttp(h);
    const stored = await h.store.transact((tx) => tx.getOwner());
    const proof = b64uEncode(await deriveRecoveryVerifier(owner.recoveryKey));
    const res = await post(h, '/api/recovery/wrapped-key', { recoveryProof: proof });
    expect(res.status).toBe(200);
    expect(res.body.wrappedVaultKeyRecovery).toEqual(stored!.wrappedVaultKeyRecovery);
    const refused = await post(h, '/api/recovery/wrapped-key', { recoveryProof: 'A'.repeat(43) });
    expect(refused.status).toBe(401);
    expect(refused.body.error.code).toBe('invalid_recovery_key');
  });
});
