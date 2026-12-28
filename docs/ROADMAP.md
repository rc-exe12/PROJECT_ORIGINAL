# Roadmap

A part is finished when its checks pass on the continuous-integration runners, not only on the machine that wrote them.

## Done

- **1: Cryptographic core.** Key hierarchy, AES-256-GCM, Argon2id, recovery keys, password generator. 15 tests.
- **2a: Foundation.** Configuration guards, server-side cryptography, TOTP, transactional store. 17 tests.
- **2b: Authentication logic.** Lockout, sessions, setup, sign-in, MFA, step-up, logout, audit. 31 tests.
- **2b-HTTP: HTTP API and entry point.** Ten routes, session cookies, Host and Origin checks, rate limits, body rules, stable error responses, security headers, startup setup code. 24 tests, plus a run of the compiled process with real client crypto.
- **2c: Account security.** Password change, recovery with a new authenticator, MFA enrolment and removal, and session ending on every change. 14 tests.
- **2d: Vault items.** Encrypted create, read, edit, trash, restore and purge with revision checks, the audit view, and a zero-knowledge canary test. 15 tests.
- **3a: Database.** MySQL store with Prisma 7, a migration, one contract suite for both stores, a serialising lock on every transaction, parallel-request tests, and a real-process check across a restart. 12 extra tests on MySQL.
- **3b: Backups and the database container.** Encrypted backup and verify commands, restore into an empty database that keeps the server key safe, the restore drill, and a MySQL 8.4 Compose file bound to 127.0.0.1. 12 tests, plus 7 on MySQL.
- **3c: HTTPS and HSTS.** The API serves HTTPS with a locally trusted certificate, refuses to start without one unless told otherwise, and sends HSTS. Checked end to end over TLS. 9 tests; the TLS listener tests skip where openssl is missing.
- **4a: Web app, first screens.** The API serves the web app on its own HTTPS origin, with a Content-Security-Policy that allows only the page's own script hashes. First-run setup, sign-in with the authenticator, the vault (add, edit, search, copy, trash and restore) and sign-out. The page's client code is tested against the live API. Account security and recovery followed in 4b.
- **4b: Account, recovery and safety.** Change the master password (a new recovery key is issued), change the authenticator (the old one stops working when the new one is confirmed), recover with the recovery key from the sign-in page, read the activity log, delete items for good after a fresh confirmation, and lock automatically after five minutes without input. The page's code is tested against the live API. Still open: a click-through of these screens in a real browser on your PC.

## Next

### 3: Database, containers, backups and HTTPS
- [x] (3a) MySQL schema managed by Prisma 7 migrations; the migration is committed
- [x] (3a) One store contract suite runs on the memory store and on MySQL; the HTTP suites run on both
- [x] (3a) Every transaction takes the serialising lock; parallel wrong guesses and parallel saves are counted exactly
- [x] (3a) Item revision checks are serialised by the same lock
- [x] (3b) Docker Compose binds MySQL 8.4 to 127.0.0.1 only (file checked for structure; not yet run on your PC)
- [ ] (3b) CI runs the MySQL suite on 8.4 (job added; first run to be checked)
- [x] (3b) Encrypted offline backup command, with a read-back check
- [x] (3b) Restore drill: backup, restore into an empty database, sign-in and decryption; in the suite and as real processes
- [x] (3c) Local HTTPS origin with a locally trusted certificate, then HSTS switched on (checked over TLS with mkcert's root; trust in your browser to confirm on your PC)
- [ ] (3c, completed in part 4) Confirm that browsers accept Secure cookies on the HTTPS origin: the attributes are checked over TLS; a browser sign-in test comes with the web app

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
| 2. Technology stack | Node 22, TypeScript, NestJS, the HTTP layer, and Prisma 7 with MySQL are built and tested. Docker Compose: part 3b. Next.js, Tailwind and Framer Motion: part 4. |
| 3. Local hosting | Loopback-only binding and loopback-only database addresses are enforced and tested. Docker binding of MySQL: part 3b. Local HTTPS: part 3c. The API has no public registration; the only route that creates an account needs the one-time setup code, and it closes once the owner exists. |
| 4. Authentication | Setup, sign-in, TOTP MFA, lockout, sessions, step-up, logout, logout-everywhere and an audit trail are built, tested and exposed over HTTP. Password change and recovery: 2c. Automatic vault locking: part 4. Passkeys and trusted devices: deferred. |
| 5. Encryption | Built and tested: Argon2id, HKDF key separation, AES-256-GCM with associated data, wrapped vault key, recovery wrapping. Keeping keys out of browser storage is enforced in part 4. Backup encryption: part 3. |
