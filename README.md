# Curupira

A policy-driven contribution governance bot for open source projects.

Version 0.2.0 adds PR authorization in **dry-run mode only** and preserves `/help`. Curupira does not close, block, merge, or modify any pull request or issue. It only posts and updates conversation comments.

## Dry-run policy

On PR opened, reopened, edited, or marked ready for review, Curupira retrieves the current PR and its GitHub-native linked issues using GraphQL `closingIssuesReferences`. All linked issues visible to the installation must belong to the same repository, be open and have the PR author among their assignees. A PR with no linked issue is unauthorized. A bare mention such as `#123` does not count: use `Closes #123` on a PR targeting the default branch, or have a maintainer link the issue via GitHub.

Every PR author is evaluated, including maintainers and bots; no exceptions are enabled. Authorized PRs remain silent unless correcting an earlier warning. Unauthorized PRs receive one bot-owned report comment, which is updated on a subsequent check if the result changes. A failure to retrieve complete data is logged instead of reported as an authorization failure.

Assignment changes alone do not trigger a new audit yet: edit the PR description to recheck. Existing PRs are not scanned retroactively. No check-run, merge restriction, write to PR state, enforcement switch, or issue assignment is implemented. GitHub only interprets closing keywords for the default branch; the repository-scoped token can only see accessible linked issues. Dry-run results are not a security guarantee.

## Upgrade existing deployment on Chico

1. Download the v0.2.0 ZIP to your Mac and upload it using:

   `scp ~/Downloads/curupira-0.2.0.zip chico:/opt/`

2. On Chico, as root, create a staging directory and extract the archive:

   ```sh
   mkdir -p /opt/curupira-v020-stage
   unzip /opt/curupira-0.2.0.zip -d /opt/curupira-v020-stage
   cd /opt/curupira-v020-stage/curupira && npm test
   ```

3. Back up the current source, not the secrets:

   ```sh
   mkdir -p /root/curupira-v010-backup
   cp -a /opt/curupira/src /opt/curupira/test /opt/curupira/package.json /opt/curupira/README.md /root/curupira-v010-backup/
   ```

4. Install only the new source, tests and documentation:

   ```sh
   cp -a /opt/curupira-v020-stage/curupira/{src,test,package.json,README.md} /opt/curupira/
   cd /opt/curupira && npm test
   systemctl restart curupira
   systemctl status curupira --no-pager
   curl -fsS https://curupira.floresta.observer/health
   ```

   Existing .env, private key, Nginx, TLS, systemd and service account are unchanged. No dependency installation is needed.

5. In GitHub App settings for curupira-bot, under Permissions & events, keep Issues read/write, Pull requests at least read (existing read/write also works), and subscribe to **Pull request** in addition to **Issue comment**. Save changes. Approve updated permissions on the test installation if prompted. Dry-run does not need write permission on pull requests themselves if Issues write is retained.

6. Test with PRs targeting the default branch in the test repository:

   | Scenario | Expected |
   | --- | --- |
   | PR without a linked issue | Unauthorized report; stays open |
   | Linked issue without assignee | Unauthorized report; stays open |
   | Linked issue assigned to another user | Unauthorized report; stays open |
   | Linked open issue assigned to the PR author | Silent; stays open |
   | Correct the previously unauthorized PR, then edit its description | Existing report updated to Authorized |
   | Edit an unauthorized PR without changing authorization | No duplicate report |
   | Post /help | Help reply |

   Follow logs with `journalctl -u curupira -f`. Inspect the GitHub App Advanced / Recent deliveries tab for webhook failures. The 202 response acknowledges the event before background processing; the logs show whether processing succeeded.

7. Rollback if needed:

   ```sh
   cp -a /root/curupira-v010-backup/{src,test,package.json,README.md} /opt/curupira/
   rm -f /opt/curupira/src/policy.js /opt/curupira/test/policy.test.js
   systemctl restart curupira
   ```

   Remove the Pull request event subscription if desired. v0.1.0 ignores it regardless.


## Requirements

Node.js 22+, a GitHub account, and a public HTTPS endpoint forwarding to the local webhook server. No npm dependencies or database are needed.

## 1. Register a GitHub App

Open https://github.com/settings/apps/new (or the organization GitHub App settings).

- GitHub App name: `curupira` (choose a unique variant if taken).
- Homepage URL: your repository URL or GitHub profile URL.
- Disable request user authorization during installation; no callback URL needed.
- Enable webhooks. Set Webhook URL to `https://YOUR-PUBLIC-HOST/webhook`.
- Generate a webhook secret locally with `openssl rand -hex 32`. Use the same value in GitHub and `.env`.
- Repository permissions: **Issues: Read and write; Pull requests: Read**. Metadata read access is automatic. No Contents or Administration permissions needed. The issue-comment API supports ordinary PR conversation comments as well.
- Subscribe to **Issue comment** and **Pull request**.
- Choose **Only on this account** for initial testing.
- Create the app, copy its numeric App ID and generate/download a private key from its settings page.

## 2. Configure and run

From the project directory:

```sh
cp .env.example .env
```

Move the downloaded PEM file into this directory as `curupira.private-key.pem`. Edit `.env` with the actual App ID and webhook secret. Keep both files private:

```sh
chmod 600 .env curupira.private-key.pem
npm test
npm start
```

The server listens on `127.0.0.1:3000`. Test `curl http://127.0.0.1:3000/health` (returns `ok`).

For local testing, use an HTTPS tunnel or your own reverse proxy. For example, with an already installed ngrok client, run `ngrok http 3000` in a separate terminal and copy the HTTPS URL into the app's webhook settings, appending `/webhook`. The server and tunnel must remain running. If the public URL changes, update the webhook settings.

## 3. Install and test

In the GitHub App settings, choose **Install App**, select your account and a test repository, and install it. Open an issue or PR conversation and post a new comment containing `/help`.

Expected: `curupira[bot]` (or your chosen app name) posts a help table listing only `/help`. Other issue comments and edited comments are ignored. PR events trigger dry-run audits as described above.

For troubleshooting, inspect the app's Advanced / Recent deliveries page and the server logs. A webhook ping is acknowledged without a reply. A 202 response means the command was accepted for processing, not that the comment was successfully posted. On an API failure, inspect logs and manually redeliver the webhook or post a new command.

## Implementation notes

- Raw webhook bodies are authenticated with HMAC-SHA256 before parsing.
- App JWTs and repository-scoped installation access tokens are used for API requests.
- Bot comments are ignored to prevent loops.
- Duplicate delivery IDs are tracked in bounded process memory. This is a local MVP, not a durable queue; restarts or failures can lose work or permit duplicates.
- Automated tests use mocked GitHub API calls; live GitHub installation of v0.2.0 is not tested. Delivery and PR-event serialization are in-memory and assume one process.
- No license is selected yet; choose one before distributing publicly.

References: https://docs.github.com/en/graphql/reference/pulls and https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue and https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation and https://docs.github.com/en/webhooks/webhook-events-and-payloads#issue_comment
