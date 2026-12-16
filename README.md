# Curupira

A policy-driven contribution governance bot for open source projects.

Version 0.1.0 implements only `/help`. It replies to new human comments containing exactly `/help` (surrounding whitespace allowed) on GitHub issues and pull requests. No PRs are closed, no assignments changed, and no contribution rules enforced.

## Requirements

Node.js 22+, a GitHub account, and a public HTTPS endpoint forwarding to the local webhook server. No npm dependencies or database are needed.

## 1. Register a GitHub App

Open https://github.com/settings/apps/new (or the organization GitHub App settings).

- GitHub App name: `curupira` (choose a unique variant if taken).
- Homepage URL: your repository URL or GitHub profile URL.
- Disable request user authorization during installation; no callback URL needed.
- Enable webhooks. Set Webhook URL to `https://YOUR-PUBLIC-HOST/webhook`.
- Generate a webhook secret locally with `openssl rand -hex 32`. Use the same value in GitHub and `.env`.
- Repository permissions: **Issues: Read and write**. Metadata read access is automatic. No Contents or Administration permissions needed. The issue-comment API supports ordinary PR conversation comments as well.
- Subscribe to **Issue comment**.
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

Expected: `curupira[bot]` (or your chosen app name) posts a help table listing only `/help`. Other comments and edited comments are ignored.

For troubleshooting, inspect the app's Advanced / Recent deliveries page and the server logs. A webhook ping is acknowledged without a reply. A 202 response means the command was accepted for processing, not that the comment was successfully posted. On an API failure, inspect logs and manually redeliver the webhook or post a new command.

## Implementation notes

- Raw webhook bodies are authenticated with HMAC-SHA256 before parsing.
- App JWTs and repository-scoped installation access tokens are used for API requests.
- Bot comments are ignored to prevent loops.
- Duplicate delivery IDs are tracked in bounded process memory. This is a local MVP, not a durable queue; restarts or failures can lose work or permit duplicates.
- Automated tests use mocked GitHub API calls; live GitHub installation is not tested.
- No license is selected yet; choose one before distributing publicly.

References: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation and https://docs.github.com/en/webhooks/webhook-events-and-payloads#issue_comment
