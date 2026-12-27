# Testing

## Run the tests now

From the project root, with Node.js 22 or newer. On Windows PowerShell, use `npm.cmd` in place of `npm`:

```
npm install
npm run typecheck
npm run build
npm test
```

`npm test` runs two Vitest suites.

| Suite | Tests | What it covers |
|---|---|---|
| `packages/vault-crypto/test/crypto.test.ts` | 15 | Argon2id determinism and Unicode normalisation; minimum KDF cost; AES-256-GCM round trip, tamper detection, associated-data binding and unique nonces; the key hierarchy (create, unwrap, password change, recovery, rotation); recovery-key checksum; password generator length and character-set rules; property tests with fast-check |
| `apps/api/test/` (domain logic) | 48 | TOTP against all six RFC 6238 vectors, plus the window rule; configuration guards (loopback only, origin rules, Host allowlist); transaction rollback and serialisation; lockout policy and timing; session expiry, token hashing and the step-up window; setup, including code limits and secrecy of stored records; sign-in, MFA ticket limits, step-up, logout and audit |
| `apps/api/test/http-flows.test.ts` | 11 | Setup over HTTP with real client crypto; cookie attributes; token kept out of JSON; sign-in with password and code; replayed codes; lockout with Retry-After; step-up; logout; logout-everywhere |
| `apps/api/test/http-protections.test.ts` | 13 | Host allowlist; Origin check; form posts refused; malformed and oversized JSON; unexpected fields not echoed; stack-free 404s; no-store and security headers; rate limits and window recovery |
| `apps/api/test/http-account.test.ts` | 9 | Password change with the vault key unchanged; step-up required; old password refused and new one accepted; other sessions ended; malformed payload; MFA turned off after step-up; authenticator replaced and the old one refused; enrolment bound to its session |
| `apps/api/test/http-recovery.test.ts` | 5 | Recovery while locked out; a foreign recovery key refused with no change; full recovery retires the old password, recovery key, authenticator and sessions; old authenticator refused; expired enrolment refused |
| `apps/api/test/http-items.test.ts` | 15 | Encrypted create and read; sessions required; duplicate and malformed input refused; revision checks, including two simultaneous saves; trash and restore; purge only from the trash and after a fresh step-up; audit view; the zero-knowledge canary test over responses, stored rows and logs |

Time-dependent logic uses a fake clock, so the tests run quickly and do not depend on real time.

Both suites run on Vitest. At this build, `npm audit` reports zero findings for runtime and development dependencies. The CI workflow fails the build if a runtime dependency has a high or critical advisory. Re-run `npm audit` before each release, because advisories are published continuously.

## Process-level check

The automated tests call the application in memory. Before each part is packaged, the compiled server is also started as a real process on 127.0.0.1. A script then performs a full setup and sign-in with real client crypto, sends hostile requests, logs out, and checks the server output for leaked secrets. In part 2b-HTTP this check passed 16 of 16 checks. The script is not in the repository yet. Part 4 adds a repeatable browser version with Playwright.

## Continuous integration

`.github/workflows/ci.yml` runs typecheck, build, tests and a runtime dependency audit on every push and pull request, on Ubuntu and Windows runners. The Windows job is the first real test of this project on Windows, so check its result after each push.

## Planned checks, by part

| Part | Check | Purpose |
|---|---|---|
| 3 | Repository contract tests | Same results on the memory store and on MySQL; owner-row locking under parallel wrong guesses |
| 3 | Backup and restore drill | An encrypted backup restores into an empty database and verifies |
| 4 | End-to-end tests with Playwright | Real browser flows against a test instance with disposable data |
| 5 | Static analysis and secret scanning | Semgrep, Gitleaks on the full history, npm audit |
| 5 | Dynamic scan | OWASP ZAP baseline against the running local app |
| 5 | Mutation testing | Stryker on crypto and authentication code, to show the tests catch real faults |

Note for part 5: the test files contain fake passwords, which secret scanners will flag. They need an allowlist entry, not a change to the tests.

## AI-agent testing

AI agents can find problems that scripted tests miss, but they are unreliable at proving that something works. So the rule is: an agent's finding is a lead. It becomes a bug only when a deterministic test reproduces it, and it is closed only when that test passes after the fix.

Two agent roles, each with a written charter:

1. **Functional explorer.** Uses the web app as a new owner would: setup, sign-in, creating and editing items, lockout, logout, recovery. Reports the steps taken, what it expected and what happened.
2. **Red-team agent.** Tries to break the controls: replaying codes, evading the lockout, forging Origin headers, reading vault data from API responses, rebinding DNS.

Rules for every agent run:

- Runs only against a local test instance on loopback, started with an empty data folder.
- Uses a disposable test owner and test items. It never touches a real vault, a real GitHub account or any production data.
- Has no internet access beyond what the test needs, and no credentials other than the test owner's.
- Every session is logged, so each finding can be replayed.
- A finding is closed only by a regression test that fails before the fix and passes after it.

Measures: findings reproduced compared with findings reported, false positives, and regression tests produced per finding.
