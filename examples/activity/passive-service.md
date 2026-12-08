# Recurring Confluence and GitHub passive shadows (offline evidence only; default disabled)

This is an inert runner, not an installed service. It composes the existing [Confluence](passive-shadows.md) and [GitHub](github-shadow.md) one-shot acquisitions; the Jira and Slack runners have separate contracts. The one-shot approval does **not** authorize recurrence. A human and the tenant/data owner must separately approve recurrence, exact code/config revision, credential principal and grants, scope, budget, destination, retention and expiry. No live requests or installation were tested. Do not run the live service through an assistant, agent-recorded shell, or shared environment.

## Fixed config and manual installation boundary

`passive-service.ts` accepts exactly two arguments: an absolute path to a private JSON file and the approved lowercase SHA-256 digest of its **exact bytes**. Use the complete corresponding one-shot config (including `mode: "list"`, canonical UTC `approvedUntil`, timeout, source key, cutoff and policy version) with the existing provider discriminator `approval: "confluence-metadata-shadow"` or `approval: "github-notification-shadow"`, plus these three required fields:

```json
{
  "inboxPath": "/private/approved-task/inbox.sqlite",
  "intervalMs": 60000,
  "authorizationEnv": "CONFLUENCE_SHADOW_AUTHORIZATION"
}
```

For GitHub use a `GITHUB_...` variable instead. The config file contains no secret; only provider-specific known fields are accepted. Pin its full bytes in the approval record. The file is read once, checked against the digest and snapshotted (including arrays). No default paths, discovery, auto-install, reload or credential lookup beyond the explicitly named environment variable. To change a config, stop the runner, review/reapprove the entire replacement, and update the pinned digest. The digest detects edits, not local tampering by a trusted OS user. Do not reset a cursor or change the source key to bypass a hold. Provider-specific constraints are validated by the one-shot before reads.

Verify paths, ownership, permissions, exact revision and provider identity before any installation. Use one dedicated private inbox with exactly one writer. Do not connect a triage CLI, view, dispatcher or other consumer to real item contents. The CLI sets umask 077 but cannot repair existing permissions. Only if explicitly approved, a human may create an executable wrapper outside this repository in the owner's `services/` directory, with reviewed literal paths and digest. Illustrative **nonworking** template:

```sh
#!/bin/sh
exec /absolute/approved/node /absolute/repo/examples/activity/passive-service.ts /private/approved-task/config.json APPROVED_SHA256_HEX
```

Provide the complete approved authorization header privately in the exact named environment variable: Confluence uses `Basic …` or `Bearer …`, GitHub uses `Bearer …`. Never put the secret in the wrapper, config or command. If the host cannot provision it without exposing it to unrelated processes (including other agents), stay blocked. No searches of existing credential stores or scope fallbacks. The process removes its own variable after reading it, creates no children, and does not persist or log auth. Deletion is not forensic erasure. Use the trusted pinned runtime, standard TLS-validating fetch, approved endpoint-only egress, and no request logging, tracing, core dumps, cookies, proxy caching or automatic retries. No provider writes or security investigation workflows are permitted; GitHub scope is ordinary collaboration notifications only.

## Schedule and stop conditions

- First invocation is immediate; serial subsequent invocations wait 60–300 seconds after completion. Each follows the one-shot read bounds (including the provider pagination caps). Timeout must be 10–30000 ms; the full timeout must fit strictly before expiry. If the next wait leaves no approved slot, exit. Approval duration must be conservatively bounded by the operator; this is not an independent hard request-count budget or remote revocation monitor.
- Retryable failures use exponential backoff with a five-minute local cap and never before the durable `retry_at` (provider delay may exceed five minutes). A success resets backoff. Startup also respects durable holds. Permanent hold, timeout, cursor commit conflict, cancellation, invalid clock or premature sleep wake stops recurrence. Timeout is terminal to avoid overlap with a noncooperative transport. No rapid retry or cursor skipping.
- No stdout doorbells, content or status dumps, task creation, decisions or dispatch. Uncaught setup/config/DB errors cause a silent exit code 1; Node/runtime warnings are not application results. Monitor only through approved human-only local inspection of health. Prohibit unrelated host/model access to real data, including tools and checkpoints. No autonomous triage.
- Stop/remove the wrapper, abort and wait for termination (SIGINT/SIGTERM cancel acquisition and sleeping), and check outbound activity ceased. Revoke the provider grant and remove the provisioned secret as required. Cancellation cannot undo already completed reads or commits. Expiry stops acquisition, **not retention**; follow provider/owner purge requirements including sidecars and restored copies. Default to prohibiting real-data backups and checkpoints.
- Host restart or wrapper changes may start it again. Disable/remove before shutdown or recovery unless restart behavior was approved. A new run checks pinned expiry and durable health but does not preserve in-memory cadence across restarts, and may acquire immediately when no durable hold exists. No automatic reinstatement after restore; verify approved paths, scope, cursor, retained copies and remaining budget before explicitly reinstalling.

## Offline checks

```sh
npm run check
node --test test/activity-passive-service.test.ts
```

Only fake fetch responses, in-memory SQLite and deterministic clocks are used. Tests cover pinned bytes, immutable snapshots, passive recurrence and deduplication, durable provider backoff, expiry, permanent hold, timeout and cancellation. The callable `runPassiveService` expects a trusted injected abort-aware transport and an existing inbox; its caller is responsible for establishing approval and binding that inbox to the approved destination. No CLI installation or live network access is part of these tests.
