import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryStore } from '../src/store/memory-store';
import { MysqlStore } from '../src/store/mysql-store';
import type {
  AuditEvent,
  ItemRecord,
  OwnerRecord,
  PendingRecord,
  SessionRecord,
  SetupRecord,
  TicketRecord,
  VaultStore,
} from '../src/store/types';
import { TEST_DATABASE_URL, prepareTestDatabase } from './mysql-test-db';

/**
 * The contract every vault store must meet. The memory store always runs. The MySQL store runs when
 * ORIGINAL_TEST_DATABASE_URL is set, so the same expectations hold for both.
 */
interface Kit {
  readonly name: string;
  readonly durable: boolean;
  open(): Promise<VaultStore>;
}

const kits: Kit[] = [{ name: 'memory', durable: false, open: async () => new MemoryStore() }];
if (TEST_DATABASE_URL) {
  const url = TEST_DATABASE_URL;
  kits.push({
    name: 'mysql',
    durable: true,
    open: async () => {
      await prepareTestDatabase(url);
      return new MysqlStore(url);
    },
  });
}

const NOW = 1_800_000_000_000;

const OWNER: OwnerRecord = {
  createdAt: NOW,
  kdf: { alg: 'argon2id', v: 1, m: 19456, t: 2, p: 1, salt: 'c2FsdHNhbHRzYWx0c2FsdA' },
  authHash: 'a'.repeat(43),
  recoveryHash: 'b'.repeat(43),
  wrappedVaultKey: { v: 1, alg: 'A256GCM', iv: 'i'.repeat(16), ct: 'c'.repeat(64) },
  wrappedVaultKeyRecovery: { v: 1, alg: 'A256GCM', iv: 'j'.repeat(16), ct: 'd'.repeat(64) },
  totpSealed: 'sealed-totp-secret',
  totpLastStep: 5,
  failedAttempts: 0,
  lockedUntil: 0,
};

const item = (id: string, revision = 1): ItemRecord => ({
  id,
  revision,
  envelope: { v: 1, alg: 'A256GCM', iv: 'i'.repeat(16), ct: 'e'.repeat(48) },
  createdAt: NOW,
  updatedAt: NOW,
  deletedAt: null,
});

const session = (id: string, idleExpiresAt = NOW + 900_000): SessionRecord => ({
  id,
  createdAt: NOW,
  lastSeenAt: NOW,
  idleExpiresAt,
  absoluteExpiresAt: NOW + 43_200_000,
  stepUpUntil: 0,
  ip: '127.0.0.1',
  userAgent: 'contract-test',
});

const audit = (n: number): AuditEvent => ({
  at: NOW + n,
  type: 'contract.test',
  ip: '127.0.0.1',
  userAgent: 'contract-test',
  detail: `n=${n}`,
});

