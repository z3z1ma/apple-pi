# Recurring passive Slack browser-session shadow (experimental, disabled by default)

This runner is inert on import and is not an installed service. A successful [browser login](slack-session.md) or one-shot approval does not authorize recurrence. Obtain separate approval from the human account holder and workspace/data owner for the pinned revision, exact single public unshared channel, session/profile, local destination, interval, expiry, request budget and retention. Do not enable if approval, applicable Slack policy, or any prerequisite is unresolved. The tests use only fake transport; no live browser is launched by them.

## Fixed configuration

The executable takes exactly two arguments: the absolute path of a private JSON file and the lowercase SHA-256 digest of its exact approved bytes. Illustrative nonworking config (replace all paths, identifiers, cutoff and expiry with approved values):

```json
{
  "approval": "slack-session-history-shadow",
  "mode": "list",
  "sourceKey": "approved-slack-source",
  "policyVersion": "approved-v1",
  "initialCutoff": "2026-01-01T00:00:00.000Z",
  "approvedUntil": "2026-01-01T00:10:00.000Z",
  "timeoutMs": 30000,
  "workspaceId": "TDEMO",
  "channelIds": ["CDEMO"],
  "pageSize": 15,
  "inboxPath": "/private/approved/inbox.sqlite",
  "sessionPath": "/private/approved/session.json",
  "browserProfilePath": "/private/approved/browser-profile",
  "intervalMs": 60000
}
```

Use exactly one dedicated inbox writer and one dedicated browser profile. Config is snapshotted, including its channel array. Pin the full nonsecret config in the approval record. The digest detects edits, not malicious local writers. Never put session credentials in config, logs or wrappers. There are no default paths, credential discovery or OAuth fallback. The CLI explicitly selects the configured browser profile, overriding any inherited `SLACK_BROWSER_PROFILE`. The jar must be a private owner-only regular file and match the workspace. The profile must already be privately provisioned for that same account/workspace by the human. The service does not capture, refresh or repair sessions. Do not modify the jar or profile while the service runs: the one-shot uses the initial jar snapshot, while the existing transport re-reads the file on each launch and may use an existing profile cookie. The operator must ensure that both refer to the approved account. Stop and explicitly review any replacement or change before restarting.

Review all paths, ownership and permissions (including parents, DB sidecars and profile contents), code and runtime locally with the owner. The CLI sets umask 077, but this does not repair existing permissions or isolate data from other same-user processes. Do not allow an assistant/model to access real content or credentials, including through tools, checkpoints, backups, traces, Chrome diagnostics, proxy logs or browser automation debug logging. Use trusted local OS and browser/runtime, no unrelated extensions or concurrent browser users. If these conditions cannot be ensured, stay disabled.

## Cadence and failure behavior

- First acquisition is immediate if eligible. Subsequent acquisitions are serial, separated by 60–300 seconds after cleanup. The existing one-shot registers and checks the pinned scope and durable health before its first fetch; a hold does not open the browser. It retains only complete bounded windows, in list mode. No page-draining retries; an incomplete window is held for review. Each eligible attempt can perform up to four scoped API calls (authentication, channel checks before/after, history); this does not bound browser background requests.
- Retryable failures wait exponentially, with a five-minute local cap, never before durable `retry_at` (which may be longer). Success resets health. Permanent holds, setup/open failure, timeout, conflict, cancellation, and insufficient remaining approved time stop recurrence. Do not clear a hold or reset cursor to bypass a gap. Browser cleanup completes before a subsequent acquisition starts.
- Each acquisition gets 10–30000 ms, **including** opening the browser lazily on its first fetch. No new acquisition starts unless that full timeout fits strictly before approval expiry. Browser startup, ordinary Slack web UI background activity and transport closing are not themselves hard-abortable under the existing transport. The deadline prevents late commits and subsequent acquisitions; a late launch is closed without making the pending API request. Cleanup can outlast the deadline or cancellation, and a hung browser may need operator intervention. This is not a guarantee of network silence precisely at expiry. If the approval requires strict egress confinement to the specific API methods or a hard wall-clock cut-off of all browser traffic, this transport is not suitable: launching the Slack client may trigger normal background web-app activity outside the scoped API reads.
- The runner emits no stdout doorbells, summaries or content, and has no dispatch, wake or task decisions. Thrown errors set exit code 1 without raw error logging; runtime warnings are not application results. The dedicated private inbox is the only application result destination. Do not attach the triage CLI, view or dispatcher. Human-only local read-only health inspection is separate from the runner.

## Manual installation boundary

No installer is supplied. Only after all prerequisites are met may an operator manually create a wrapper in the approved owner's service directory outside the repository, using literal reviewed paths and digest. Nonworking example:

```sh
#!/bin/sh
exec /absolute/approved/node /absolute/repo/examples/activity/slack-session-service.ts /private/approved/config.json APPROVED_SHA256_HEX
```

Do not start this through an assistant or agent-recorded shell. Host semantics may start a wrapper again after restart or file changes; remove/disable it before shutdown or recovery unless restart was explicitly approved. Cadence is not preserved across process restarts; a new invocation checks expiry and durable health. Never rely on a stopped process as revocation. To retire, disable/remove the wrapper, send SIGTERM/SIGINT, wait for browser and process cleanup, verify no remaining activity, revoke session and remove private jar/profile as required. Expiry stops recurrence, not retention. Purge the inbox and retained copies according to the approval; do not automatically reinstate after recovery or restore. No live service installation is part of this example.

Offline checks:

```sh
node --test test/activity-slack-session-service.test.ts
npm run check
```
