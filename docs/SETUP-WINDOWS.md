# Setup on Windows 11, and upload to a private GitHub repository

These steps use PowerShell on Windows 11.

## 1. Install the tools

Run these in PowerShell:

```
winget install --id OpenJS.NodeJS.LTS -e
winget install --id Git.Git -e
winget install --id GitHub.cli -e
```

Close and reopen PowerShell, then check the versions:

```
node -v
git --version
gh --version
```

Node must print v22 or newer.

## 2. Unzip and check the project

Right-click `original-vault-repo.zip`, choose Extract All, then open PowerShell in the extracted `original-vault-repo` folder and run:

```
cd "C:\path\to\original-vault-repo"
npm install
npm run typecheck
npm run build
npm test
```

Expected: typecheck and build finish without errors, and the tests report 15 passing in the crypto suite and 48 passing in the API suite.

Nothing in this project has run on Windows before this step. If a command fails, copy the full output and send it to me.

## 3. Create a private GitHub repository and upload

Sign in to GitHub from the command line. Choose GitHub.com and HTTPS, then sign in with the browser when asked. The GitHub CLI keeps its login in your Windows user profile, outside the project folder.

```
gh auth login
gh auth status
```

Set up the Git repository, then check what it will contain before the first commit:

```
git init -b main
git add .
git status --short
```

Read the list. It must not contain `secrets/`, `backups/`, `.env`, `server-root.key`, or any `.key`, `.pem`, `.pfx` or `.p12` file. If one appears, stop and send me the list. Do not commit.

Then commit, create the private repository, and push:

```
git commit -m "Initial commit: crypto core, authentication logic, documentation"
gh repo create original-vault --private --source . --remote origin --push
```

Open the repository in your browser to confirm it is private:

```
gh repo view original-vault --web
```

The page should show a lock icon and the word Private. Then open the Actions tab. The CI workflow runs on Ubuntu and Windows.

## Notes

- If `original-vault` already exists on your account, use another name, such as `original-vault-private`.
- The commit author comes from your Git settings. If they are not set, run `git config --global user.name "Your Name"` and `git config --global user.email "you@example.com"`, using the email on your GitHub account.
- `.gitattributes` keeps line endings as LF in the repository, so Windows will not create noisy diffs.
- Windows runners consume more of your included Actions minutes on private repositories. If that matters, delete the `windows-latest` entry in `.github/workflows/ci.yml`.
- Turn on two-factor authentication on your GitHub account before you upload anything.
- Never paste a GitHub token into a chat or into a file in this project.
