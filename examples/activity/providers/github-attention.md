# GitHub personal notifications (passive)

The personal attention runner calls GitHub's [List notifications for the authenticated user](https://docs.github.com/en/rest/activity/notifications#list-notifications-for-the-authenticated-user) REST endpoint, `GET https://api.github.com/notifications`, using an explicitly supplied, authorized account credential. It requests unread notifications (`all=false`) without narrowing to participating-only notifications (`participating=false`), so GitHub subscriptions and watches remain in control of relevance. It does not enumerate repositories or read issue/PR/discussion bodies, comments, or diffs, follow subject links, alter subscriptions, mark notifications read, or dispatch work.

GitHub documents classic personal access tokens with `notifications` or `repo` scope for this endpoint; fine-grained personal access tokens and GitHub App tokens are not supported by this endpoint. Prefer the least privilege compatible with your approved ordinary-collaboration account. Operator approval must bind the actual credential identity to `accountKey` (a non-secret stable label, not an API-verified identity), the provider's native subscription scope, local retention and expiry. Do not connect an account whose notifications include sensitive/security or offensive workflows: the ordinary subject-type and reason allowlist excludes security-alert types/reasons, but is not a content-sensitivity classifier. No credentials have been obtained or live requests made to verify this example.

## Configuration and execution

The importable runner `runGitHubAttention` is in `examples/activity/github-attention.ts`; its injected transport and adapter are in this directory. The existing recurring wrapper `examples/activity/passive-service.ts` accepts a SHA-256-pinned absolute configuration path and digest. The new configuration shape is:

- `approval: "github-personal-notifications"`, `mode: "list"` (only passive persistence)
- `accountKey`: operator-attested identity label, 1–128 ASCII letters/digits/underscore/dot/hyphen, beginning with a letter/digit
- `sourceKey`, `policyVersion`, `initialCutoff`, `approvedUntil`, `timeoutMs`: existing passive settings; cutoff/expiry are canonical UTC ISO strings with milliseconds, timeout 10–30000 ms
- `pageSize`: 1–100, `maxPages`: 1–10; at most 1,000 raw notifications and 1 MiB decoded response per request
- recurring wrapper only: `inboxPath` (absolute destination), `intervalMs` (60000–300000), `authorizationEnv` (an operator-approved `GITHUB_...` variable containing `Bearer ...`, never embedded in config)

No organization/repository list is needed or accepted by the recurring wrapper for this approval. The existing repository-scoped `github-notification-shadow` is a separate legacy tool, not personal attention. The new adapter identifier is `github-attention`; changing identity or bounds for an existing source key is rejected rather than silently reusing an old cursor. Use a separately approved source when migrating from legacy scans.

## Incremental and read-only behavior

The adapter freezes a `before` timestamp at each poll and queries since one second before the last durable watermark (initial cutoff on the first poll). The cutoff is also enforced locally. A one-second overlap catches boundary timestamps; only rows earlier than the frozen endpoint and at/after the initial cutoff are retained. The complete bounded drain commits observations and the next watermark atomically; a cap overflow, invalid continuation, duplicate thread ID, timeout or other read failure prevents partial commitment. Stable notification thread ID and content/update revision hashes deduplicate replay. Only ordinary issue/PR/discussion collaboration reasons are retained, with title, repository label, subject type, reason, update timestamp and directness; raw subject URLs/body and credentials are not stored. Review requests, assignment, mentions and team mentions are direct, while subscriptions are still recorded as passive observations. All records remain ineligible for automated triage.

The endpoint is a mutable snapshot of unread threads, **not a reliable chronological event log**: reading or unsubscribing elsewhere may remove notifications before a poll, rapid changes may collapse into a single revision, and pagination or delayed visibility can miss changes. One-second overlap and duplicate detection mitigate but do not eliminate pagination races. Local rows represent observations at the time of polling, not a synchronized unread state. There is no claim of exact coverage, deletion synchronization or historical event recovery. Provider `304` is not used (no conditional request); errors preserve the prior cursor and use existing sanitized health/retry semantics. Foreign pagination URLs are refused and never followed. Polling stops on permanent source holds or approval expiry, with no automatic cursor reset.

Offline verification:

```sh
node --test test/activity-github-attention.test.ts test/activity-github.test.ts test/activity-github-shadow.test.ts test/activity-passive-service.test.ts
npm run check
```
