# Curupira-bot

Policy-driven contribution governance for open source projects. Version 0.3.1.

Curupira-bot is a GitHub App that evaluates pull request authors against GitHub-native issue assignments. It does not require contributors to become repository collaborators. It never merges a PR or changes issue assignments.

## Server-side repository allowlist

Before deploying v0.3.1, configure the new environment variable in the server's existing .env file:

```dotenv
ALLOWED_REPOSITORY_IDS=123456789,987654321
```

Replace the example IDs with the numeric GitHub IDs of your authorized repositories. To retrieve a repository ID using GitHub CLI, run `gh api repos/OWNER/REPOSITORY --jq '.id'`.

- An absent or empty value denies all repository events, including /help. The health endpoint remains available.
- A standalone `*` explicitly permits all repositories with valid IDs. Use only if you intend unrestricted hosting.
- Invalid values (repository names, nonpositive IDs, unsafe integers, empty entries, or mixing the wildcard with IDs) cause startup to fail.
- Whitespace around IDs is accepted; duplicate IDs are deduplicated.
- The allowlist is read at startup. Restart the service after editing .env.
- HMAC validation precedes the allowlist. Unauthorized but relevant signed webhooks receive HTTP 200 with "Repository not authorized" and a repository ID log entry; they never reach the bot's GitHub client or delivery cache.
- A fork PR is checked against the destination repository ID in the signed webhook, not the contributor's fork ID.
- The server-side allowlist is independent of each repository's .github/curupira-bot.yml. Repository maintainers cannot override it.

This limits application processing, not the ability to install the public GitHub App or send webhooks. It is not a network rate limiter. No additional GitHub permissions or subscriptions are required.

For Chico, set the allowlist before running your deployment script (which restarts the service); preserve the existing credentials and permissions. You can then check `journalctl -u curupira -n 30 --no-pager` for the startup mode/count. Test /help in an allowed and a non-allowed repository.

## Repository configuration

Commit the supplied **.github/curupira-bot.yml** to the default branch of each repository where the app is installed:

```yaml
authorization:
  mode: dry-run
  require-linked-issue: true
  require-open-issue: true
  require-author-assignment: true
  allow-maintainer-bypass: true
```

| Mode | Behavior |
| --- | --- |
| disabled | No audits or report updates. Existing reports remain unchanged. /help still works. |
| dry-run | Report unauthorized PRs; never close or block them. |
| enforce | Report and close unauthorized open PRs; never merge or automatically reopen them. |

The file is re-read from the **repository's default branch** at each audit, including just before a destructive action. Configuration in a fork or a PR's unmerged branch is never used. Changing the file requires no restart. There is no global enforcement switch: each installed repository opts in independently. Without the file, the safe v0.2.0 default is dry-run with all three requirements enabled and maintainer bypass disabled. The supplied example explicitly enables maintainer bypass; it includes only standard GitHub Maintain and Admin roles (not Write, Triage, Read or mere organization membership). Missing file/404 falls back to dry-run; other API errors or an invalid configuration stop that audit and are logged.

The zero-dependency parser supports a deliberately small YAML subset: a single authorization mapping, two-space indentation, plain unquoted mode names, true/false booleans, blank lines and comments. Duplicate keys, unknown settings, complex YAML, invalid values and files over 16 KiB are rejected. Do not use YAML anchors or aliases.

Rules apply to **all visible linked issues**. A PR referencing multiple issues must meet each enabled requirement for every issue. Cross-repository linked issues are always rejected when visible. Assigning a user to an issue grants authorization for that issue, not general write access. If require-linked-issue is false, having no linked issues passes; the other two requirements apply to linked issues that exist. Assignment and open-state requirements can be toggled separately.

## Workflow

1. Maintainer assigns an open issue to a contributor through GitHub.
2. Contributor opens a PR against the repository with a valid native link, e.g. `Closes #123`.
3. Curupira-bot checks all linked issues and their assignees. Authorized PRs stay open and ordinarily receive no comment.
4. Unauthorized PRs receive one bot-owned report, updated rather than duplicated on later audits.
5. The app revalidates open PRs when an issue is assigned, unassigned, closed or reopened. There is no need to edit the PR to trigger an assignment recheck.
6. In enforce mode, the bot publishes a reason, re-reads configuration and authority, closes only if the PR is still unauthorized and enforcement is still active, and updates the report to confirm closure. A failed closure is never reported as successful. Closed PRs must be reopened manually after authorization is restored.

PR events: opened, reopened, edited, ready_for_review, synchronize. Issue events: assigned, unassigned, closed, reopened. Listing of related open PRs is paginated, deduplicated and restricted to the installation's repository. PR events and issue-triggered checks share the same per-PR serialization. /help lists the commands and policy modes, but does not show the current repository setting.

