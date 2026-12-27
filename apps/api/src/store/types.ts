import type { Envelope, KdfParams } from '@original/vault-crypto';

/** The single owner account. Holds no plaintext secret: verifiers are keyed hashes, keys are wrapped. */
export interface OwnerRecord {
  readonly createdAt: number;
  readonly kdf: KdfParams;
  readonly authHash: string;
  readonly recoveryHash: string;
  readonly wrappedVaultKey: Envelope;
  readonly wrappedVaultKeyRecovery: Envelope;
  /** TOTP seed sealed with the server key, or null when two-factor is off. */
  readonly totpSealed: string | null;
  /** Last accepted TOTP time step. Codes at or before it are rejected (replay protection). */
  readonly totpLastStep: number;
  readonly failedAttempts: number;
  readonly lockedUntil: number;
}

export interface SetupRecord {
  readonly hash: string;
  readonly expiresAt: number;
  readonly attempts: number;
}

/** A TOTP enrollment waiting for its first confirmed code. */
export interface PendingRecord {
  readonly id: string;
  readonly purpose: 'setup' | 'recovery' | 'mfa';
  readonly sessionId: string | null;
  readonly totpSealed: string;
  /** JSON of the owner fields awaiting confirmation (setup only). */
  readonly draft: string | null;
  readonly attempts: number;
  readonly expiresAt: number;
}

/** A short-lived ticket that stands for a passed password step while the TOTP step is pending. */
export interface TicketRecord {
  readonly id: string;
  readonly expiresAt: number;
  readonly attempts: number;
}

export interface SessionRecord {
  /** SHA-256 of the cookie token. The raw token is never stored. */
  readonly id: string;
  readonly createdAt: number;
  readonly lastSeenAt: number;
  readonly idleExpiresAt: number;
  readonly absoluteExpiresAt: number;
  readonly stepUpUntil: number;
  readonly ip: string;
  readonly userAgent: string;
}

export interface ItemRecord {
  readonly id: string;
  readonly revision: number;
  readonly envelope: Envelope;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly deletedAt: number | null;
}

export interface AuditEvent {
  readonly at: number;
  readonly type: string;
  readonly ip: string;
  readonly userAgent: string;
  readonly detail: string | null;
}

/** Operations available inside one transaction. Maps directly onto SQL in the MySQL adapter. */
export interface VaultTx {
  getOwner(): Promise<OwnerRecord | null>;
  putOwner(owner: OwnerRecord): Promise<void>;
  getSetup(): Promise<SetupRecord | null>;
  putSetup(setup: SetupRecord): Promise<void>;
  deleteSetup(): Promise<void>;
  getPending(id: string): Promise<PendingRecord | null>;
  putPending(pending: PendingRecord): Promise<void>;
  deletePending(id: string): Promise<void>;
  getTicket(id: string): Promise<TicketRecord | null>;
  putTicket(ticket: TicketRecord): Promise<void>;
  deleteTicket(id: string): Promise<void>;
  getSession(id: string): Promise<SessionRecord | null>;
  listSessions(): Promise<SessionRecord[]>;
  putSession(session: SessionRecord): Promise<void>;
  deleteSession(id: string): Promise<void>;
  deleteAllSessions(): Promise<number>;
  getItem(id: string): Promise<ItemRecord | null>;
  listItems(): Promise<ItemRecord[]>;
  putItem(item: ItemRecord): Promise<void>;
  deleteItem(id: string): Promise<void>;
  countItems(): Promise<number>;
  appendAudit(event: AuditEvent): Promise<void>;
  listAudit(limit: number): Promise<AuditEvent[]>;
  pruneExpired(nowMs: number): Promise<void>;
}

export interface VaultStore {
  /** Runs fn atomically. If fn throws, every write it made is discarded. */
  transact<T>(fn: (tx: VaultTx) => Promise<T>): Promise<T>;
  /** Releases any database connections. The memory store has none. */
  dispose?(): Promise<void>;
}
