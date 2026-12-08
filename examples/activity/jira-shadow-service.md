# Recurring passive Jira shadow (experimental; default disabled)

The [one-shot pilot runbook](../../docs/activity-factory/pilot-runbook.md) is a distinct, manually invoked pilot; its approval does **not** authorize recurrence. This example ships an inert runner, not an enabled service or installer. No live requests or installation have been exercised by its tests. The human and tenant/data owner must separately approve recurrence, exact configuration/code revision, credentials, request budget, retention, destination, and transport before enabling it. If any precondition in the one-shot preflight is unresolved, stay blocked. Do not run this via an assistant or in an agent-recorded shell.

## Fixed configuration and manual installation boundary

The runner accepts exactly two arguments: the absolute path to a private JSON file and the approved lowercase SHA-256 digest of its **exact bytes**. No default paths, discovery, auto-install, config reload or credential lookup beyond the one explicitly named variable. Take the one-shot `JiraShadowConfig` (examples in the pilot runbook) with mode `list` and separate recurrence approval, and add these required properties:

```json
{
  "inboxPath": "/private/approved-task/inbox.sqlite",
  "intervalMs": 60000,
  "authorizationEnv": "JIRA_SHADOW_AUTHORIZATION"
}
```

These three fields are additions to the complete config, not a standalone file. Pin the full nonsecret config, including the absolute destination path and `approvedUntil`, in the approval record. Config is snapshotted once, including the project array. Changes require stopping the process and explicitly reviewing/reapproving the entire file and replacing the pinned digest; do not change the key or cutoff to bypass holds. The hash detects config mismatch, not local tampering by a trusted OS user. Verify paths, ownership, permissions, code revision and the actual account's JQL timezone with the owner; the runner cannot verify consent, identity or local isolation. Use one dedicated private inbox and exactly one writer; do not attach the triage CLI, view or any dispatcher. Files and DB sidecars require private storage; the CLI sets umask 077 but cannot repair existing file permissions.

Only after approval, a human can explicitly create the owner's executable service wrapper in that trajectory's `services/` directory, outside the repository, with the approved literal paths and digest. Illustrative **nonworking** template:

```sh
#!/bin/sh
exec /absolute/approved/node /absolute/repo/examples/activity/jira-shadow-service.ts /private/approved-task/config.json APPROVED_SHA256_HEX
```

The process must receive the complete official approved `Basic …` or `Bearer …` header through the named `JIRA_...` environment variable, privately provisioned by the operator to that process's environment, not embedded in the wrapper or shell command. No existing credential stores, token searches, or API-scoped fallbacks. If the host cannot provision it without exposing it to unrelated processes (including other agents), do not install; shared host-level environment is not isolation. The runner consumes the variable from its own environment, removes it there, creates no descendants, and does not persist or log auth. Trusted local OS user and trusted transport are prerequisites; process environment deletion is not forensic erasure. Use a pinned trusted Node runtime with its standard TLS-validating fetch, restricted egress to the approved site search endpoint, no request logging, tracing, core dumps, proxies/cookies/caching or automatic retries. No provider writes are permitted.

## Scheduling and stop behavior

- Immediate first invocation, serial subsequent calls, never parallel page drains. Interval must be 60–300 seconds and starts after the previous acquisition finishes. Each call follows the bounded one-shot contract (including HTTP pagination caps if present in the pinned revision). One-shot timeout is 10–30000 ms. No call starts unless its full timeout fits strictly before `approvedUntil`; the runner exits if the next wait would leave no such slot. Approval duration must itself be set conservatively by the operator to bound total calls and retention exposure. The runner is not a separate hard request-count budget or a remote revocation monitor.
- Retryable health uses exponential wait with a five-minute local cap and **never before** the recorded `retry_at` (provider Retry-After may be longer); success resets local backoff via health state. No rapid retries. Permanent hold, commit conflict, timeout or cancellation stops the runner. Timeout is terminal because a noncooperative transport may still be in flight. Inspect health locally; do not clear it or reset cursor to force progress. There is no catch-up gap skipping.
- No stdout doorbells, content, status dumps, task effects or decisions. Thrown setup/config/DB errors result in exit code 1 without raw error logging. Node/runtime warnings are not application results. All observations remain passive in the private ledger. Monitor via approved local human-only read-only inspection; prohibit host/model access to real item data, including tools and checkpoints. This is not an autonomous triage pilot.
- Stop/remove the wrapper, abort and wait for the process to terminate (SIGTERM/SIGINT cancel in-flight calls and sleeps), and check no outbound activity remains. Revoke the provider grant and remove the provisioned secret as required. Timeout/cancellation cannot undo already completed reads or commits. Approval expiry stops acquisition, **not retention**; follow the one-shot runbook for actual purge and restore handling. Quiesce before any approved checkpoint; by default prohibit backups/checkpoints of real data.
- Host service semantics may start a wrapper again on host restart or file change. Remove/disable it before shutdown or recovery unless restart behavior was explicitly approved; never rely on a stopped process as revocation. A new invocation checks the pinned expiry and durable health, but does not preserve an in-memory cadence across restarts. A new/updated wrapper may acquire immediately if no durable hold exists. No automatic reinstatement after restore; verify the exact approved path, cursor, configuration, retained copies and remaining budget, then explicitly reinstall only if separately approved.

Offline fake-only checks:

```sh
npm run check
node --test test/activity-jira-shadow-service.test.ts
```
