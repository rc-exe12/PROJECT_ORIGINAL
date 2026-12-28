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
| DNS rebinding | Host header allowlist, enforced on every request | Built | HTTP protection tests |
| Cross-site request forgery | SameSite=Strict cookies, Origin check on state-changing requests, JSON-only bodies | Built | HTTP protection tests |
| Online password guessing | Lockout after 5 failures, doubling up to 15 minutes, with Retry-After | Built | Lockout and sign-in tests |
| Replay of a TOTP code | Each code accepted once; codes at or before the last accepted step refused | Built | Sign-in tests |
| Guessing the setup code | 80 random bits; five wrong attempts lock setup until restart | Built | Setup tests |
| Offline password testing from a copied database | Verifiers stored as keyed HMAC, with the pepper in a separate key file | Built | Setup snapshot test |
| Stolen session token | Only the SHA-256 of the cookie is stored; idle (15 min) and absolute (12 h) expiry; HttpOnly, Secure, SameSite=Strict cookie | Built | Session and HTTP tests |
| Sessions still open after logout | Logout and logout-everywhere revoke sessions | Built | Session tests |
| Server reads vault contents | Items encrypted in the browser; server stores ciphertext only | Built | Crypto tests; zero-knowledge canary test |
| Tampered or relocated ciphertext | AES-256-GCM with the record id as associated data | Built | Crypto tests |
| Server weakens password hashing | Client refuses Argon2id costs below the OWASP minimum configuration | Built | KDF tests |
| Secrets in logs or the audit trail | Audit records event type and metadata only | Built | Audit test |
| Flooding the API | Fixed-window rate limit per address; auth routes get a smaller allowance | Built | HTTP rate-limit test |
| Oversized or malformed requests | 256 KB body limit; strict schemas; stable error codes; no stack traces | Built | HTTP body and error tests |
| Responses cached by the browser | Cache-Control: no-store on every response | Built | HTTP header test |
| Password or MFA changed by someone holding only a session | Fresh step-up (password and current code) required; other sessions end | Built | HTTP account tests |
| Enrolment completed from another session | Pending enrolment bound to the session that started it | Built | HTTP account tests |
| Recovery key guessed | 256-bit key; route rate limited; wrong keys are audited | Built | HTTP recovery tests |
| Overwriting another editor's changes | Every write names the revision it was based on; a stale write is refused with the current revision | Built | HTTP item tests |
| Permanent deletion without consent | Purge needs a fresh step-up and an item already in the trash | Built | HTTP item tests |
| Plaintext reaching a response, a log or a stored row | Zero-knowledge canary test over every response, the stored rows and the console output | Built | Zero-knowledge canary test |
| Database theft | Only ciphertext, wrapped keys and keyed hashes are stored; the server root key sits in its own file | Built | Store contract tests; database dump leak check |
| Remote database access | The database address must be loopback; the API refuses any other host | Built | Database address tests |
| Lost updates under concurrency | Every transaction locks the VaultLock row first; removing the lock makes the tests fail | Built | Store contract and parallel HTTP tests; mutation check |
| Passwords and session cookies read on the network | HTTPS only, TLS 1.2 minimum; plain HTTP refused unless ORIGINAL_ALLOW_HTTP=1 is set | Built | HTTPS listener tests; real-process check, including a TLS 1.1 probe |
| Downgrade to plain HTTP in the browser | HSTS for one year, sent only over HTTPS; ORIGINAL_HSTS=off switches it off | Built; browser behaviour to confirm on your PC | HSTS header tests; real-process check |
| Untrusted certificate in the browser | mkcert's local CA is trusted on this PC only; the CA key and the server key stay in private folders | Built; browser trust to confirm on your PC | Real-process check with the mkcert root |
| Backup file stolen | Encrypted under a key from a passphrase of at least 16 characters (Argon2id), with the header authenticated; the server key inside is under the same protection | Built | Backup format tests; leak checks in the restore drill |
| Backup edited or substituted | Header and ciphertext are authenticated, and a read-back check runs before a backup is reported as done | Built | Backup format tests |
| Restore over a live vault | Refused unless the database is empty; the whole restore is one transaction | Built | Restore and command-line tests |
| Restore leaves the wrong server key behind | The key is staged, swapped in only after the database restore succeeds, and any previous key is kept aside | Built | Command-line test; restore drill |
| Script injected into the page | Content-Security-Policy allows scripts only from this origin, and only the page's own inline blocks, by hash; nothing loads from another origin | Built | Serving tests; real-process check of every hash |
| Cross-site request changes data | Only the web app's origin (localhost or 127.0.0.1) may send state-changing requests | Built | Serving tests; real-process origin check |
| Vault key kept in the browser | Held only in page memory as a non-extractable key; never in storage; cleared on lock, sign-out, session end and reload | Built | Client flow test |
| Master password kept in the browser | Used to derive a proof and a key; erased after use; never sent or stored | Built | Client flow test |
| Dangerous link in an item | Only http and https addresses become links; anything else is shown as text | Built | Helper tests |
| Password left on the clipboard | The page tries to clear the clipboard about 30 seconds after a copy | Best effort | Not testable here |
| Stolen session used to change the password or authenticator | Both need the master password and a current code again, checked by the server | Built | Account flow test |
| Stolen session used to delete items for good | Deleting for good needs the master password and a current code again | Built | Account flow test |
| Recovery key guessed or replayed | 256-bit key; the proof is checked on the server; recovery is rate limited; every change of password or recovery makes the previous key stop working | Built | Account flow test; recovery wrapped-key test |
| Recovery endpoint hands out the wrapped key | The wrapped recovery copy is returned only after the recovery key's proof is checked | Built | Recovery wrapped-key test |
| Vault left open at the computer | Locks after 5 minutes without input; lock and sign-out clear the key from memory | Built | Not testable here (browser timer) |
| Activity log reveals secrets | The log writes event names, times and addresses, and never passwords, codes or item contents | Built by design | Reviewed in the code, not tested separately |
| Owner locked out with no way back in | Recovery exempt from the password lockout, still rate-limited; recovery issues a new authenticator | Built | HTTP recovery tests |

