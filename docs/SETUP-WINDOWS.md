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
Test Files  15 passed (15)
Tests  116 passed (116)
```

## 4. Run the API

```
npm.cmd run start -w @original/api
```

The window shows the address and a one-time setup code:

```
ORIGINAL API is listening on http://127.0.0.1:4000
...
FIRST-RUN SETUP CODE (shown once, valid for 30 minutes)
    XXXX-XXXX-XXXX-XXXX
```

Leave this window open. Press Ctrl+C to stop the API.

To check that it answers, open a second PowerShell window and run:

```
curl.exe -i http://127.0.0.1:4000/api/status
```

You should see `HTTP/1.1 200 OK` and `{"initialized":false}`.

Three things to know:

- The owner account exists only in memory until the database arrives in part 3. Restarting the API erases it, and each start prints a new setup code.
- If the window reports `EADDRINUSE`, another program is using port 4000. Stop that program, or start the API on another port by setting `$env:ORIGINAL_PORT = "4001"` before the start command. Then use port 4001 in the address.
- The web app that uses the API arrives in part 4. Until then, check the API with the automated tests and with commands like the one above.

## Keeping data between runs (MySQL, optional for now)

Until the database arrives on your PC in part 3b, the API keeps data in memory. The database code is already in place: when `ORIGINAL_DATABASE_URL` is set to a `mysql://` address on this computer, the API stores everything there and checks the tables on start. Leave the variable unset to stay in memory.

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
