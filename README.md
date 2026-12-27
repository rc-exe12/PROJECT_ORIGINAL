# ORIGINAL

A private, local-only personal security vault for one owner. There is no public registration, no guest access and no cloud dependency. The design encrypts every item in the browser before it is sent, so the server only ever stores ciphertext.

> **Status: the API runs and keeps data in MySQL when configured, but there is no web interface yet.** The cryptography, the authentication logic, the HTTP API and the database layer are built and tested. Encrypted backups and the web app are not built yet. Without a database, restarting the API erases the owner account. See [docs/ROADMAP.md](docs/ROADMAP.md).

## Status at a glance

| Area | Status | Automated tests |
|---|---|---|
| Cryptographic core (`packages/vault-crypto`) | Built | 15 passing |
| Authentication logic: setup, sign-in, MFA, lockout, sessions, step-up, logout, audit | Built | 48 passing |
| HTTP API: twenty-four routes, cookies, Host and Origin checks, rate limits, body rules, entry point | Built | 24 passing |
| Account and recovery: password change, recovery, MFA enrolment and removal | Built | 14 passing |
| Encrypted vault items, revisions, trash, purge, audit view | Built | 15 passing |
| Database storage (MySQL with Prisma 7) | Built; the same tests run on the memory store and on MySQL | 12 extra on MySQL |
| Encrypted backups and restore drill | Not built (part 3b) | — |
| Web application (Next.js, logo, screens) | Not built | — |
| Continuous integration on Ubuntu and Windows | Added; first run on GitHub to be checked | — |

## Documentation

- [Setup on Windows 11, running the API, and publishing updates](docs/SETUP-WINDOWS.md)
- [Original project brief](docs/PROJECT-BRIEF.md)
- [Architecture, key hierarchy and HTTP layer](docs/ARCHITECTURE.md)
- [Security model, threats and known limitations](docs/SECURITY.md)
- [Testing strategy and AI-agent test plan](docs/TESTING.md)
- [Roadmap, exit criteria and coverage of the brief](docs/ROADMAP.md)

## Quick start

Requires Node.js 22 or newer. On Windows PowerShell, use `npm.cmd` in place of `npm`; the setup guide explains why.

```
npm install
npm run typecheck
npm run build
npm test
```

## Run the API

```
npm run build
npm run start -w @original/api
```

The API listens on 127.0.0.1:4000 and prints a one-time setup code in the terminal. Stop it with Ctrl+C.

## Layout

- `packages/vault-crypto`: cryptography shared by the browser and the server.
- `apps/api`: backend. Configuration, server-side cryptography, TOTP, lockout, sessions, authentication flows, the HTTP layer, and a store interface.
- `assets/brand`: the ORIGINAL logo, used unchanged.
- `docs`: documentation.
- `.github/workflows`: continuous integration.
