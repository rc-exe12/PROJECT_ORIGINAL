# ORIGINAL

A private, local-only personal security vault for one owner. There is no public registration, no guest access and no cloud dependency. The design encrypts every item in the browser before it is sent, so the server only ever stores ciphertext.

> **Status: not yet runnable as an application.** The cryptography and the authentication logic are built and tested. The HTTP layer, database, web interface and backups are not built yet. See [docs/ROADMAP.md](docs/ROADMAP.md).

## Status at a glance

| Area | Status | Automated tests |
|---|---|---|
| Cryptographic core (`packages/vault-crypto`) | Built | 15 passing |
| Authentication logic: setup, sign-in, MFA, lockout, sessions, step-up, logout, audit | Built; no HTTP routes yet | 48 passing |
| HTTP API, cookies, startup setup code, entry point | Not built | — |
| Database (MySQL 8.4 with Prisma), encrypted backups | Not built; data is held in memory only | — |
| Password change, recovery, MFA enrolment and disable | Not built | — |
| Vault items | Not built | — |
| Web application (Next.js, logo, screens) | Not built | — |
| Continuous integration on Ubuntu and Windows | Added; not yet run | — |

## Documentation

- [Setup on Windows 11 and upload to a private GitHub repository](docs/SETUP-WINDOWS.md)
- [Original project brief](docs/PROJECT-BRIEF.md)
- [Architecture and key hierarchy](docs/ARCHITECTURE.md)
- [Security model, threats and known limitations](docs/SECURITY.md)
- [Testing strategy and AI-agent test plan](docs/TESTING.md)
- [Roadmap, exit criteria and coverage of the brief](docs/ROADMAP.md)

## Quick start

Requires Node.js 22 or newer.

```
npm install
npm run typecheck
npm run build
npm test
```

## Layout

- `packages/vault-crypto`: cryptography shared by the browser and the server.
- `apps/api`: backend. Configuration, server-side cryptography, TOTP, lockout, sessions and authentication flows, behind a store interface.
- `assets/brand`: the ORIGINAL logo, used unchanged.
- `docs`: documentation.
- `.github/workflows`: continuous integration.
