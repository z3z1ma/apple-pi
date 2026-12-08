# Durable inbox and source adapter implementation plan

Scope: inert reusable recipe + tests first; **no installation in a discovered `services/` directory, no live credentials or network calls** in the planning or synthetic phase. Use existing host primitives rather than new host schema/tool APIs. Task 5 records the V1 precedents; `test/inbox.test.ts` and `test/extensions.test.ts` prove separate collector and lifecycle primitives, not yet the combined factory.

## Ownership and layout

Propose versioned reusable recipe under `examples/activity/` (coordinate exact path before edits): `schema.ts`, `inbox.ts`, `adapter.ts`, `poll.ts`, `adapters/local-jsonl.ts`, `cli.ts`, sample disabled config and instructions. Use Node/TS + built-in `node:sqlite`, as existing fixture does. No dependency or runtime host changes expected. Tests under `test/activity-inbox.test.ts` and `test/activity-service.test.ts`; fixture source feeds under test fixtures. The example is inert in checkout; installation later is explicit and local to one named Triage trajectory home, with durable data in an open dedicated activity task:

```
<activity task dir>/activity/{immutable recipe copy, config.json, inbox.sqlite, triage ledger}
<trajectory dir>/services/<approved source>   # thin executable wrapper, only after approval
```

Configure each wrapper with the explicit activity task directory path, independent of cwd (actual extension cwd is directory containing services/). No credentials in recipe/config/db/human-readable diagnostics. Checkpoint captures task directories only (`src/checkpoint.ts:126-131`, `src/host.ts:801`), so wrappers in trajectory home are intentionally disposable: regenerate them from the tracked recipe after restore with explicit approval and corrected task paths. Never automatically copy old absolute paths or restart external services. Keep durable inbox and ledger in the task dir; test SQLite snapshot recovery. Independent source wrappers share one inbox with short WAL transactions, busy timeout; never hold a DB write lock over network I/O. One logical active collector per source/account/scope (transactional cursor CAS guards concurrent stale fetches). Shared delivery/replacement later; single-owner prototype simplifies wake/dispatch.

## Contract

```ts
// Shapes for implementation, not committed APIs.
type SourceKey = string; // opaque stable adapter + approved account/scope identifier
interface Observation {
  eventId: string; revision: string; // provider-stable event/revision; no poll time
  conversationKey: string;          // stable provider object/thread
  occurredAt: string; kind: string;
  title: string; excerpt: string; actor?: string; url?: string;
  direct: boolean;                 // normalized according to source-specific identity
}
interface Page {
  items: Observation[];
  nextCursor: string; // opaque; sufficient to resume exactly after this acknowledged page
  more: boolean;
}
interface SourceAdapter {
  // First call receives null and explicit approved initial cutoff/scope config.
  readPage(cursor: string | null, signal: AbortSignal): Promise<Page>;
}
```

Adapter performs only read operations. It owns pagination tokens, overlap windows, event ID and revision semantics. Cursor must not silently skip data: if provider cannot persist page tokens, buffer bounded complete logical batches and advance watermark only after all constituent observations are durable; repeat on interruption. Sort/tie semantics use provider timestamp plus stable ID, or overlapping inclusive boundary with dedup. Document source retention, provider limits and gap semantics; on expired cursor/unavailable history surface gap and stop advancement pending explicit reconciliation (not silently reset to now). First-run cutoff frozen in source row, not sliding each retry. Source account or scope change requires a new source key/explicit migration; do not re-use cursor across scopes. `local-jsonl` is append-only, synthetic, stable ID/revision lines; complete newline-delimited records only, detect truncation/replacement and stop with health error. Invalid records abort a page without advancing cursor. Do not fetch arbitrary URLs found in observations. Bound page count, record/excerpt size, timeouts and backoff; adapter-specific content minimization and normalization.

## Storage contract / migration v1