## Limits that no code removes

1. **Offline guessing of the master password.** Anyone who has the wrapped vault key and the KDF parameters can guess the master password offline. The defences are a long master password and the Argon2id cost. The server root key does not help here, and it protects the verifiers only if it is kept apart from the database.
2. **A compromised computer.** Malware, a keylogger or an administrator can read the password as you type it, or read the vault after unlock.
3. **Memory.** JavaScript cannot guarantee that key material is erased. The vault key stays in memory while the vault is unlocked. Garbage collection, swap files and hibernation can leave copies behind.
4. **Recovery key custody.** The recovery key can reset the master password. Keep it offline, away from the computer, because whoever holds it can take over the vault.
5. **Lockout as a nuisance.** Someone who knows the owner's password can trigger lockouts by guessing wrong, which blocks the owner for a while. This is intentional, because the alternative is unlimited guessing. Recovery must therefore stay available while locked.
6. **Transport.** Until the HTTPS origin arrives in part 3, traffic is plain HTTP on loopback, and the authentication verifier is in that traffic. Other software already running under your account could read it, and could read the vault anyway.
7. **Single owner, no passkeys or trusted devices.** WebAuthn and trusted-device checks are deferred. Nothing protects you with them yet.
8. **Data is in memory.** Until the database arrives in part 3, restarting the API erases the owner account and everything in it, and nothing is backed up. Each restart prints a new setup code.
9. **Windows file modes.** The server root key is written with mode 0600, but Windows does not enforce POSIX file modes. Keep the project folder somewhere only your Windows account can read.
10. **Cookies on localhost.** Session cookies are marked Secure, so browsers send them only over HTTPS. Localhost is the exception that makes local use possible, and each browser must accept these cookies there. If one does not, sign-in will not persist in that browser. Confirm this when the web app arrives.
11. **Losing everything.** If the recovery key and the authenticator are both lost, the vault cannot be recovered. Keep the recovery key offline and somewhere safe. Changing the password replaces the recovery key, so save the new key as soon as it is shown.
12. **Deletion and rollback.** A session holder can delete items, and can replace an item with an older version of itself. The browser detects any change to an item's contents, but it cannot tell that an item was deleted or rolled back to an earlier version. Recording the latest revision in the browser would close the rollback gap, and that is planned for part 4.
13. **Database administrators.** Anyone with administrator rights on the database can read and change its rows, and could delete data or change the lockout counters. Items stay unreadable, because they are ciphertext. Keep the ORIGINAL database account separate from administrator accounts, and keep the database on this computer.
14. **Backup passphrases.** A backup is only as strong as its passphrase. Someone who has the file can guess passphrases offline, at the Argon2id cost for each guess. Use five or more random words, and keep the file apart from the passphrase. A backup is a complete copy of the vault, so a copy on removable media needs the same physical care as the live database.
15. **Restores need a stopped API.** A running API keeps the server key it started with. A restore underneath it would break sign-in until the API is restarted.
16. **Local certificate authority.** mkcert's CA is trusted on this PC, and it can sign certificates that your browser accepts. Anyone who gets its private key can impersonate local sites in your browser. Keep the CA folder private, and run `mkcert -uninstall` if you stop using ORIGINAL.
17. **HSTS and other local servers.** While HSTS is on, browsers treat every http://localhost address as HTTPS, including other local projects. Set ORIGINAL_HSTS=off if one of them needs plain HTTP.
18. **Plain HTTP fallback.** ORIGINAL_ALLOW_HTTP=1 starts the API without HTTPS and prints a warning. Use it only for local testing, never with real data.

## Operating guidance

- Keep the data folder out of cloud-synced backups, unless those backups are encrypted. It holds the server root key.
- Never commit `secrets/`, `.env` files, key files or backups. `.gitignore` excludes them, and CI will add secret scanning in part 5.
- Use a passphrase of at least five randomly chosen words for the master password.
- Store the recovery key offline, on paper in a secure place.
- Turn on two-factor authentication for your GitHub account, and keep this repository private.
19. **The page is code you run.** The browser runs the files in apps/web/out. Keep that folder private, rebuild after changes, and restart the API afterwards, because it reads the page when it starts.
20. **Automatic lock is a browser timer.** It locks the page after five minutes without input. It cannot lock a browser tab that has frozen, and it does not stop someone who uses the computer while you are at it.
21. **Recovery replaces everything at once.** It changes the password, the recovery key and the authenticator, and signs out every session. Save the new recovery key shown at the end.
22. **Browser click-through.** The browser code is tested against the live API, and the static build is checked for its policy. A click-through in Chrome or Edge on your PC is still needed.
23. **Deleting for good cannot be undone.** Once confirmed, the item is removed from the database, and no copy is kept.
