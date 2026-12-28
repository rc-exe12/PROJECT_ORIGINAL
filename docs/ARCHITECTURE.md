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

## HTTP layer (part 2b-HTTP)

Every request passes these checks, in this order, before any route runs:

1. Security headers from Helmet. HSTS is off until HTTPS arrives in part 3. `X-Powered-By` is removed.
2. `Cache-Control: no-store` on every response.
3. Host allowlist. The Host header must name `localhost`, `127.0.0.1` or `[::1]` on the configured port, or the app's own origin. Anything else gets 403.
4. Rate limit per address, in 60-second windows. Routes under `/api/auth/`, `/api/setup/` and `/api/recovery/` allow 30 requests per window. Other routes allow 600.
5. Origin check on POST, PUT, PATCH and DELETE. The Origin header must equal the web app's origin. Anything else gets 403.
6. JSON-only bodies. A request that carries a body must declare `application/json`, or it gets 415.
7. JSON parsing with a 256 KB limit. Oversized bodies get 413. Malformed JSON gets 400.
8. The route itself. Input is checked against a strict schema, so unexpected fields are rejected.

Every error uses one shape: `{ "error": { "code": "...", "message": "..." } }`. Validation errors list the failing field paths, never the values. Unexpected failures return a generic 500 and log only the error type.

Routes, all under `/api`:

| Method and path | Requires | Purpose |
|---|---|---|
| GET `/status` | nothing | Whether the owner account exists |
| GET `/auth/kdf` | nothing | Argon2id parameters the browser needs to derive the verifier |
| POST `/setup/begin` | the one-time setup code | Checks the code, holds the account, returns the TOTP secret once |
| POST `/setup/complete` | enrollment id and a current code | Confirms the first authenticator code, creates the owner, sets the session cookie |
| POST `/auth/login` | the password verifier | Returns a two-minute ticket when MFA is on |
| POST `/auth/mfa` | ticket and current code | Completes sign-in and sets the session cookie |
| POST `/auth/step-up` | session cookie | Re-checks the password and a code before sensitive actions |
| POST `/auth/logout` | nothing; clears the current session if there is one | Ends the current session and clears the cookie |
| POST `/auth/logout-all` | session cookie | Ends every session |
| GET `/session` | session cookie | Expiry times for the current session. Never the token. |

The session cookie is named `original_session`. It is HttpOnly, Secure, SameSite=Strict and Path=/, with no Max-Age. The server's idle and absolute timers decide when it ends.

## Account and recovery routes (part 2c)

| Method and path | Requires | Purpose |
|---|---|---|
| POST `/account/password` | session cookie and a fresh step-up | Replaces the password verifier, KDF parameters and wrapped keys. The browser re-wraps the same vault key, so items stay readable. Other sessions end. |
| POST `/account/mfa/enroll/begin` | session cookie and a fresh step-up | Starts a new authenticator, bound to this session. The secret is returned once. |
| POST `/account/mfa/enroll/complete` | the same session and a current code from the new authenticator | Replaces the authenticator and ends other sessions |
| POST `/account/mfa/disable` | session cookie and a fresh step-up | Turns the second factor off and ends other sessions |
| POST `/recovery/begin` | the recovery key's proof and a new account payload | Holds the new password and recovery key, and returns a new authenticator enrolment. Exempt from the password lockout; still rate limited. |
| POST `/recovery/complete` | the enrolment id and a current code from the new authenticator | Replaces the account, ends every session, and signs in |

A step-up lasts five minutes. Each sensitive action clears it, so the next one needs a new step-up. A password change also replaces the recovery key, so the browser must show the new key to the owner.

## Vault item and audit routes (part 2d)

Items are opaque to the server. The browser encrypts each item before it is sent, and the server stores the envelope and a revision number, nothing more. The browser chooses each item's id (16 random bytes, base64url), which becomes part of the encryption's associated data.

| Method and path | Requires | Purpose |
|---|---|---|
| GET `/items?state=active` or `trash` | session | Lists items with their envelopes, most recently changed first |
| POST `/items` | session; body `{id, envelope}` | Creates an item at revision 1. 409 `item_exists` if the id is taken. |
| GET `/items/:id` | session | One item, ciphertext only |
| PUT `/items/:id` | session; body `{expectedRevision, envelope}` | Saves an edit only when the revision matches. Otherwise 409 `revision_conflict`, with `currentRevision` in the response. |
| POST `/items/:id/trash` | session; body `{expectedRevision}` | Moves an item to the trash. Nothing is deleted. |
| POST `/items/:id/restore` | session; body `{expectedRevision}` | Brings a trashed item back |
| POST `/items/:id/purge` | session and a fresh step-up; body `{expectedRevision}` | Permanently deletes an item that is in the trash |
| GET `/audit?limit=N` | session | Recent events, newest first. N is 1 to 200, default 50. Never passwords, codes or item contents. |

Every write is recorded in the audit trail with its revision number, and a refused write is recorded as a conflict. Each ciphertext envelope is limited to about 96 KB, which fits within the 256 KB body limit.

## Storage (part 3a)

The vault data can live in MySQL, reached through Prisma 7 with the MariaDB driver adapter. The API depends only on the `VaultStore` interface, so the same domain code runs on the memory store (the default, and what the tests use) and on the MySQL store.

