# GitHub one-shot passive notification shadow (offline evidence only)

`runGitHubShadow` in `github-shadow.ts` composes the existing GitHub notification adapter, explicit REST read client and SQLite inbox. It is not a CLI, poller or service installer. Importing it does nothing. It has no default fetch, credential discovery, automatic retry, provider mutation, dispatch or triage. No live calls were made for this implementation.

The trusted operator must separately approve the authenticated identity, repositories, ordinary collaboration notification titles, local retention and access expiry. Configuration is not an authorization authority. Use only ordinary collaboration repositories; security/incident response feeds are outside scope. Titles are untrusted text and can contain sensitive material. Do not enable if the required token permission exposure is unacceptable. Review the [provider contract and limitations](providers/github-read-client.md) before considering any real use.

The invocation takes an inbox, explicit configuration, separate Bearer authorization header, injected abort-aware fetch, and an abort signal. The optional clock is for deterministic testing. Configuration fields:

- `approval: "github-notification-shadow"`, `mode: "list"` (other modes are rejected by both runner and source registration).
- `sourceKey`, `policyVersion`, `initialCutoff` (canonical second-aligned UTC ISO timestamp, e.g. `2026-01-01T00:00:00.000Z`, not future).
- `approvedUntil` (canonical UTC ISO timestamp), `timeoutMs` (10–30000; must fit strictly before expiry).
- `organization`, `repositories` (1–5 explicit full names in the same organization, case-insensitively distinct), `pageSize` (1–20). Repository names are normalized to lowercase and sorted before scope fingerprinting and acquisition.

A single invocation drains up to ten adapter pages (at most ten GET requests, 200 retained rows and ten 1 MiB response bodies). Each page shares the same fixed window end. Only an exhausted window can atomically commit its rows and final cursor by cursor-version compare-and-swap. If pagination/repository traversal exceeds the cap, it records `github_shadow_incomplete` and holds for operator review; no partial cursor or rows are committed. Timeouts, cancellation and later-page failures similarly cannot commit partial data. See [shared passive shadow outcomes](passive-shadows.md#outcome-and-recovery). List mode leaves even direct mentions, assignments and review requests ineligible for automated handling. Revisions are deduplicated by the inbox. Authorization, raw responses and subject URLs are not retained. Scope or policy drift under an existing key is rejected before network access; changing approval expiry alone does not change scope identity.

A complete traversal only means the client exhausted the bounded provider query, not that every historical event was observed. The API exposes a changing per-user notification inbox rather than an event stream; late visibility, pagination shifts and provider retention can all cause losses. Cursor semantics are documented in the provider contract. Do not reset a held source or silently change its key to bypass a failure.

Offline evidence:

```sh
node --test test/activity-github-shadow.test.ts test/activity-github.test.ts test/activity-passive-shadows.test.ts
npm run check
```