The issue author cannot bypass assignment checks simply by creating an issue. The bot uses GitHub's native links, not arbitrary #number mentions. Closing keywords only work for PRs targeting the default branch; for another base branch use a GitHub-native manual link if supported. The installation token is scoped to the current repository and may not see other private repositories' links. The app is event-driven and does not periodically scan all existing PRs or react immediately to config-only changes, role changes, or manual link changes without an audited event. No branch protection required check is implemented. GitHub API eventual consistency and concurrent human actions mean validation and closure cannot be atomic. Keep dry-run enabled until live behavior is verified.

## GitHub App setup

On https://github.com/settings/apps/new (or organization settings):
- App name: curupira-bot (or a unique name when self-hosting).
- Webhooks active; use a public HTTPS endpoint ending in /webhook and a strong random webhook secret.
- Repository permissions: **Issues: read/write; Pull requests: read/write; Contents: read; Metadata: read** (automatic).
- Subscribe to **Issue comment**, **Pull request**, and **Issues**.
- Generate a private key and record the numeric App ID. Install on a test repository first. Approve permission changes on existing installations if prompted.

Contents read is required to retrieve policy; Pull requests write is required only for automatic closure. The app does not need Contents write, Administration or Actions permissions. No user authorization callback is needed.

## Run locally

Node.js 22+ is required; no npm dependencies or database.

```sh
cp .env.example .env
# Fill in the app ID, private key path and webhook secret. Keep credentials private.
chmod 600 .env curupira.private-key.pem
npm test
npm start
```

The default server listens on 127.0.0.1:3000. Use a public HTTPS reverse proxy or secure tunnel for GitHub webhooks. GET /health returns ok.

## Upgrade Chico from v0.2.0

Back up existing source, then copy the updated files into your local repository using the archive's paths. The .github policy belongs in each governed repository (not merely on Chico).

From the repository root on your Mac:

```sh
rsync -av --exclude='.git/' --exclude='.env' --exclude='*.pem' --exclude='node_modules/' ./ chico:/opt/curupira/
```

On Chico:

```sh
cd /opt/curupira
npm test
systemctl restart curupira
systemctl status curupira --no-pager
curl -fsS https://curupira.floresta.observer/health
```

Existing .env, private key, Nginx, TLS, systemd service name, and service user remain unchanged. Ensure the source files are readable by the curupira service user. No credentials are included in this release.

In GitHub App settings enable Contents read, confirm Pull requests read/write, and add the Issues event subscription. Keep Issue comment and Pull request enabled. Approve new permissions if prompted. Copy .github/curupira-bot.yml into the test repository's default branch. For testing as a maintainer, first set allow-maintainer-bypass: false, otherwise your own PRs are intentionally exempt. Keep mode: dry-run.

## Live validation checklist

| Test | Expected |
| --- | --- |
| PR with no linked issue | Unauthorized report, remains open |
| Open linked issue assigned to another user | Unauthorized report |
| Closed linked issue | Unauthorized report |
| Multiple linked issues, one not assigned to author | Unauthorized report |
| All linked open issues assigned to author | Authorized, no warning |
| Fork PR, no repository write permission, valid assignment | Authorized |
| Remove assignment on open authorized PR | Automatic unauthorized report without PR edit |
| Restore assignment while PR remains open | Existing report updated to Authorized |
| Close or reopen issue linked to an open PR | Automatic revalidation |
| Maintainer bypass true, Maintain/Admin PR | Authorized regardless of issue assignment |
| /help | Help reply even in disabled mode |
| Disabled policy | No new report or closure |
| Invalid policy | Error in logs, no closure |
| Enforce mode, disposable repository, unauthorized PR | Report and close |
| Enforce mode, authorized PR | Stays open |

After testing enforcement in a disposable repository, switch it back to dry-run if needed. Do not enable enforce on a production repository until the live checklist passes.

Follow logs with `journalctl -u curupira -f`. GitHub App Advanced / Recent deliveries shows webhook attempts. The server acknowledges before processing; inspect logs for completion or failure. Failed events can be redelivered manually. The app authenticates raw webhook bodies, ignores bot help comments, uses scoped installation tokens, and deduplicates delivery IDs in bounded process memory. There is no durable job queue; restart or failures can lose work. Automated tests use mocked API responses, not a live GitHub installation.

## API references

- https://docs.github.com/en/graphql/reference/pulls
- https://docs.github.com/en/graphql/reference/issues
- https://docs.github.com/en/rest/repos/contents
- https://docs.github.com/en/rest/collaborators/collaborators
- https://docs.github.com/en/rest/pulls/pulls
- https://docs.github.com/en/webhooks/webhook-events-and-payloads
- https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue

No software license has been selected yet.