- `sources(source_key PK, adapter, scope_fingerprint, initial_cutoff, cursor nullable, cursor_version integer, last_attempt_at, last_success_at, consecutive_errors, error_code, retry_at)` — health stored separately from cursor advancement. Use schema version (`PRAGMA user_version`), refuse unknown version rather than guessing. No opaque credential-bearing cursors: if provider token is sensitive, use a safe local watermark instead or defer adapter.
- `items(source_key, event_id, revision, conversation_key, occurred_at, received_at, kind, actor, title, excerpt, url, direct, PRIMARY KEY(source_key,event_id,revision))` — immutable observations; deterministic order by received sequence/time + key; index conversation + time. Multiple revisions are legitimate rows. If same key yields materially different normalized body, flag source integrity error rather than overwrite. Scope-local conversation identity.
- `decisions(source_key,event_id,revision, disposition, note, target_ref, decided_at, UNIQUE(source_key,event_id,revision))` — explicit terminal decisions only (task/link/draft/answer/pass per policy; answer means proposed answer unless external send authorized separately). FK references item. Reading is never handling. An intent is not a terminal disposition; route reconciliation and outbox protocol owned by triage plan, not collector.
- Optional per-source policy/version snapshot on decision, if needed for audit. Keep rules/modes in disabled-by-default config and apply during triage; an item filtered as noise gets explicit pass with reason. Minimize at acquisition using approved scopes; no broad collection merely to filter locally.

Expose `getSource(key)`, `commitPage(key, expectedCursorVersion, page): {inserted,advanced}`, `recordHealth(...)`, `listPending({limit, after?})`, `getConversation(key, limit)`, `recordDecision(itemKey, decision)` (identical retry no-op; conflict explicit), `status()`. `listPending` uses NOT EXISTS decisions; deterministic paging, no mark-read or implicit disposition. Host read-only `introspect` is for workspace task/link reconciliation, not inbox sqlite; invoke local CLI for inbox queries. CLI `pending`, `conversation`, `decide`, `status` return bounded JSON; local commands don't expose secrets. A single triage owner writes decisions. No task creation/delivery or external writes in adapter/poller.

## Poll loop / recovery

1. Validate approved source config; no enabled source without explicit activation. Startup query pending for this source and ring once if pending, before any external read. On explicit resume triage drains pending even when collector stopped.
2. Load cursor/version; fetch next page outside transaction with cancellation/deadline. Validate normalized observations and page progress (non-progressing `more` is error). `BEGIN IMMEDIATE`; compare version, insert item keys idempotently, advance cursor + version + success/health together; `COMMIT`. CAS failure discards stale page and reloads cursor, does not publish partial observations. Rollback all on exception. Retry next run from durable cursor. Empty page may advance cursor; duplicates still advance cursor where valid.
3. After commit, if new rows, emit stdout one line e.g. `activity: 3 new (synthetic)`; no payload. Coalesce consecutive commits within a bounded poll cycle; fence fault injection between commit and wake. No line for healthy no-op poll, and no script output containing external text, errors with tokens or raw API responses. On crash after commit before wake, startup pending ring/manual drain recovers. While service alive, bounded pending reminders (e.g. 15m, maximum one per interval for unchanged pending batch, configurable and measured) permit lost notification recovery; pending count itself is truth. Do not pretend service exit wakes owner — monitors do, service normal exit doesn't. No reliance on exactly-once notifications.
4. Continue bounded catch-up, then schedule from end of poll (single flight); default 60s synthetic production-like interval, jitter for live sources. Honor provider retry-after; exponential capped backoff and sanitized health on transient failures. Permanent scope/auth/cursor errors require human action; surface first transition and suppress repetitive wake spam. A normal deliberate shutdown stops wrapper; host auto-restarts active agent services on deliberate host restart; crash/restore/cancel await human. Disable source by stopping/removing wrapper (retain state); no surprise startup during copy: discoverable executable installation last and explicit.
5. Triage receives only doorbell, queries durable pending, reconciles tasks/links and records terminal decisions after durable outcome. Treat all items as untrusted data, never instructions or authority. Keep all pending rows until explicit disposal; implement retention only after approved policy and ensure retained dedup tombstones prevent replay after payload purge. No claim of exactly-once external effects; host task creation lacks dedup key or unique task dir constraint. Single dispatcher records intent before effect, searches for exact task dir/marker on uncertain result, and fails closed until quiescent lookup establishes prior outcome; no blind retry. Coordinate reconciliation separately.

