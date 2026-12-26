import { z } from 'zod';

// Shared API contract. The server validates every incoming payload against these schemas,
// and the crypto tests check that the client's output always satisfies them.

/** Argon2id parameter block. Strict: unknown keys are rejected. */
export const kdfSchema = z
  .object({
    alg: z.literal('argon2id'),
    v: z.literal(1),
    m: z.number().int().min(19456).max(1_048_576),
    t: z.number().int().min(2).max(10),
    p: z.number().int().min(1).max(8),
    salt: z.string().regex(/^[A-Za-z0-9_-]{22,64}$/),
  })
  .strict();

export const envelopeSchema = z
  .object({
    v: z.literal(1),
    alg: z.literal('A256GCM'),
    iv: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
    ct: z.string().regex(/^[A-Za-z0-9_-]{22,131072}$/),
  })
  .strict();

/** A 32-byte verifier encoded as base64url without padding. */
export const verifierSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const accountPayloadSchema = z
  .object({
    kdf: kdfSchema,
    authVerifier: verifierSchema,
    wrappedVaultKey: envelopeSchema,
    recoveryVerifier: verifierSchema,
    wrappedVaultKeyRecovery: envelopeSchema,
  })
  .strict();

/** Plaintext shape of one vault item. It exists only in the browser, before encryption and after decryption. */
export const itemDataSchema = z
  .object({
    title: z.string().min(1).max(200),
    category: z.enum(['login', 'card', 'note', 'key', 'other']).optional(),
    username: z.string().max(500).optional(),
    password: z.string().max(4096).optional(),
    url: z.string().max(2048).optional(),
    notes: z.string().max(20_000).optional(),
    tags: z.array(z.string().max(40)).max(20).optional(),
  })
  .strict();

export type ItemData = z.infer<typeof itemDataSchema>;
