# Security model

This document says what ORIGINAL is designed to resist, what is built and tested now, and what is not protected yet. A password manager is only as strong as the device it runs on, so the limits matter as much as the controls.

## Assets

1. Vault contents: passwords, recovery codes, API keys, secure notes.
2. The master password.
3. The recovery key.
4. The vault key while the vault is unlocked.
5. The owner's sessions and authenticator seed.

## Adversaries considered

- Another device on the local network trying to reach the API.
- A web page open in your browser, trying to send requests to the API (cross-site request forgery, DNS rebinding).
- Someone guessing the master password through the sign-in form.
- Someone who copies the database.
- Someone who copies the whole data folder, including the server root key.
- Someone holding the recovery key but not the master password, or the reverse.

Out of scope: malware, keyloggers and administrators on your own computer, and physical access to an unlocked machine. No application can fully protect a compromised device.

## Controls and status

| Threat | Control | Status | Evidence |
|---|---|---|---|
| Remote network access | API binds to loopback only; configuration refuses other addresses | Built | Configuration tests |
| DNS rebinding | Host header allowlist | Allowlist built; enforced in 2b-HTTP | Configuration tests; HTTP tests pending |
| Cross-site request forgery | SameSite=Strict cookies and Origin checks on state-changing requests | Planned, 2b-HTTP | — |
| Online password guessing | Lockout after 5 failures, doubling up to 15 minutes, with Retry-After | Built | Lockout and sign-in tests |
| Replay of a TOTP code | Each code accepted once; codes at or before the last accepted step refused | Built | Sign-in tests |
| Guessing the setup code | 80 random bits; five wrong attempts lock setup until restart | Built | Setup tests |
| Offline password testing from a copied database | Verifiers stored as keyed HMAC, with the pepper in a separate key file | Built | Setup snapshot test |
| Stolen session token | Only the SHA-256 of the cookie is stored; idle (15 min) and absolute (12 h) expiry | Built at domain level; cookie flags in 2b-HTTP | Session tests |
| Sessions still open after logout | Logout and logout-everywhere revoke sessions | Built | Session tests |
| Server reads vault contents | Items encrypted in the browser; server stores ciphertext only | Crypto built; item API in 2d | Crypto tests; zero-knowledge canary test planned |
| Tampered or relocated ciphertext | AES-256-GCM with the record id as associated data | Built | Crypto tests |
| Server weakens password hashing | Client refuses Argon2id costs below the OWASP minimum configuration | Built | KDF tests |
| Secrets in logs or the audit trail | Audit records event type and metadata only | Built | Audit test |
| Owner locked out with no way back in | Recovery exempt from the lockout, still rate-limited | Planned, 2c | — |

## Limits that no code removes

1. **Offline guessing of the master password.** Anyone who has the wrapped vault key and the KDF parameters can guess the master password offline. The defences are a long master password and the Argon2id cost. The server root key does not help here, and it protects the verifiers only if it is kept apart from the database.
2. **A compromised computer.** Malware, a keylogger or an administrator can read the password as you type it, or read the vault after unlock.
3. **Memory.** JavaScript cannot guarantee that key material is erased. The vault key stays in memory while the vault is unlocked. Garbage collection, swap files and hibernation can leave copies behind.
4. **Recovery key custody.** The recovery key can reset the master password. Keep it offline, away from the computer, because whoever holds it can take over the vault.
5. **Lockout as a nuisance.** Someone who knows the owner's password can trigger lockouts by guessing wrong, which blocks the owner for a while. This is intentional, because the alternative is unlimited guessing. Recovery must therefore stay available while locked.
6. **Transport.** Until the HTTPS origin arrives in part 3, traffic is plain HTTP on loopback, and the authentication verifier is in that traffic. Other software already running under your account could read it, and could read the vault anyway.
7. **Single owner, no passkeys or trusted devices.** WebAuthn and trusted-device checks are deferred. Nothing protects you with them yet.
8. **Data is in memory.** Until the database arrives in part 3, restarting the API erases everything, and nothing is backed up.

## Operating guidance

- Keep the data folder out of cloud-synced backups, unless those backups are encrypted. It holds the server root key.
- Never commit `secrets/`, `.env` files, key files or backups. `.gitignore` excludes them, and CI will add secret scanning in part 5.
- Use a passphrase of at least five randomly chosen words for the master password.
- Store the recovery key offline, on paper in a secure place.
- Turn on two-factor authentication for your GitHub account, and keep this repository private.
