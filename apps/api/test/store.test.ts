import { MemoryStore } from '../src/store/memory-store';
import type { ItemRecord } from '../src/store/types';

const item = (id: string, revision = 1): ItemRecord => ({
  id,
  revision,
  envelope: { v: 1, alg: 'A256GCM', iv: 'x'.repeat(16), ct: 'y'.repeat(32) },
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
});

describe('memory store transactions', () => {
  it('rolls back every write when the transaction throws', async () => {
    const store = new MemoryStore();
    await expect(
      store.transact(async (tx) => {
        await tx.putItem(item('a'));
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await store.transact((tx) => tx.getItem('a'))).toBeNull();
  });

  it('commits when the transaction returns normally', async () => {
    const store = new MemoryStore();
    await store.transact((tx) => tx.putItem(item('b')));
    expect((await store.transact((tx) => tx.getItem('b')))?.id).toBe('b');
  });

  it('serialises concurrent read-modify-write transactions so no update is lost', async () => {
    const store = new MemoryStore();
    await store.transact((tx) => tx.putItem(item('c', 1)));
    await Promise.all(
      Array.from({ length: 50 }, () =>
        store.transact(async (tx) => {
          const current = await tx.getItem('c');
          await new Promise((resolve) => setImmediate(resolve));
          await tx.putItem(item('c', current!.revision + 1));
        }),
      ),
    );
    expect((await store.transact((tx) => tx.getItem('c')))?.revision).toBe(51);
  });
});
