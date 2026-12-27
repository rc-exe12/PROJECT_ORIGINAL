# Roadmap

A part is finished when its checks pass on the continuous-integration runners, not only on the machine that wrote them.

## Done

- **1: Cryptographic core.** Key hierarchy, AES-256-GCM, Argon2id, recovery keys, password generator. 15 tests.
- **2a: Foundation.** Configuration guards, server-side cryptography, TOTP, transactional store. 17 tests.
- **2b: Authentication logic.** Lockout, sessions, setup, sign-in, MFA, step-up, logout, audit. 31 tests.
- **2b-HTTP: HTTP API and entry point.** Ten routes, session cookies, Host and Origin checks, rate limits, body rules, stable error responses, security headers, startup setup code. 24 tests, plus a run of the compiled process with real client crypto.
- **2c: Account security.** Password change, recovery with a new authenticator, MFA enrolment and removal, and session ending on every change. 14 tests.
- **2d: Vault items.** Encrypted create, read, edit, trash, restore and purge with revision checks, the audit view, and a zero-knowledge canary test. 15 tests.

## Next

### 3: Database, containers, backups and HTTPS
- [ ] MySQL 8.4 schema managed by Prisma migrations
- [ ] Docker Compose binds MySQL to 127.0.0.1 only
- [ ] Owner-row locking in every lockout-related transaction, verified under concurrent requests
- [ ] Item revision checks use row locks in MySQL too (`SELECT ... FOR UPDATE`), so simultaneous saves are still refused
- [ ] Repository contract suite passes on the memory store and on MySQL
- [ ] Encrypted offline backup command, with verification
- [ ] Restore drill into an empty database, checking record counts and decryption
- [ ] Local HTTPS origin with a locally trusted certificate, then HSTS switched on
- [ ] Confirm that browsers accept Secure cookies on the HTTPS origin

### 4: Web application
- [ ] Next.js and TypeScript interface with Tailwind CSS and Framer Motion
- [ ] Same-origin proxy to the API, so the browser sends the Origin header the API expects
- [ ] Logo used unchanged on the login page, dashboard, sidebar, header, loading screen and favicon (the current file is 167×97 pixels; a vector or larger master is needed for large sizes)
- [ ] Setup, sign-in, MFA, vault list and editor, generator, recovery and settings screens
- [ ] Clear message when a code has already been used, explaining that the next code is needed
- [ ] Confirm sign-in persists in Chrome, Edge and Firefox on localhost
- [ ] Client-side Argon2id measured for acceptable unlock time on the owner's machine
- [ ] Automatic lock after inactivity; key references cleared on lock
- [ ] Browser records the latest revision of each item, so a rollback to an older version is detected
- [ ] Playwright end-to-end tests in Chromium, and Firefox if feasible

### 5: Assurance
- [ ] Semgrep static analysis, Gitleaks secret scanning, and the dependency audit gate (npm audit is already clean at this build)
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
| 2. Technology stack | Node 22, TypeScript, NestJS and the HTTP layer are built. Prisma and MySQL: part 3. Docker Compose: part 3. Next.js, Tailwind and Framer Motion: part 4. |
| 3. Local hosting | Loopback-only binding is enforced and tested. The API has no public registration: the only route that creates an account needs the one-time setup code, and it closes once the owner exists. Local HTTPS and restricting MySQL to local connections: part 3. |
| 4. Authentication | Setup, sign-in, TOTP MFA, lockout, sessions, step-up, logout, logout-everywhere and an audit trail are built, tested and exposed over HTTP. Password change and recovery: 2c. Automatic vault locking: part 4. Passkeys and trusted devices: deferred. |
| 5. Encryption | Built and tested: Argon2id, HKDF key separation, AES-256-GCM with associated data, wrapped vault key, recovery wrapping. Keeping keys out of browser storage is enforced in part 4. Backup encryption: part 3. |