for (const kit of kits) {
  describe(`store contract: ${kit.name}`, () => {
    let store: VaultStore;

    beforeEach(async () => {
      store = await kit.open();
    });

    afterEach(async () => {
      await store.dispose?.().catch(() => undefined);
    });

    it('rolls back every write when the transaction throws', async () => {
      await expect(
        store.transact(async (tx) => {
          await tx.putItem(item('rollback-me'));
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      expect(await store.transact((tx) => tx.getItem('rollback-me'))).toBeNull();
    });

    it('commits when the transaction returns normally', async () => {
      await store.transact((tx) => tx.putItem(item('keep-me')));
      expect((await store.transact((tx) => tx.getItem('keep-me')))?.id).toBe('keep-me');
    });

    it('serialises concurrent read-modify-write transactions so no update is lost', async () => {
      await store.transact((tx) => tx.putItem(item('counter', 1)));
      await Promise.all(
        Array.from({ length: 50 }, () =>
          store.transact(async (tx) => {
            const current = await tx.getItem('counter');
            await new Promise((resolve) => setImmediate(resolve));
            await tx.putItem({ ...current!, revision: current!.revision + 1 });
          }),
        ),
      );
      expect((await store.transact((tx) => tx.getItem('counter')))?.revision).toBe(51);
    });

    it('counts parallel wrong guesses exactly once each', async () => {
      await store.transact((tx) => tx.putOwner({ ...OWNER }));
      await Promise.all(
        Array.from({ length: 20 }, () =>
          store.transact(async (tx) => {
            const owner = (await tx.getOwner())!;
            await new Promise((resolve) => setImmediate(resolve));
            await tx.putOwner({ ...owner, failedAttempts: owner.failedAttempts + 1 });
          }),
        ),
      );
      expect((await store.transact((tx) => tx.getOwner()))?.failedAttempts).toBe(20);
    });

    it('keeps the owner record exactly as written, including its encrypted fields', async () => {
      await store.transact((tx) => tx.putOwner(OWNER));
      expect(await store.transact((tx) => tx.getOwner())).toEqual(OWNER);
    });

    it('stores, reads and removes sessions by id and in bulk', async () => {
      await store.transact(async (tx) => {
        await tx.putSession(session('session-one'));
        await tx.putSession(session('session-two'));
      });
      expect((await store.transact((tx) => tx.getSession('session-one')))?.ip).toBe('127.0.0.1');
      await store.transact((tx) => tx.deleteSession('session-one'));
      expect((await store.transact((tx) => tx.listSessions())).map((s) => s.id)).toEqual(['session-two']);
      expect(await store.transact((tx) => tx.deleteAllSessions())).toBe(1);
      expect(await store.transact((tx) => tx.listSessions())).toHaveLength(0);
    });

    it('stores items with envelopes, revisions and deletion markers', async () => {
      await store.transact((tx) => tx.putItem(item('item-a', 1)));
      const updated: ItemRecord = { ...item('item-a', 2), updatedAt: NOW + 5, deletedAt: NOW + 5 };
      await store.transact((tx) => tx.putItem(updated));
      expect(await store.transact((tx) => tx.getItem('item-a'))).toEqual(updated);
      expect(await store.transact((tx) => tx.countItems())).toBe(1);
    });

    it('returns audit events newest first', async () => {
      await store.transact(async (tx) => {
        for (let n = 1; n <= 3; n++) await tx.appendAudit(audit(n));
      });
      const latest = await store.transact((tx) => tx.listAudit(2));
      expect(latest.map((event) => event.detail)).toEqual(['n=3', 'n=2']);
    });

    it('keeps setup, enrolment and ticket records until they are removed', async () => {
      const setup: SetupRecord = { hash: 'h'.repeat(43), expiresAt: NOW + 1000, attempts: 0 };
      const pending: PendingRecord = {
        id: 'enrolment-1',
        purpose: 'recovery',
        sessionId: null,
        totpSealed: 'sealed',
        draft: '{"kdf":{}}',
        attempts: 0,
        expiresAt: NOW + 1000,
      };
      const ticket: TicketRecord = { id: 'ticket-1', expiresAt: NOW + 1000, attempts: 0 };
      await store.transact(async (tx) => {
        await tx.putSetup(setup);
        await tx.putPending(pending);
        await tx.putTicket(ticket);
      });
      expect(await store.transact((tx) => tx.getSetup())).toEqual(setup);
      expect(await store.transact((tx) => tx.getPending('enrolment-1'))).toEqual(pending);
      expect(await store.transact((tx) => tx.getTicket('ticket-1'))).toEqual(ticket);
      await store.transact(async (tx) => {
        await tx.deleteSetup();
        await tx.deletePending('enrolment-1');
        await tx.deleteTicket('ticket-1');
      });
      expect(await store.transact((tx) => tx.getSetup())).toBeNull();
      expect(await store.transact((tx) => tx.getPending('enrolment-1'))).toBeNull();
      expect(await store.transact((tx) => tx.getTicket('ticket-1'))).toBeNull();
    });

    it('removes expired tickets, enrolments and sessions when pruned', async () => {
      await store.transact(async (tx) => {
        await tx.putTicket({ id: 'old-ticket', expiresAt: 500, attempts: 0 });
        await tx.putTicket({ id: 'new-ticket', expiresAt: 5000, attempts: 0 });
        await tx.putSession(session('old-session', 500));
        await tx.putSession(session('new-session', 5000));
        await tx.pruneExpired(1000);
      });
      expect(await store.transact((tx) => tx.getTicket('old-ticket'))).toBeNull();
      expect(await store.transact((tx) => tx.getTicket('new-ticket'))).not.toBeNull();
      expect((await store.transact((tx) => tx.listSessions())).map((s) => s.id)).toEqual(['new-session']);
    });

    if (kit.durable) {
      it('keeps data when a new connection opens, as after a restart', async () => {
        await store.transact((tx) => tx.putOwner(OWNER));
        await store.dispose?.();
        const reopened = new MysqlStore(TEST_DATABASE_URL!);
        try {
          expect(await reopened.transact((tx) => tx.getOwner())).toEqual(OWNER);
        } finally {
          await reopened.dispose?.();
        }
      });

      it('keeps ids case-sensitive', async () => {
        await store.transact(async (tx) => {
          await tx.putItem(item('AbCdEfGh', 1));
          await tx.putItem(item('abcdefgh', 2));
        });
        expect(await store.transact((tx) => tx.countItems())).toBe(2);
        expect((await store.transact((tx) => tx.getItem('AbCdEfGh')))?.revision).toBe(1);
      });
    }
  });
}
