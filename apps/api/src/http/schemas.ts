import { accountPayloadSchema, envelopeSchema, verifierSchema } from '@original/vault-crypto';
import { z } from 'zod';

/** Six digits, optionally split by one space. The domain layer strips the space before checking. */
const otp = z.string().regex(/^\d{3} ?\d{3}$/);
const enrollmentId = z.string().regex(/^[A-Za-z0-9_-]{22}$/);
const ticket = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

// Strict everywhere: an unexpected field is rejected rather than silently ignored.
export const setupBeginSchema = z.object({
  setupCode: z.string().min(10).max(40),
  account: accountPayloadSchema,
}).strict();

export const setupCompleteSchema = z.object({
  enrollmentId,
  code: otp,
}).strict();

export const loginSchema = z.object({
  authVerifier: verifierSchema,
}).strict();

export const mfaSchema = z.object({
  ticket,
  code: otp,
}).strict();

export const stepUpSchema = z.object({
  authVerifier: verifierSchema,
  code: otp.optional(),
}).strict();

/** Completing an enrolment or a recovery: the id from the begin call and a current code from the new authenticator. */
export const enrollmentCompleteSchema = z.object({
  enrollmentId,
  code: otp,
}).strict();

export const recoveryBeginSchema = z.object({
  recoveryProof: verifierSchema,
  account: accountPayloadSchema,
}).strict();

// Items: the server checks the shape only. It never sees what an item contains.
const revisionNumber = z.number().int().min(1);
export const itemIdSchema = z.string().regex(/^[A-Za-z0-9_-]{22}$/);
export const itemStateSchema = z.enum(['active', 'trash']);

export const createItemSchema = z.object({
  id: itemIdSchema,
  envelope: envelopeSchema,
}).strict();

export const updateItemSchema = z.object({
  expectedRevision: revisionNumber,
  envelope: envelopeSchema,
}).strict();

export const revisionSchema = z.object({
  expectedRevision: revisionNumber,
}).strict();

export const recoveryProofSchema = z.object({
  recoveryProof: verifierSchema,
}).strict();

export const auditQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
