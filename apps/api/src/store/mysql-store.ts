import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { envelopeSchema, kdfSchema, type Envelope, type KdfParams } from '@original/vault-crypto';
import { PrismaClient, type Prisma } from './prisma/generated/client';
import { adapterOptions, parseDatabaseUrl } from './mysql-connection';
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

// Timestamps are stored as BIGINT milliseconds. Values stay far below 2^53, so Number() is exact.
const big = (value: number): bigint => BigInt(value);
const num = (value: bigint): number => Number(value);
const json = (value: unknown): Prisma.InputJsonValue => value as Prisma.InputJsonValue;

function ownerData(owner: OwnerRecord) {
  return {
    createdAt: big(owner.createdAt),
    kdf: json(owner.kdf),
    authHash: owner.authHash,
    recoveryHash: owner.recoveryHash,
    wrappedVaultKey: json(owner.wrappedVaultKey),
    wrappedVaultKeyRecovery: json(owner.wrappedVaultKeyRecovery),
    totpSealed: owner.totpSealed,
    totpLastStep: owner.totpLastStep,
    failedAttempts: owner.failedAttempts,
    lockedUntil: big(owner.lockedUntil),
  };
}

/** Rows read back are checked with the same schemas the API uses, so corrupted data fails loudly. */
function ownerFrom(row: Prisma.OwnerModel): OwnerRecord {
  return {
    createdAt: num(row.createdAt),
    kdf: kdfSchema.parse(row.kdf) as KdfParams,
    authHash: row.authHash,
    recoveryHash: row.recoveryHash,
    wrappedVaultKey: envelopeSchema.parse(row.wrappedVaultKey) as Envelope,
    wrappedVaultKeyRecovery: envelopeSchema.parse(row.wrappedVaultKeyRecovery) as Envelope,
    totpSealed: row.totpSealed,
    totpLastStep: row.totpLastStep,
    failedAttempts: row.failedAttempts,
    lockedUntil: num(row.lockedUntil),
  };
}

function pendingData(p: PendingRecord) {
  return {
    purpose: p.purpose,
    sessionId: p.sessionId,
    totpSealed: p.totpSealed,
    draft: p.draft,
    attempts: p.attempts,
    expiresAt: big(p.expiresAt),
  };
}

function pendingFrom(row: Prisma.PendingModel): PendingRecord {
  return {
    id: row.id,
    purpose: row.purpose as PendingRecord['purpose'],
    sessionId: row.sessionId,
    totpSealed: row.totpSealed,
    draft: row.draft,
    attempts: row.attempts,
    expiresAt: num(row.expiresAt),
  };
}

function sessionData(s: SessionRecord) {
  return {
    createdAt: big(s.createdAt),
    lastSeenAt: big(s.lastSeenAt),
    idleExpiresAt: big(s.idleExpiresAt),
    absoluteExpiresAt: big(s.absoluteExpiresAt),
    stepUpUntil: big(s.stepUpUntil),
    ip: s.ip,
    userAgent: s.userAgent,
  };
}

function sessionFrom(row: Prisma.SessionModel): SessionRecord {
  return {
    id: row.id,
    createdAt: num(row.createdAt),
    lastSeenAt: num(row.lastSeenAt),
    idleExpiresAt: num(row.idleExpiresAt),
    absoluteExpiresAt: num(row.absoluteExpiresAt),
    stepUpUntil: num(row.stepUpUntil),
    ip: row.ip,
    userAgent: row.userAgent,
  };
}

function itemData(item: ItemRecord) {
  return {
    revision: item.revision,
    envelope: json(item.envelope),
    createdAt: big(item.createdAt),
    updatedAt: big(item.updatedAt),
    deletedAt: item.deletedAt === null ? null : big(item.deletedAt),
  };
}

function itemFrom(row: Prisma.ItemModel): ItemRecord {
  return {
    id: row.id,
    revision: row.revision,
    envelope: envelopeSchema.parse(row.envelope) as Envelope,
    createdAt: num(row.createdAt),
    updatedAt: num(row.updatedAt),
    deletedAt: row.deletedAt === null ? null : num(row.deletedAt),
  };
}

class MysqlTx implements VaultTx {
  constructor(private readonly db: Prisma.TransactionClient) {}

  async getOwner(): Promise<OwnerRecord | null> {
    const row = await this.db.owner.findUnique({ where: { id: 1 } });
    return row ? ownerFrom(row) : null;
  }

  async putOwner(owner: OwnerRecord): Promise<void> {
    const data = ownerData(owner);
    await this.db.owner.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
  }

  async getSetup(): Promise<SetupRecord | null> {
    const row = await this.db.setup.findUnique({ where: { id: 1 } });
    return row ? { hash: row.hash, expiresAt: num(row.expiresAt), attempts: row.attempts } : null;
  }

  async putSetup(setup: SetupRecord): Promise<void> {
    const data = { hash: setup.hash, expiresAt: big(setup.expiresAt), attempts: setup.attempts };
    await this.db.setup.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
  }

