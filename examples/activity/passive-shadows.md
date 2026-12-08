# Slack and Confluence one-shot passive shadows (offline evidence only)

Slack here means public-channel history, not the signed-in operator’s personal notifications. See the [supported personal attention API gap](../../docs/activity-factory/slack-personal-attention.md).

`runSlackShadow` and `runConfluenceShadow` are importable one-shot functions, not a CLI or service installer. They compose the existing provider clients, normalization adapters, and SQLite inbox. No live requests have been made in validating these runners. There is no default transport, credential lookup, provider write, service registration, doorbell, triage, dispatch, automatic retry or cursor reset.

## Trusted operator contract

Each invocation requires an existing inbox, a typed operator config, separate authorization string, explicitly injected fetch implementation (trusted and abort-aware), and an abort signal. Optional clock injection is for deterministic testing. Config is not an authorization authority: approving access to a particular tenant/channel/space, principal, inbox storage, retention and expiry remains an external operator responsibility. No live deployment permission follows from these examples.

Common config fields:

- `mode: "list"` (all other modes refused by both runner and inbox registration)
- `sourceKey`, `policyVersion`, `initialCutoff` (canonical UTC ISO timestamp, not future)
- `approvedUntil` (canonical UTC ISO timestamp), `timeoutMs` (10–30000; must fit strictly before expiry)

Slack-specific config: `approval: "slack-public-history-shadow"`, `workspaceId`, `channelIds` (exactly one approved public, non-shared channel), `pageSize` (1–15), optional `directUserId`. The client checks workspace and channel visibility before and after reading history. The runner **retains message text excerpts and actor IDs**; this is not metadata-only. Direct mentions remain passive. See [Slack client limitations](providers/slack-read-client.md) and [human-only official app setup runbook](../../docs/activity-factory/slack-setup-runbook.md).

Confluence-specific config: `approval: "confluence-metadata-shadow"`, exact HTTPS `origin`, `tenantId`, `spaceIds` (1–32 approved numeric IDs), `pageSize` (1–100), `overlapMs` (0–86400000). Titles, version metadata and derived page URLs are retained, page bodies are not. Origin-to-tenant binding must be verified by the operator. The client refuses incomplete current-page scans, including invalid or cap-exceeding native pagination, even when the date filter would select few rows. See [Confluence client limitations](providers/confluence-read-client.md).

## Outcome and recovery

Only one complete bounded adapter page/window is accepted per call. Slack performs up to four read/check requests; Confluence drains up to 20 scoped metadata requests (1,000 raw rows and 1 MiB total decoded bytes); only complete drains are accepted. An invalid or incomplete window is held for operator review, without accepting partial rows or advancing the cursor. On success, normalized items and cursor commit atomically using cursor-version compare-and-swap; duplicates are suppressed. Changed scope, mode, policy version or cutoff is rejected for an existing key. A changed approval expiry does not change the scope fingerprint. The raw authorization string is never registered or persisted by the runner. Payload contents are still sensitive: do not use privileged or mixed-sensitivity channels or spaces, and protect the database and backups.

Results are `committed` (with inserted count), `conflict` (another writer advanced), `held` (existing health state blocks acquisition), `cancelled`, or `failed` (sanitized error code). Invalid configuration or source drift throws before reads. Permanent failures hold; transient ones record a retry time at least one minute later, respecting provider rate-limit delay. No internal retry loop follows. An aborted or timed-out acquisition does not commit items/cursor; a transport that ignores abort may still run externally, so it must not be supplied in operational use. Health and cursor state are durable; do not bypass a held source by silently resetting or changing its key. No completeness guarantee for late visibility, edits/deletions, indexing delays or provider behavior is established.

## Offline verification

```sh
node --test test/activity-passive-shadows.test.ts
npm run check
```

The tests inject fabricated HTTP responses only. They exercise passive persistence and deduplication, scope drift and approval checks, incomplete-window holds, retry backoff, credential/body omission, cancellation and timeout. No services are installed or tasks dispatched.
