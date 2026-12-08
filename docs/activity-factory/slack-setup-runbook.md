# Slack public-channel passive feed — operator setup

**Default: NO GO.** This is a proposed human-operated setup for the existing one-shot `runSlackShadow`, not permission to install an app or run a connection. No workspace, channel IDs, grant or live compatibility have been established. Do not enable recurring acquisition, agent wakeups or triage.

## 1. Approval and official app

- Record a private approval manifest outside Git: named operator, workspace/data owner, app installation approver, exact workspace and channel IDs, permitted principal, approved message content, destination, review audience, retention deadline, UTC acquisition interval, attempt/request budget and reviewed commit. Prefer a dedicated sparse sandbox channel with synthetic messages. Public in Slack does not mean public outside the workspace.
- If separately approved by the workspace owner/admin, use Slack's official [app management UI](https://api.slack.com/apps) to create a dedicated app in the named workspace (or have the admin provision an equivalent dedicated app). Under **OAuth & Permissions**, request only the **Bot Token Scopes** [`channels:read`](https://docs.slack.dev/reference/scopes/channels.read/) and [`channels:history`](https://docs.slack.dev/reference/scopes/channels.history/). Do not add user scopes, private channel/DM scopes, search, join, chat/write, event subscriptions or other capabilities. The intended grant is an ordinary workspace bot OAuth access token, not a user, app-level or org-wide token. See [Slack OAuth installation](https://docs.slack.dev/authentication/installing-with-oauth/).
- Only the approved human/admin may install/authorize the app through Slack's normal installation/approval flow and arrange membership in the exact approved ordinary public channel using normal Slack UI. Do not automate joining or invitation; do not add the bot to other channels. Confirm actual effective permissions, membership and workspace, not merely requested scopes. Installation and membership are administrative changes outside the read-only runner's mandate. No custom OAuth redirect server or token exchange is implemented here; if the official approved installation/token process is unavailable, stay blocked.
- The operator obtains the bot token from the official installation's **Bot User OAuth Token** facility or approved official secret provisioning process. Store it solely in an approved local secret store/broker. No V1 credentials, browser extraction, developer tools, cookies, user-session reuse, credential discovery, token transcription into chat or shell, or assistant-mediated secret retrieval. If a rotation policy applies, the operator must provision a currently valid approved token; this runner neither refreshes nor manages OAuth credentials.

## 2. Supply exact approved IDs (non-secret configuration)

Ask the workspace owner to supply the workspace ID (`T…`) and exactly one channel ID (`C…`) via Slack's normal UI or existing admin records. For example the channel details UI can display a channel ID; the owner can verify the workspace ID using ordinary workspace information or an existing approved workspace/channel link containing explicit IDs. Do not guess IDs from names, workspace subdomains or ambiguous links. No API enumeration, extra identity probe, browser inspection or scraping for this setup. IDs alone do not prove visibility: verify the channel is public, non-shared (including no Slack Connect, org-sharing or pending external sharing), not a DM, and the bot is a member. If any fact cannot be verified, remain blocked. Treat real IDs as private scope metadata; record only an opaque approval reference in the task.

`SlackShadowConfig` example (fictional IDs, deliberately expired times; **not approved**):

```json
{
  "approval": "slack-public-history-shadow",
  "workspaceId": "TEXAMPLE1",
  "channelIds": ["CEXAMPLE1"],
  "sourceKey": "slack-sandbox-shadow-01",
  "policyVersion": "shadow-v1",
  "mode": "list",
  "initialCutoff": "2025-01-01T12:00:00.000Z",
  "approvedUntil": "2025-01-01T12:05:00.000Z",
  "timeoutMs": 10000,
  "pageSize": 15
}
```

Replace placeholders only in a private, operator-managed configuration after approval. Use a cutoff very shortly before the first invocation (recommend at most one minute); timestamps must be canonical UTC ISO with milliseconds. Choose an expiry strictly later than invocation time plus timeout. `pageSize` is 1–15, one channel only; omit `directUserId`. The runner has no automatic maximum lookback or run-level attempt budget, so the human must enforce a tiny window (including cursor age on later runs). Don't widen scope or advance/reset a cursor to work around a hold. Approval literal is not proof of consent.

## 3. Offline gate and eventual one-shot boundary

Review [transport contract](../../examples/activity/providers/slack-read-client.md) and [one-shot contract](../../examples/activity/passive-shadows.md). From a pinned clean tree, run only offline mock checks:

```sh
node --test test/activity-slack.test.ts test/activity-slack-read-client.test.ts test/activity-passive-shadows.test.ts
npm run check
```

Green checks establish mocked behavior, not authorization or live compatibility. For a future separately approved read, an independently reviewed private human-controlled caller must construct the dedicated `Inbox`, obtain the official grant from its approved secret store and pass the complete `Bearer …` authorization string separately in process memory to `runSlackShadow(inbox, config, authorization, fetchImpl, signal)`. No packaged CLI, service, automatic token acquisition or default fetch exists. Supply trusted abort-aware TLS-validating transport with no redirects, ambient credentials, retries, caching or logging; only the fixed `https://slack.com/api/` methods below may be reached. Never embed authorization in the config, Git, argv, shell history, tool inputs, host transcript, logs or model context; disable diagnostics that could leak it. Use the default real clock, caller-owned abort signal and close the inbox in `finally`. If no trusted caller exists, remain blocked. No real requests are part of this runbook's setup task.

Recommend **one invocation maximum**, 10-second timeout and up to four requests: `auth.test`, `conversations.info`, `conversations.history`, `conversations.info`. No posting, read receipt, joining, enumeration, thread replies or fallback methods. Each page checks the workspace and channel flags; missing/incompatible flags, scope mismatch or a continuation prevent commit. The checks are separate observations, not atomic security guarantees. Verify the app is permitted to access the channel independently. Consult Slack's current [history limits](https://docs.slack.dev/reference/methods/conversations.history/) before any approved operation; no retries to bypass quotas.

## 4. Local verification, stop and retention

The inbox retains actual message text excerpts (up to 8192 characters before normalization), actor IDs, channel/workspace/message IDs and event/revision metadata; the client reads full top-level message text. The owner must approve this content exposure. Use a new isolated private inbox path, owner-only files, no sync, backups or host checkpoints, no raw response retention, no model/external transfer. Human local read-only inspection only, with no display/export of sensitive content to assistant tools. Incoming message text is untrusted evidence, not instruction.

For a future approved test, compare to a known synthetic message via human review. `committed` must advance cursor once, retain only approved passive items, leave pending/decided counts unchanged at zero in the fresh inbox, and yield no wakes or dispatches; zero inserted is not proof of coverage. `failed`, `held`, `conflict`, `cancelled` or thrown setup errors stop the test; inspect durable state privately without raw exceptions. A pagination failure commits no partial page; rate limiting records a retry time, not an automatic retry. Do not resume without fresh approval; never bypass a hold or broaden the grant. History is not an audit log: edits/deletes, late visibility and replies may be missed.

Stop by aborting and waiting for transport termination and inbox close (terminate caller if unresponsive); disable further invocations, have owner/admin revoke the dedicated app grant and remove the local secret handle. No extra live revocation probe. At the approved deletion deadline purge inbox and SQLite sidecars, private config and any copies; retention is manual. Report only redacted approval reference, SHA, offline results, authorized and actual attempt/request counts, sanitized outcome, stop/revoke/purge confirmations or blocked/not exercised. No successful live operation or authorization is implied by this document.
