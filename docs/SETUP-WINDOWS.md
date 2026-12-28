# Setup on Windows 11

These steps use PowerShell. Run them in a normal window, not one opened as administrator. Each command runs from the project folder, `C:\dev\original-vault-repo`.

## 1. Install the tools (once)

```
winget install --id OpenJS.NodeJS.LTS -e
winget install --id Git.Git -e
winget install --id GitHub.cli -e
```

Close PowerShell and open it again. Then `node -v` should print v22 or higher.

## 2. Get the project

Extract the zip into `C:\dev`, so the folder becomes `C:\dev\original-vault-repo`. To update a copy you already have, extract the new zip into the same folder. Files with the same names are replaced, and your `.git` history is untouched.

From PowerShell, the extraction command is:

```
tar -xf "$env:USERPROFILE\Downloads\original-vault-2b-http.zip" -C C:\dev\original-vault-repo
```

## 3. Install, test and build

```
cd C:\dev\original-vault-repo
npm.cmd install
npm.cmd test
npm.cmd run build
```

PowerShell runs `npm` through a script that is blocked by default, so these commands use `npm.cmd`. The end of the test output should show:

```
Test Files  1 passed (1)
Tests  15 passed (15)
Test Files  26 passed | 2 skipped (28)
Tests  154 passed | 10 skipped (164)
```

The API lines can differ by three tests. The HTTPS listener tests skip unless `openssl` is on your PATH. Without it the API lines read `Test Files  26 passed | 2 skipped (28)` and `Tests  154 passed | 10 skipped (164)`; with it, they read `Test Files  27 passed | 1 skipped (28)` and `Tests  157 passed | 7 skipped (164)`.

## 3b. Create the HTTPS certificate (once)

The API serves HTTPS only, so everything between your browser and the API is encrypted. mkcert creates a certificate that Windows and your browser trust. Its private key stays on this PC.

Install mkcert, then trust its local certificate authority. Windows may ask you to confirm, so accept:

```
winget install --id FiloSottile.mkcert -e
mkcert -install
```

Create the certificate files inside the project. They are git-ignored:

```
New-Item -ItemType Directory -Force C:\dev\original-vault-repo\apps\api\certs | Out-Null
mkcert -cert-file C:\dev\original-vault-repo\apps\api\certs\local-cert.pem -key-file C:\dev\original-vault-repo\apps\api\certs\local-key.pem localhost 127.0.0.1 ::1
```

Restart Chrome or Edge once. The API now starts on HTTPS. Without these files it refuses to start, unless you set `$env:ORIGINAL_ALLOW_HTTP = "1"`, which is for local testing only.

After you start the API (section 4), open `https://localhost:4000` in Chrome or Edge. You should see the ORIGINAL setup page with a padlock and no warning. If the browser warns, send me the message.

Two things to know:

- Browsers remember HSTS for a year. While the API sends it, which is the default, your browser treats every `http://localhost` address as HTTPS, including other local projects. If another project needs plain HTTP on localhost, start the API with `$env:ORIGINAL_HSTS = "off"`.
- Keep the folder `apps\api\certs` private, and keep the folder that `mkcert -CAROOT` prints private too. The CA key can sign certificates that your browser will trust, so never share it or put it in a synced folder.

## 4. Run the API

```
npm.cmd run start -w @original/api
```

The window shows the address and a one-time setup code:

```
ORIGINAL API is listening on https://127.0.0.1:4000
...
FIRST-RUN SETUP CODE (shown once, valid for 30 minutes)
    XXXX-XXXX-XXXX-XXXX
```

Leave this window open. Press Ctrl+C to stop the API.

To check that it answers, open a second PowerShell window and run:

```
curl.exe -i https://localhost:4000/api/status
```

You should see `HTTP/1.1 200 OK` and `{"initialized":false}`.

Three things to know:

- Without a database the owner account exists only in memory, so restarting the API erases it. Section 4a keeps the data in MySQL.
- If the window reports `EADDRINUSE`, another program is using port 4000. Stop that program, or start the API on another port by setting `$env:ORIGINAL_PORT = "4001"` before the start command. Then use port 4001 in the address.
- The web app that uses the API arrives in part 4. Until then, check the API with the automated tests and with commands like the one above.

## 4a. Keep the data in MySQL (Docker)

Until now the API has kept its data in memory, so restarting it erased the owner account. Docker runs MySQL 8.4 on your PC and keeps the data between runs.

Start Docker Desktop and wait until it reports that it is running. Then, in the project folder:

```
Copy-Item .env.example .env
notepad .env
```

Replace `MYSQL_ROOT_PASSWORD` and `MYSQL_PASSWORD`. Generate each value with this snippet, which prints 48 random hex characters:

```
$bytes = New-Object byte[] 24
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
```

Start MySQL and wait for `healthy` in the status column, which takes about 30 seconds the first time:

```
docker compose up -d
docker compose ps
```

Create the tables. Replace the placeholder with the `MYSQL_PASSWORD` value from `.env`:

```
$env:ORIGINAL_DATABASE_URL = "mysql://original_app:PASTE_MYSQL_PASSWORD_HERE@127.0.0.1:3307/original"
npm.cmd run db:migrate -w @original/api
```

Start the API in the same window. It should print `Storage: MySQL database "original"`:

```
npm.cmd run start -w @original/api
```

`ORIGINAL_DATABASE_URL` lasts only for the window where you set it. A new window needs it set again.

