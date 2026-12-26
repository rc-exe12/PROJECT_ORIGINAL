> Copied from the original project brief. The brief as provided ends at "Authentication verification", so the requirements after that point (backups, testing, interface) are tracked in [ROADMAP.md](ROADMAP.md).

# PROJECT ORIGINAL
## Advanced Private Password Management & Personal Security Vault

Act as a principal software architect, senior full-stack engineer, cybersecurity specialist, database administrator and premium UI/UX designer.

Your task is to design, develop, test and deliver a complete, production-quality personal password management application called **ORIGINAL**.

This is a single-owner, locally hosted personal security vault. It must securely store passwords, confidential information, recovery codes, API keys, secure notes and other sensitive credentials.

This is a real software engineering project, not a frontend prototype.

You must implement working functionality, connect the database, implement encryption, test authentication, implement backups and verify recovery.

Do not claim that a feature works unless it has actually been implemented and tested.

---

# 1. FINAL BRAND IDENTITY

Project name: ORIGINAL.

Use the uploaded barcode-style ORIGINAL logo as the official and final logo.

Do not redesign, replace or rename the logo.

Brand identity:
- Minimalist.
- Mysterious.
- Premium.
- Futuristic.
- Private and exclusive.

Color palette:
- Primary: Black (#000000).
- Secondary: Charcoal (#111111).
- Background: Dark graphite.
- Typography: White and soft grey.
- Accent: Orange (#FF6B1A).
- Secondary accent: Deep red.

The logo must appear on:
- Login page.
- Main dashboard.
- Navigation sidebar.
- Browser favicon.
- Loading screen.
- Application header.

Use the uploaded logo asset rather than recreating it with text.

---

# 2. TECHNOLOGY STACK

Use the following architecture.

Frontend:
- Next.js.
- React.
- TypeScript.
- Tailwind CSS.
- Framer Motion.

Backend:
- Node.js.
- NestJS.
- REST APIs.
- Strict request validation.

Database:
- MySQL 8.4 LTS.
- Prisma ORM.
- Database migrations.

Security:
- AES-256-GCM.
- Argon2id.
- WebAuthn/passkeys.
- TOTP-based MFA.
- Secure session management.
- Client-side encryption.

Infrastructure:
- Windows 11 local development environment.
- Local application hosting.
- Local MySQL server.
- HTTPS for the production local origin.
- Docker Compose where appropriate.
- Encrypted offline backups.

Keep the frontend, backend, database, cryptographic logic and backup system modular.

Do not introduce unnecessary cloud dependencies.

---

# 3. LOCAL HOSTING AND PRIVATE ACCESS

The application must run on my own computer.

Requirements:
- Local-only access by default.
- No public registration.
- No guest accounts.
- No public-facing API.
- No internet-accessible database.
- No router port forwarding.
- Bind application services to loopback interfaces.
- Restrict MySQL to local connections.
- Require authentication before accessing protected routes.
- Secure all API endpoints.
- Prevent unauthorized account creation.
- Implement automatic vault locking.

Use a secure local HTTPS origin.

Do not assume that hiding the URL provides security.

If remote access is introduced in the future, support access through a private VPN such as WireGuard rather than exposing the application publicly.

---

# 4. AUTHENTICATION SYSTEM

Build a robust authentication system.

Initial setup:
- Create one owner account.
- Configure the master password.
- Generate recovery material.
- Register trusted devices.
- Configure MFA.
- Generate the vault encryption key.

Login features:
- Master-password verification.
- Passkey support.
- Optional TOTP MFA.
- Trusted-device verification.
- Login attempt monitoring.
- Rate limiting.
- Temporary lockout after suspicious attempts.
- Secure session cookies.
- Session expiration.
- Logout from all devices.
- Automatic vault locking after inactivity.

Never store the master password.

Never send the master password to the backend.

Use a separate authentication verifier and vault encryption key.

Keep authentication and vault decryption as separate security operations.

---

# 5. ENCRYPTION ARCHITECTURE

This is the most important component.

Implement a zero-knowledge-style encryption design.

Use:
- AES-256-GCM for authenticated encryption.
- Argon2id for deriving a key-encryption key.
- Cryptographically secure random key generation.
- Unique nonces for every encryption operation.
- Secure key wrapping.
- Versioned encryption metadata.

Architecture:

1. Generate a random 256-bit vault data-encryption key.
2. Derive a key-encryption key from the master password using Argon2id and a unique salt.
3. Use the derived key to wrap the vault encryption key.
4. Encrypt each vault record in the browser.
5. Send only encrypted payloads to the backend.
6. Store ciphertext, nonce, authentication tag and required metadata in MySQL.
7. Decrypt records only after successful vault unlocking.

The master password must never be stored or transmitted to the server.

Do not store encryption keys in localStorage, sessionStorage, source code or environment variables.

Use memory-conscious key handling and clear key references when the vault locks, acknowledging browser memory limitations.

Use separate keys for:
- Vault encryption.
- Recovery key wrapping.
- Backup encryption.
- Authentication verification
