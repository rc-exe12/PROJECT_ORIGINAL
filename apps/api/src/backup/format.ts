import { envelopeSchema, kdfSchema, type KdfParams } from '@original/vault-crypto';
import { z } from 'zod';
import type { AuditEvent, ItemRecord, OwnerRecord } from '../store/types';

export const BACKUP_FORMAT = 'ORIGINAL-BACKUP';
export const BACKUP_VERSION = 1;
/** Long enough that a guessed passphrase is not a realistic route in. Five random words exceed this comfortably. */
export const MIN_PASSPHRASE_LENGTH = 16;
/** Most audit events one backup carries. A vault that grows past this needs a database-level export instead. */
export const AUDIT_LIMIT = 100_000;

export class BackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupError';
  }
}

const timestamp = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const text = (max: number) => z.string().min(1).max(max);

/** The readable part of a backup file. It is authenticated as associated data, so editing it breaks decryption. */
export const headerSchema = z
  .object({
    format: z.literal(BACKUP_FORMAT),
    version: z.literal(BACKUP_VERSION),
    createdAt: timestamp,
    kdf: kdfSchema,
    envelope: envelopeSchema,
  })
  .strict();

const ownerSchema = z
  .object({
    createdAt: timestamp,
    kdf: kdfSchema,
    authHash: text(128),
    recoveryHash: text(128),
    wrappedVaultKey: envelopeSchema,
    wrappedVaultKeyRecovery: envelopeSchema,
    totpSealed: text(4096).nullable(),
    totpLastStep: z.number().int().min(0),
    failedAttempts: z.number().int().min(0),
    lockedUntil: timestamp,
  })
  .strict();

const itemSchema = z
  .object({
    id: text(64),
    revision: z.number().int().min(1),
    envelope: envelopeSchema,
    createdAt: timestamp,
    updatedAt: timestamp,
    deletedAt: timestamp.nullable(),
  })
  .strict();

const auditSchema = z
  .object({
    at: timestamp,
    type: text(64),
    ip: text(64),
    userAgent: z.string().max(256),
    detail: z.string().max(255).nullable(),
  })
  .strict();

/**
 * What the encrypted part of a backup holds. The server key is included because the stored TOTP seed and the
 * verifier hashes depend on it. Without it, a restored vault could not sign anyone in.
 */
export const payloadSchema = z
  .object({
    exportedAt: timestamp,
    serverRootKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    owner: ownerSchema,
    items: z.array(itemSchema).max(100_000),
    audit: z.array(auditSchema).max(AUDIT_LIMIT),
  })
  .strict();

export interface BackupPayload {
  readonly exportedAt: number;
  readonly serverRootKey: string;
  readonly owner: OwnerRecord;
  readonly items: ItemRecord[];
  readonly audit: AuditEvent[];
}

/** Binds the readable header to the ciphertext: changing the creation time or the KDF salt breaks decryption. */
export function headerAad(header: { readonly createdAt: number; readonly kdf: KdfParams }): string {
  return [
    'ORIGINAL',
    'v1',
    'backup',
    BACKUP_FORMAT,
    BACKUP_VERSION,
    header.createdAt,
    header.kdf.salt,
    header.kdf.m,
    header.kdf.t,
    header.kdf.p,
  ].join('|');
}