### Backups

A backup can be made while the API runs or stopped. You will be asked for a passphrase twice. Use at least 16 characters; five random words work well. Nothing appears on screen as you type.

```
npm.cmd run backup -w @original/api -- --out "$env:USERPROFILE\Documents\ORIGINAL backups\vault-$(Get-Date -Format yyyy-MM-dd).originalbackup"
```

Check that the file opens with its passphrase:

```
npm.cmd run backup:verify -w @original/api -- --in "$env:USERPROFILE\Documents\ORIGINAL backups\vault-2026-12-27.originalbackup"
```

Copy the file to a USB drive or another location, and keep the passphrase apart from it. Anyone with both can read your vault.

### Restore

A restore writes a whole vault, so it works only on an empty database, and the API must be stopped first. To rehearse without touching live data, use a second database with its own port and data folder:

```
$env:ORIGINAL_MYSQL_PORT = "3308"
docker compose -p original-rehearsal up -d
$env:ORIGINAL_DATABASE_URL = "mysql://original_app:PASTE_MYSQL_PASSWORD_HERE@127.0.0.1:3308/original"
npm.cmd run db:migrate -w @original/api
$env:ORIGINAL_DATA_DIR = "C:\dev\rehearsal-data"
npm.cmd run restore -w @original/api -- --in "$env:USERPROFILE\Documents\ORIGINAL backups\vault-2026-12-27.originalbackup" --yes
```

Start the rehearsal API with `$env:ORIGINAL_PORT = "4001"` and `npm.cmd run start -w @original/api`, then sign in at `https://localhost:4001`. When you finish, remove the rehearsal database with `docker compose -p original-rehearsal down -v`. That deletes the rehearsal data only.

To restore onto your real database, first stop the API and confirm that `backup:verify` passes. Then run `docker compose down -v`, `docker compose up -d`, `db:migrate`, and the restore command above, using port 3307 and your normal data folder. The `down -v` command deletes the live database, so run it only after a backup has passed verification.

If `npm error` lines appear after a command fails, npm is only reporting the exit code. The message printed above them is the real cause.

## 4c. Use the web app

Keep the API window open, then open `https://localhost:4000` in Chrome or Edge. The first time, the page asks for the setup code shown in the API window. Then:

1. Type the setup code and choose a master password of at least 12 characters. Nothing can recover this password for you, so keep it somewhere safe. It unlocks everything.
2. Save the recovery key the page shows. It is the only way back in if you forget the master password. It is shown only once, so write it down or store it somewhere safe, away from this computer.
3. Add ORIGINAL to your authenticator app: choose the option to enter a key, type the key the page shows, then type the 6-digit code the app shows.

After that, sign in with your master password and then the 6-digit code. In the vault you can add, edit, search, copy and move items to the trash, and restore them from there.

Things to know:

- The vault key lives only in the browser's memory. Locking the vault, signing out or reloading the page clears it.
- After you copy a password, the page tries to clear the clipboard about 30 seconds later. Browsers do not always allow this, so do not rely on it.
- If the setup code has expired, stop the API window with Ctrl+C, start it again, and use the new code.
- Changing the web app and running `npm.cmd run build` is not enough on its own: restart the API afterwards, because it reads the page when it starts.

## 4d. Account and security

Open your vault and choose **Account** at the top. Each sensitive change asks for your master password and a code from your authenticator again. Every code works once, so when two changes come one after the other, wait for the next code.

- **Master password:** enter your current password and a current code, then the new password twice. The page then shows a new recovery key. Save it, because the old one stops working. Your items stay as they are, and your other sessions are signed out.
- **Authenticator:** enter your current password and a current code, then add the new key to your authenticator app. Confirm it with a code from the new app. The old authenticator stops working once you confirm.
- **Activity:** shows recent sign-ins and changes, with their times. Passwords, codes and item contents are never recorded.
- **Forgot your master password:** on the sign-in page, choose "Forgot your master password? Use your recovery key". Enter the recovery key you saved, then a new password. You get a new recovery key and a new authenticator key, and your items stay as they are.
- **Delete for good:** in the trash, choose an item, then **Delete for good**. Enter your password and a code. This cannot be undone.
- **Automatic lock:** after 5 minutes without any mouse or keyboard input, the vault locks and asks you to sign in again.

Keep your recovery key and your phone safe. Without them, a forgotten password cannot be recovered.

## 5. Publish an update to GitHub

Run these from `C:\dev\original-vault-repo`:

```
git status --short
git add .
git commit -m "Describe the change"
git push
```

Read the `git status` list before the commit. It must not include `secrets/`, `backups/`, `.env`, `server-root.key`, or any `.key`, `.pem`, `.pfx` or `.p12` file. If one appears, stop and send me the list.

Check the Actions tab on GitHub after each push. A green check means the typecheck, build and tests passed on Ubuntu and Windows.

## Notes

- If Git asks who you are, set your name and the email on your GitHub account: `git config --global user.name "Your Name"` and `git config --global user.email "you@example.com"`.
- `.gitattributes` keeps line endings as LF in the repository, so Windows does not create noisy diffs.
- Windows runners use more of your included Actions minutes on private repositories. If that matters, delete the `windows-latest` entry in `.github/workflows/ci.yml`.
- Keep two-factor authentication on for your GitHub account.
- Never paste a GitHub token into a chat or into a file in this project.
