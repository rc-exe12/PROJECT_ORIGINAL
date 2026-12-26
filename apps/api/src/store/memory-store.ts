import type {
  AuditEvent,
  ItemRecord,
  OwnerRecord,
  PendingRecord,
  SessionRecord,
  SetupRecord,
  TicketRecord,
  VaultStore,
  VaultTx,
} from './types';

const AUDIT_CAP = 1000;

interface State {
  owner: OwnerRecord | null;
  setup: SetupRecord | null;
  pending: Map<string, PendingRecord>;
  tickets: Map<string, TicketRecord>;
  sessions: Map<string, SessionRecord>;
  items: Map<string, ItemRecord>;
  audit: AuditEvent[];
}

const emptyState = (): State => ({
  owner: null,
  setup: null,
  pending: new Map(),
  tickets: new Map(),
  sessions: new Map(),
  items: new Map(),
  audit: [],
});

/** Copies the containers, not the records. Records are never mutated in place, so sharing them is safe. */
const cloneState = (s: State): State => ({
  owner: s.owner,
  setup: s.setup,
  pending: new Map(s.pending),
  tickets: new Map(s.tickets),
  sessions: new Map(s.sessions),
  items: new Map(s.items),
  audit: s.audit,
});

class MemoryTx implements VaultTx {
  constructor(private readonly s: State) {}

  async getOwner(): Promise<OwnerRecord | null> {
    return this.s.owner;
  }
  async putOwner(owner: OwnerRecord): Promise<void> {
    this.s.owner = owner;
  }
  async getSetup(): Promise<SetupRecord | null> {
    return this.s.setup;
  }
  async putSetup(setup: SetupRecord): Promise<void> {
    this.s.setup = setup;
  }
  async deleteSetup(): Promise<void> {
    this.s.setup = null;
  }
  async getPending(id: string): Promise<PendingRecord | null> {
    return this.s.pending.get(id) ?? null;
  }
  async putPending(pending: PendingRecord): Promise<void> {
    this.s.pending.set(pending.id, pending);
  }
  async deletePending(id: string): Promise<void> {
    this.s.pending.delete(id);
  }
  async getTicket(id: string): Promise<TicketRecord | null> {
    return this.s.tickets.get(id) ?? null;
  }
  async putTicket(ticket: TicketRecord): Promise<void> {
    this.s.tickets.set(ticket.id, ticket);
  }
  async deleteTicket(id: string): Promise<void> {
    this.s.tickets.delete(id);
  }
  async getSession(id: string): Promise<SessionRecord | null> {
    return this.s.sessions.get(id) ?? null;
  }
  async listSessions(): Promise<SessionRecord[]> {
    return [...this.s.sessions.values()];
  }
  async putSession(session: SessionRecord): Promise<void> {
    this.s.sessions.set(session.id, session);
  }
  async deleteSession(id: string): Promise<void> {
    this.s.sessions.delete(id);
  }
  async deleteAllSessions(): Promise<number> {
    const removed = this.s.sessions.size;
    this.s.sessions.clear();
    return removed;
  }
  async getItem(id: string): Promise<ItemRecord | null> {
    return this.s.items.get(id) ?? null;
  }
  async listItems(): Promise<ItemRecord[]> {
    return [...this.s.items.values()];
  }
  async putItem(item: ItemRecord): Promise<void> {
    this.s.items.set(item.id, item);
  }
  async deleteItem(id: string): Promise<void> {
    this.s.items.delete(id);
  }
  async countItems(): Promise<number> {
    return this.s.items.size;
  }
  async appendAudit(event: AuditEvent): Promise<void> {
    this.s.audit = [...this.s.audit.slice(-(AUDIT_CAP - 1)), event];
  }
  async listAudit(limit: number): Promise<AuditEvent[]> {
    return this.s.audit.slice(-limit).reverse();
  }
  async pruneExpired(nowMs: number): Promise<void> {
    for (const [k, t] of this.s.tickets) if (t.expiresAt <= nowMs) this.s.tickets.delete(k);
    for (const [k, p] of this.s.pending) if (p.expiresAt <= nowMs) this.s.pending.delete(k);
    for (const [k, x] of this.s.sessions) {
      if (x.idleExpiresAt <= nowMs || x.absoluteExpiresAt <= nowMs) this.s.sessions.delete(k);
    }
  }
}

/**
 * In-process store used until the MySQL adapter lands in part 3. Data lives only in memory.
 * Transactions are serialised and copy-on-write, so a thrown error leaves no partial writes.
 */
export class MemoryStore implements VaultStore {
  private state: State = emptyState();
  private queue: Promise<unknown> = Promise.resolve();

  transact<T>(fn: (tx: VaultTx) => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const draft = cloneState(this.state);
      const result = await fn(new MemoryTx(draft));
      this.state = draft;
      return result;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}