- **What is stored:** the owner record (KDF parameters, verifier hashes, wrapped keys, sealed TOTP seed, lockout counters), setup and enrolment records, tickets, sessions (hashed tokens only), items (ciphertext envelopes and revision numbers), and the audit trail. No plaintext secret is ever written.
- **Schema and migration:** `apps/api/prisma/schema.prisma` and `apps/api/prisma/migrations`. The generated client is committed in `apps/api/src/store/prisma/generated`, so building needs no Prisma engine download. Schema changes need a new migration, and `npm run db:generate` regenerates the client.
- **Collation:** every table uses `utf8mb4_bin`. Ids and tokens are case-sensitive, and a case-insensitive collation would merge them.
- **Locking:** every transaction first runs `SELECT ... FOR UPDATE` on the single `VaultLock` row. That serialises all vault writes, so lockout counters, revision checks and replay markers cannot be lost to interleaved updates. Removing that line makes the concurrency tests fail, which was checked on purpose.
- **Connections:** only loopback addresses are accepted, matching the API's own rule. MySQL 8 authenticates with a server-key exchange over a plain connection, which is acceptable only on loopback, so the driver's public-key retrieval is enabled only because the host is enforced to be local.
- **Startup:** with `ORIGINAL_DATABASE_URL` set, the API checks that the tables exist and refuses to start otherwise. Data survives restarts because the server root key is kept beside the data folder.

## Backups and restore (part 3b)

A backup is one encrypted file. It holds the owner account, every item (still ciphertext), the audit trail, and the server key that the stored TOTP seed and the verifier hashes depend on. Without that key, a restored vault could not sign anyone in.

- **Encryption.** The passphrase (at least 16 characters) goes through Argon2id with a random salt stored in the file. HKDF turns the result into a backup key that is separate from the vault key and from every server key. AES-256-GCM encrypts the contents.
- **Header binding.** The readable header (format, version, creation time and KDF parameters) is authenticated as associated data, so editing any part of it breaks decryption.
- **Read-back check.** The backup command decrypts the file it has just written before it reports success.
- **Restore rules.** A restore writes only into an empty database, in one transaction. The server key is first staged as a separate file, and it replaces the live key only after the database restore succeeds. Any key file it replaces is kept under a `replaced-` name.
- **Commands.** `backup --out <file>`, `verify --in <file>` and `restore --in <file> --yes`, run from `apps/api` through npm. The passphrase is typed into a hidden prompt, or read from stdin with `--passphrase-stdin` for scripts.
- **Operational rule.** A running API keeps the server key it started with, so stop it before a restore.

## HTTPS and HSTS (part 3c)

- The API serves HTTPS on its configured address, 127.0.0.1:4000 by default. The certificate comes from mkcert, which creates a local certificate authority and trusts it on Windows and in browsers.
- The files are apps/api/certs/local-cert.pem and local-key.pem, or the paths in ORIGINAL_TLS_CERT_FILE and ORIGINAL_TLS_KEY_FILE. The folder is git-ignored.
- Without the files the API refuses to start. ORIGINAL_ALLOW_HTTP=1 starts it over plain HTTP with a warning, for local testing only. A half-installed pair, with one file but not the other, is refused.
- TLS 1.2 is the minimum. A TLS 1.1 client receives the server's protocol_version alert and no connection is made.
- With HTTPS on, the default app origin is https://localhost:3000, and the Origin check uses it.
- HSTS: `Strict-Transport-Security: max-age=31536000` on every response when HTTPS is on. ORIGINAL_HSTS=off switches it off.
- The session cookie is unchanged: Secure, HttpOnly, SameSite=Strict, Path=/. Browsers keep Secure cookies over HTTPS.

## Web app (part 4a)

- The web app is a static Next.js export in apps/web: plain HTML, CSS and JavaScript, with no server of its own. The API serves the built files from apps/web/out on its own HTTPS origin. That gives one certificate, no proxy and no cross-origin cookies.
- The API reads index.html when it starts and keeps it in memory, so the page the browser receives always matches the script hashes in the policy. Other files (scripts, styles and the logo) come from the build folder.
- The Content-Security-Policy allows scripts only from this origin, and only the page's own inline blocks, listed by hash. It also allows WebAssembly, which the Argon2 password hashing needs. Styles may be inline. Nothing loads from another origin, and eval is not allowed.
- Only the web app's own origin may change data: https://localhost:4000 and its 127.0.0.1 alias. Every state-changing request from another origin gets a 403.
- The browser does the cryptography with the shared vault-crypto package. The master password becomes an authentication proof and a key-wrapping key, and items are encrypted before they leave the page. The API receives only proofs, envelopes and revision numbers.
- Sign-in asks for the password proof, then the authenticator code. The signed-in page fetches the wrapped vault key (GET /api/account/key), unwraps it with the master key, and erases the master key.
- The vault key is held as a non-extractable CryptoKey in the page's memory. It is never written to storage.
- The page's own client code (apps/web/lib) runs in the API test suite against the live API. It covers setup, sign-in with a code, item create, read, edit, conflict detection, trash and restore, sign-out, and a refused wrong password.

## Account features (part 4b)

- Sensitive changes need a fresh confirmation: the master password and a current authenticator code, checked by the server as a step-up. Every code works once, so the server refuses a code it has already accepted.
- A password change keeps the vault key and re-wraps it under the new password. The browser unwraps the key with the current master key, builds the new account data with a new recovery key, and sends it. Other sessions end.
- An authenticator change starts an enrolment that belongs to the signed-in session. The old authenticator keeps working until the new one is confirmed with a code from it.
- Recovery has two steps. The first sends a proof derived from the recovery key, and the server returns the wrapped recovery copy of the vault key only when that proof is correct (POST /api/recovery/wrapped-key). The browser then unwraps the vault key, builds the new account data with a new recovery key, and starts an enrolment for a new authenticator. The second step confirms that authenticator. All sessions end, the new password, recovery key and authenticator take effect, and the owner is signed in.
- Deleting for good takes the item out of the database. It needs a fresh confirmation.
- The activity log returns event names, times, addresses and a short detail. Passwords, codes and item contents are never written to it.
- The browser locks the vault after five minutes without input, by clearing the vault key from memory and ending the session.
