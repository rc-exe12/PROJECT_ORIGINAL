import { makeConfig } from '../src/config';
import { OPAQUE_TOKEN, TOUCH_INTERVAL_MS, grantStepUp, hasFreshStepUp, openSession, resolveSession } from '../src/domain/sessions';
import { sha256 } from '../src/server-crypto';
import { MemoryStore } from '../src/store/memory-store';
import type { SessionRecord } from '../src/store/types';

const cfg = makeConfig({ printSetupCode: false });
const META = { ip: '127.0.0.1', userAgent: 'test-agent' };
const T0 = 1_800_000_000_000;
const MIN = 60_000;

const openAt = (store: MemoryStore, at: number) => store.transact((tx) => openSession(tx, cfg, at, META));
const resolveAt = (store: MemoryStore, at: number, token: string) =>
  store.transact((tx) => resolveSession(tx, cfg, at, token));
const allSessions = (store: MemoryStore): Promise<SessionRecord[]> => store.transact((tx) => tx.listSessions());

describe('session lifecycle', () => {
  it('stores a SHA-256 of the cookie value, never the value itself', async () => {
    const store = new MemoryStore();
    const { token } = await openAt(store, T0);
    expect(OPAQUE_TOKEN.test(token)).toBe(true);
    const records = await allSessions(store);
    expect(records).toHaveLength(1);
    expect(records[0].id).toBe(sha256(token));
    expect(JSON.stringify(records)).not.toContain(token);
  });

  it('rejects malformed and unknown tokens', async () => {
    const store = new MemoryStore();
    await openAt(store, T0);
    expect(await resolveAt(store, T0, '')).toBeNull();
    expect(await resolveAt(store, T0, 'short')).toBeNull();
    expect(await resolveAt(store, T0, 'x'.repeat(43))).toBeNull();
  });

  it('expires after the idle timeout and deletes the record', async () => {
    const store = new MemoryStore();
    const { token } = await openAt(store, T0);
    expect(await resolveAt(store, T0 + cfg.idleTimeoutSec * 1000, token)).toBeNull();
    expect(await allSessions(store)).toHaveLength(0);
  });

  it('slides the idle window forward while the session is in use', async () => {
    const store = new MemoryStore();
    const { token } = await openAt(store, T0);
    expect(await resolveAt(store, T0 + 10 * MIN, token)).not.toBeNull();
    expect(await resolveAt(store, T0 + 20 * MIN, token)).not.toBeNull();
  });

  it('does not rewrite the record on every request', async () => {
    const store = new MemoryStore();
    const { token } = await openAt(store, T0);
    const seen = await resolveAt(store, T0 + TOUCH_INTERVAL_MS - 1, token);
    expect(seen?.lastSeenAt).toBe(T0);
  });

  it('ends at the absolute lifetime even when used constantly', async () => {
    const store = new MemoryStore();
    const { token } = await openAt(store, T0);
    const end = T0 + cfg.absoluteTimeoutSec * 1000;
    for (let t = T0 + 10 * MIN; t <= end; t += 10 * MIN) {
      const alive = await resolveAt(store, t, token);
      if (t < end) expect(alive).not.toBeNull();
      else expect(alive).toBeNull();
    }
  });

  it('grants a step-up window of five minutes', async () => {
    const store = new MemoryStore();
    const { token } = await openAt(store, T0);
    const session = (await resolveAt(store, T0, token))!;
    const granted = await store.transact((tx) => grantStepUp(tx, cfg, T0, session));
    expect(hasFreshStepUp(granted, T0 + 5 * MIN - 1)).toBe(true);
    expect(hasFreshStepUp(granted, T0 + 5 * MIN)).toBe(false);
  });
});
