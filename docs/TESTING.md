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
| `apps/api/test/store-contract.test.ts` | 10 on the memory store, plus 12 on MySQL | The contract every vault store must meet: rollback, commit, 50 concurrent increments, 20 parallel wrong guesses, owner record round trip, sessions, items, audit order, setup and enrolment records, pruning. On MySQL also: data survives a new connection, and ids are case-sensitive |
| `apps/api/test/mysql-connection.test.ts` | 4 | The database address must be loopback, use mysql://, and name a database |
| `apps/api/test/https-policy.test.ts` | 6 | The HTTPS rules from the environment: a certificate pair, plain HTTP only with ORIGINAL_ALLOW_HTTP, a half-installed pair refused, the HSTS switch; HSTS sent for one year, and not sent by default |
| `apps/api/test/https-server.test.ts` | 3, skipped without openssl | A real HTTPS listener with a generated certificate: the API over HTTPS with HSTS and no caching; plain HTTP on the HTTPS port not answered; TLS 1.1 refused |
| `apps/api/test/web-assets.test.ts` | 4 | The inline script hashes: executable blocks only, each once; loading the built page; no web app means no page |
| `apps/api/test/web-serving.test.ts` | 7 | The page from memory with its policy (own script by hash, WebAssembly allowed, no eval, no inline scripts); /index.html; built assets; the API unchanged; unknown paths 404; origin allowlist; no page without a build |
| `apps/api/test/wrapped-key.test.ts` | 1 | The wrapped vault key goes to a signed-in browser only |
| `apps/api/test/web-client-flow.test.ts` | 2 | The web app's own client code against the live API: setup, sign-in with a code, item create, edit, conflict, trash, restore, sign-out, and a refused wrong password |
| `apps/api/test/web-helpers.test.ts` | 3 | Links only for web addresses; secret grouping; minimum master password length |
| `apps/api/test/recovery-wrapped-key.test.ts` | 1 | The wrapped recovery copy is given only to someone who holds the recovery key |
| `apps/api/test/web-account-flow.test.ts` | 1 | The page's own code against the live API: change the password (the old one is refused, the vault stays readable); change the authenticator (the old code is refused); recover with the recovery key from the password change (the old key is refused, the vault stays readable); delete for good with a fresh confirmation; read the activity log |
| `apps/api/test/web-audit-labels.test.ts` | 1 | Known activity events get plain names; unknown ones are shown as they are |
| `apps/api/test/backup.test.ts` | 9 | The encrypted file round trip; wrong passphrase; edited header; edited ciphertext; not a backup; short passphrase; no owner; no plaintext in the file; restore once into an empty store |
| `apps/api/test/restore-drill.test.ts` | 3 | Back up a live vault, restore it into an empty store, sign in with the original password and authenticator, and decrypt the items; no second restore; no plaintext in the backup |
| `apps/api/test/backup-cli.test.ts` | 7, MySQL only | The command line: backup, verify, no overwriting, mismatched passphrases, restore needs --yes, missing database address, wrong passphrase, restore into an empty database that keeps the previous key aside |
| `apps/api/test/http-concurrency.test.ts` | 1 | Ten parallel wrong passwords: exactly four are refused, and the fifth locks the account |
| `apps/api/test/http-items.test.ts` | 15 | Encrypted create and read; sessions required; duplicate and malformed input refused; revision checks, including two simultaneous saves; trash and restore; purge only from the trash and after a fresh step-up; audit view; the zero-knowledge canary test over responses, stored rows and logs |

Time-dependent logic uses a fake clock, so the tests run quickly and do not depend on real time.

To run the store and HTTP suites on a real MySQL server as well, set `ORIGINAL_TEST_DATABASE_URL` first. In PowerShell: `$env:ORIGINAL_TEST_DATABASE_URL = "mysql://user:password@127.0.0.1:3306/original_test"`. The tests create the tables from the migration files and empty them before each test, so use a database that holds nothing you need.

Both suites run on Vitest. At this build, `npm audit` reports zero findings for runtime and development dependencies. Two packages used only by Prisma's development tools (`effect` and `mysql2`) are pinned with npm overrides in `package.json` to versions that fix published advisories. Do not remove those overrides when Prisma is upgraded without rerunning this audit. The CI workflow fails the build if a runtime dependency has a high or critical advisory. Re-run `npm audit` before each release, because advisories are published continuously.

## Process-level check

The automated tests call the application in memory. Before each part is packaged, the compiled server is also started as a real process on 127.0.0.1. A script then performs a full setup and sign-in with real client crypto, sends hostile requests, logs out, and checks the server output for leaked secrets. In part 2b-HTTP this check passed 16 of 16 checks. The script is not in the repository yet. Part 4 adds a repeatable browser version with Playwright.

## HTTPS check as real processes (part 3c)

The compiled API was run three ways with the mkcert certificate. With no certificate it refused to start. With ORIGINAL_ALLOW_HTTP=1 it started over plain HTTP with a warning. With the certificate it served HTTPS. A check over TLS that trusted only mkcert's root passed 14 of 14: status, HSTS, no caching, no framework banner, setup with the printed code, cookie attributes (Secure, HttpOnly, SameSite=Strict, Path=/), the session across requests, sign-in with password and authenticator, logout, plain HTTP not answered, and a TLS 1.1 client refused. A direct probe with a TLS 1.1 client received the server's protocol_version alert. Browser trust is confirmed on your PC, not in the sandbox.

## Web app checks (part 4a)

The web app was built with the static export, then the compiled API served it over real HTTPS. The page loaded and matched the built file byte for byte. The policy allowed each of the page's seven inline scripts by hash, WebAssembly, and nothing else. Every script, the stylesheet and the logo loaded, and the status endpoint still answered. From the origin rules: https://localhost:4080 and https://127.0.0.1:4080 were accepted, and https://evil.example was refused with a 403. The client-code flow test covers the rest of the logic. A click-through in a real browser was not possible in the build sandbox, so it is still to be done on your PC.

## Account features checks (part 4b)

The compiled API served the rebuilt page over real HTTPS. Its security policy still allowed exactly the page's seven inline scripts, and nothing else. Without a session or from another origin, the account, activity and recovery endpoints refused every request. The account features run through the page's own code in the test suite, which covers the whole sequence against the live API. The idle lock and the screens themselves still need a click-through in a real browser on your PC.

## Restore drill as real processes (part 3b)

The drill ran with the compiled API and command line on MySQL 8.0, using two databases and two data folders. It seeded a live vault with two encrypted items, backed it up with the command line, verified the file, and restored it into an empty second database. It then refused a second restore, started the restored API, signed in with the original password and authenticator, and decrypted both items. It also exercised the hidden passphrase prompt in a pseudo-terminal, and searched the backup file, both databases and the logs for leaks. Every check passed. The automated drill runs in CI on MySQL 8.4. The Docker file has been checked for structure but not run, because Docker was not available in the build sandbox.

## Mutation check (part 3a)

The row lock in the MySQL store was removed on purpose, and the two concurrency tests failed on both runs, losing updates. With the lock restored, all 12 MySQL contract tests passed again. The tests therefore detect the fault they exist to catch.

## Continuous integration

`.github/workflows/ci.yml` runs typecheck, build, tests and a runtime dependency audit on every push and pull request, on Ubuntu and Windows runners. A second job runs the whole API suite against a MySQL 8.4 service container. The Windows job is the first real test of this project on Windows, so check its result after each push.

## Planned checks, by part

| Part | Check | Purpose |
|---|---|---|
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
