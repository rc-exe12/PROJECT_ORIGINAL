# Architecture

## Layout

```
original-vault/
├── packages/vault-crypto/   Cryptography shared by browser and server: Argon2id, HKDF, AES-256-GCM, recovery keys, schemas, generator
├── apps/api/                Backend: configuration, server-side cryptography, TOTP, lockout, sessions, authentication flows, store interface
├── assets/brand/            ORIGINAL logo (used unchanged)
├── docs/                    Documentation, including this file
└── .github/workflows/       Continuous integration
```

The web application (`apps/web`) and the MySQL adapter arrive in later parts.

## Key hierarchy

Everything below the master password is derived or wrapped in the browser. The server receives only the values marked "sent to server".

```
master password (never leaves the browser)
  │  Argon2id: 64 MiB, 3 passes, 1 lane, 16-byte salt unique to the account
  ▼
master key (32 bytes)
  ├── HKDF "ORIGINAL|v1|auth-verifier" ──► authVerifier ──► sent to server; stored as keyed HMAC only
  └── HKDF "ORIGINAL|v1|vault-kek"     ──► wraps the vault key (AES-256-GCM)

vault key (random 256-bit)
  ├── wrapped copy 1: under the master-key path  ──► stored
  └── wrapped copy 2: under the recovery path    ──► stored

recovery key (random 256-bit, shown once, 55 characters with a checksum)
  ├── HKDF "ORIGINAL|v1|recovery-verifier" ──► recoveryVerifier ──► stored as keyed HMAC only
  └── HKDF "ORIGINAL|v1|recovery-kek"      ──► wraps the vault key (AES-256-GCM)

each vault item: AES-256-GCM, fresh 96-bit nonce, associated data "ORIGINAL|v1|item:<id>"
```

Each label produces a separate key, so a key derived for one purpose cannot be used for another. The server never sees the master password, the master key, the vault key or the recovery key.

## Server-side secrets

The server keeps a 32-byte root key in its data directory, in a file separate from the database. Four keys are derived from it with HKDF: a pepper for the authentication verifier, a pepper for the recovery verifier, a pepper for setup codes, and a key that encrypts the TOTP seed at rest with AES-256-GCM.

## Data held by the server

| Record | Contains | Never contains |
|---|---|---|
| Owner | KDF parameters, keyed hash of each verifier, wrapped vault keys, sealed TOTP seed, lockout counters | Password, master key, vault key, recovery key |
| Session | SHA-256 of the cookie value, timestamps, IP address, user agent | The cookie value |
| Setup and enrolment | Keyed hash of the setup code; sealed TOTP seed while enrolling | The setup code in plain text |
| Item (part 2d) | Ciphertext envelope and revision number | Anything readable without the vault key |
| Audit event | Time, event type, IP address, user agent, short detail | Passwords, verifiers, codes, tokens |

## Transactions

Each multi-step operation runs inside `store.transact(...)`. If the operation throws, all of its writes are discarded. If it returns a failure result, its writes are kept. That is how a failed sign-in is still counted.

The in-memory store runs transactions one at a time. The MySQL adapter (part 3) must give the same guarantee. It must lock the owner row (`SELECT ... FOR UPDATE`) in every transaction that reads or changes lockout counters. Without that lock, parallel wrong guesses could read the same counter and bypass the threshold.

## Request flows

- **Setup:** the owner enters the one-time setup code and sends the account payload. The server holds it as pending until the first authenticator code is confirmed, then creates the owner record and a session.
- **Sign-in:** the browser fetches the KDF parameters, derives the authVerifier and sends it. With MFA on, a correct verifier returns a two-minute ticket, which is exchanged with a current authenticator code for a session.
- **Step-up:** sensitive actions require the password and a current code again, and open a five-minute window.
- **Logout:** ends one session, or all sessions.

## Open decisions

- Local HTTPS: planned for part 3, using a locally trusted certificate in front of the API.
- Remote access: not planned. If it becomes necessary, it will go through a private VPN such as WireGuard, never the public internet.
