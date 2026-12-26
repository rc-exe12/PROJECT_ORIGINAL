# Roadmap

A part is finished when its checks pass on the continuous-integration runners, not only on the machine that wrote them.

## Done

- **1: Cryptographic core.** Key hierarchy, AES-256-GCM, Argon2id, recovery keys, password generator. 15 tests.
- **2a: Foundation.** Configuration guards, server-side cryptography, TOTP, transactional store. 17 tests.
- **2b: Authentication logic.** Lockout, sessions, setup, sign-in, MFA, step-up, logout, audit. 31 tests.

## Next

### 2b-HTTP: HTTP layer and entry point
- [ ] Entry point: loads configuration, creates the server root key if missing, prints the setup code when no owner exists
- [ ] Routes for setup, sign-in, MFA, step-up, logout and logout-everywhere
- [ ] Session cookie: HttpOnly, SameSite=Strict, Path=/, Secure (confirm in each browser that Secure cookies are accepted on loopback)
- [ ] Origin check on every state-changing request; Host allowlist enforced
- [ ] Rate limiting per address, using the configured window
- [ ] Body-size limit, strict JSON validation, stable error codes, no stack traces
- [ ] Security headers (Helmet) and no-store caching on authenticated responses
- [ ] Supertest suite covering every route and every negative case above

### 2c: Account security
- [ ] Password change re-wraps the vault key; the vault key itself does not change
- [ ] Recovery works while locked out, still rate-limited
- [ ] Recovery issues a new recovery key and retires the old one
- [ ] MFA enrolment, and MFA disable only after step-up
- [ ] Tests for each, including failure paths

### 2d: Vault items
- [ ] Create, read, update, soft-delete, restore and list encrypted items
- [ ] Revision numbers; conflicting writes rejected with a clear error
- [ ] Zero-knowledge canary test across responses, logs and stored rows
- [ ] Audit view for the owner (read-only)

### 3: Database, containers, backups and HTTPS
- [ ] MySQL 8.4 schema managed by Prisma migrations
- [ ] Docker Compose binds MySQL to 127.0.0.1 only
- [ ] Owner-row locking in every lockout-related transaction, verified under concurrent requests
- [ ] Repository contract suite passes on the memory store and on MySQL
- [ ] Encrypted offline backup command, with verification
- [ ] Restore drill into an empty database, checking record counts and decryption
- [ ] Local HTTPS origin with a locally trusted certificate

### 4: Web application
- [ ] Next.js and TypeScript interface with Tailwind CSS and Framer Motion
- [ ] Logo used unchanged on the login page, dashboard, sidebar, header, loading screen and favicon (current file is 167×97 pixels; a vector or larger master is needed for large sizes)
- [ ] Setup, sign-in, MFA, vault list and editor, generator, recovery and settings screens
- [ ] Clear message when a code has already been used, explaining that the next code is needed
- [ ] Client-side Argon2id measured for acceptable unlock time on the owner's machine
- [ ] Automatic lock after inactivity; key references cleared on lock
- [ ] Playwright end-to-end tests in Chromium, and Firefox if feasible

### 5: Assurance
- [ ] Semgrep static analysis, Gitleaks secret scanning, npm audit
- [ ] OWASP ZAP baseline scan against the running local app
- [ ] Mutation testing on crypto and authentication code
- [ ] AI-agent charters run as described in TESTING.md
- [ ] Written test report listing every finding and the regression test that closed it

## Deferred

- Passkeys (WebAuthn). They need their own design and tests.
- Trusted-device verification.
- Remote access, only through a private VPN, and only if needed.
- Browser extension and mobile apps.

## Coverage of the original brief

| Brief section | Where it stands |
|---|---|
| 1. Brand identity | Logo stored unchanged in `assets/brand`. Shown in the interface in part 4. The file is low resolution. |
| 2. Technology stack | Node 22, TypeScript and NestJS are set up; the HTTP layer is 2b-HTTP. Prisma and MySQL: part 3. Docker Compose: part 3. Next.js, Tailwind and Framer Motion: part 4. |
| 3. Local hosting | Loopback-only binding is enforced and tested. Local HTTPS and restricting MySQL to local connections: part 3. No public registration, guest accounts or routes exist yet. |
| 4. Authentication | Setup, sign-in, TOTP MFA, lockout, sessions, step-up, logout, logout-everywhere and an audit trail are built and tested at domain level. Password change and recovery: 2c. Automatic vault locking: part 4. Passkeys and trusted devices: deferred. |
| 5. Encryption | Built and tested: Argon2id, HKDF key separation, AES-256-GCM with associated data, wrapped vault key, recovery wrapping. Keeping keys out of browser storage is enforced in part 4. Backup encryption: part 3. |