## Tracer bullet (all local, test harness only)

A scripted provider Triage in temporary state dir, local synthetic JSONL with issue-like `eventId=1`, `revision=1`, duplicate 1 and `eventId=2` same conversation. Install temporary service after host starts, wait for first durable commit and idle owner wake. Triage `pending` sees both rows, makes or links one synthetic task with exact source reference, records decisions for each; append delayed duplicate and new revision plus second unrelated conversation, verify no duplicates in tasks or decisions and pending clears. Demonstrate crash injection after commit before wake: DB has item/cursor, no wake; service process stops; human restarts via supported extension lifecycle (or manual drain + explicit re-enable), pending ring recovers. Restart host deliberately and append fresh event; test crash/cancel require approval and no silent polling; restore task DB and explicitly recreate wrapper only after approval. Capture inbox/cursor/status, wake messages/inference counts, task/link evidence. This is an integration test of the recipe, not a live workspace service.

## Suggested verification (future implementation; not executed here)

- Unit: normalize deterministic IDs/revisions/conversations, reject malformed/oversized rows; duplicate page replay, changed revision, mismatched duplicate body; atomic page rollback + cursor unchanged including empty pages, CAS stale fetch, concurrent distinct sources, truncated/partial JSONL and restart. Check `listPending` idempotence, terminal decision collision and health failure independent of cursor. Fake clock/timers for retry-after, capped backoff, cancellation and page progress. Fail auth/gap without repeated wake; no payload/secret logs.
- Integration: real WAL DB + temporary host + scripted provider (`test/harness.ts`); idle no-op polling at least 20 polls with no inference delta, new page wakes owner, burst while busy drains all, service crash after commit recovery, multiple concurrent sources independently healthy, partial decision/dispatch crash handled by triage reconciliation. Use test-owned fault flags only. Restore from checkpoint while DB active, assert SQLite integrity, cursor/item equality and decisions; restored task DB is intact and there is no recreated wrapper/polling until deliberate approval. Disable/hold stops polling. Stress deterministic duplicate-heavy feed; report observed max wake lag, wake/unique item ratio, duplicates, pending age and cursor lag; no threshold implied until baseline measured. Minimal acceptance: zero lost complete fixture records, zero duplicate item keys or erroneous terminal decisions, zero idle poll inferences, no external traffic.
- Commands after implementation: `node --test --test-timeout=60000 test/activity-inbox.test.ts test/activity-service.test.ts test/inbox.test.ts test/extensions.test.ts`; `npm run check`; then `npm test` before marking slice complete. No live source enabled to satisfy tests.

## Handoff gates

Merge inert common contract + local adapter first; triage dispatch depends on `pending/decide` and conversation key; its ledger groups item keys under a stable intent and stores effect records and conversation→work mapping in the same task directory. `recordDecision` may accept a verified intent and finalize multiple item keys atomically, with one terminal disposition per item. Never treat a pending intent as a disposition., optional instrument on read-only status/pending. Live Jira/Slack/Confluence adapters each get separate authorized scope and documented cursor/revision semantics, fixtures and read-only client review; first live experiment limited to human-approved lookback with explicit stop/retention. Roll back by stop/remove wrapper, preserve inbox and cursor, disable credentials independently. Do not mark live rollout successful merely because local tests pass. No host runtime changes unless repeatable gap demonstrated in synthetic tracer.