  async deleteSetup(): Promise<void> {
    await this.db.setup.deleteMany({ where: { id: 1 } });
  }

  async getPending(id: string): Promise<PendingRecord | null> {
    const row = await this.db.pending.findUnique({ where: { id } });
    return row ? pendingFrom(row) : null;
  }

  async putPending(pending: PendingRecord): Promise<void> {
    const data = pendingData(pending);
    await this.db.pending.upsert({ where: { id: pending.id }, create: { id: pending.id, ...data }, update: data });
  }

  async deletePending(id: string): Promise<void> {
    await this.db.pending.deleteMany({ where: { id } });
  }

  async getTicket(id: string): Promise<TicketRecord | null> {
    const row = await this.db.ticket.findUnique({ where: { id } });
    return row ? { id: row.id, expiresAt: num(row.expiresAt), attempts: row.attempts } : null;
  }

  async putTicket(ticket: TicketRecord): Promise<void> {
    const data = { expiresAt: big(ticket.expiresAt), attempts: ticket.attempts };
    await this.db.ticket.upsert({ where: { id: ticket.id }, create: { id: ticket.id, ...data }, update: data });
  }

  async deleteTicket(id: string): Promise<void> {
    await this.db.ticket.deleteMany({ where: { id } });
  }

  async getSession(id: string): Promise<SessionRecord | null> {
    const row = await this.db.session.findUnique({ where: { id } });
    return row ? sessionFrom(row) : null;
  }

  async listSessions(): Promise<SessionRecord[]> {
    return (await this.db.session.findMany()).map(sessionFrom);
  }

  async putSession(session: SessionRecord): Promise<void> {
    const data = sessionData(session);
    await this.db.session.upsert({ where: { id: session.id }, create: { id: session.id, ...data }, update: data });
  }

  async deleteSession(id: string): Promise<void> {
    await this.db.session.deleteMany({ where: { id } });
  }

  async deleteAllSessions(): Promise<number> {
    return (await this.db.session.deleteMany({})).count;
  }

  async getItem(id: string): Promise<ItemRecord | null> {
    const row = await this.db.item.findUnique({ where: { id } });
    return row ? itemFrom(row) : null;
  }

  async listItems(): Promise<ItemRecord[]> {
    return (await this.db.item.findMany()).map(itemFrom);
  }

  async putItem(item: ItemRecord): Promise<void> {
    const data = itemData(item);
    await this.db.item.upsert({ where: { id: item.id }, create: { id: item.id, ...data }, update: data });
  }

  async deleteItem(id: string): Promise<void> {
    await this.db.item.deleteMany({ where: { id } });
  }

  async countItems(): Promise<number> {
    return this.db.item.count();
  }

  async appendAudit(event: AuditEvent): Promise<void> {
    await this.db.auditEvent.create({
      data: {
        at: big(event.at),
        type: event.type,
        ip: event.ip,
        userAgent: event.userAgent,
        detail: event.detail === null ? null : event.detail.slice(0, 255),
      },
    });
  }

  async listAudit(limit: number): Promise<AuditEvent[]> {
    const rows = await this.db.auditEvent.findMany({ orderBy: { id: 'desc' }, take: limit });
    return rows.map((row) => ({
      at: num(row.at),
      type: row.type,
      ip: row.ip,
      userAgent: row.userAgent,
      detail: row.detail,
    }));
  }

  async pruneExpired(nowMs: number): Promise<void> {
    const now = big(nowMs);
    await this.db.ticket.deleteMany({ where: { expiresAt: { lte: now } } });
    await this.db.pending.deleteMany({ where: { expiresAt: { lte: now } } });
    await this.db.session.deleteMany({
      where: { OR: [{ idleExpiresAt: { lte: now } }, { absoluteExpiresAt: { lte: now } }] },
    });
  }
}

/**
 * The MySQL store. Every transaction first takes the VaultLock row with SELECT ... FOR UPDATE. That serialises all
 * vault writes, so the owner's lockout counters, the revision checks and the replay markers cannot be lost to
 * interleaved updates. A thrown error rolls the whole transaction back, exactly as in the memory store.
 */
export class MysqlStore implements VaultStore {
  private readonly client: PrismaClient;

  constructor(url: string) {
    const settings = parseDatabaseUrl(url);
    this.client = new PrismaClient({ adapter: new PrismaMariaDb(adapterOptions(settings)) });
  }

  transact<T>(fn: (tx: VaultTx) => Promise<T>): Promise<T> {
    return this.client.$transaction(
      async (db) => {
        await db.$queryRawUnsafe('SELECT `id` FROM `VaultLock` WHERE `id` = 1 FOR UPDATE');
        return fn(new MysqlTx(db));
      },
      { maxWait: 10_000, timeout: 30_000 },
    );
  }

  async dispose(): Promise<void> {
    await this.client.$disconnect();
  }
}
