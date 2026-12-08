# Durable inbox doorbell (opt-in, offline fixture example)

`doorbell.ts` is a standalone local SQLite watcher. It does not acquire provider data, discover credentials, install services, call host operations, dispatch, record decisions, or authorize triage. Importing it does nothing. A human must separately approve the exact inbox, owner, code, cadence, permitted data access and retention before enabling it; the passive shadow pilots do not authorize any wake or triage on real data.

## Contract

- Use **one** doorbell runner and dedicated SQLite connection per inbox and mode. Do not enable both this and a collector's own notifications for the same queue. All source writers retain their existing atomic commit and cursor contracts.
- Default `active` mode: startup immediately examines committed eligible (`eligible=1`) pending items newer than the durable notification watermark, excluding decided items and items already reserved by a triage intent. The latter need explicit reconciliation, not repeated wakeups. Each serial scan coalesces all such arrivals across sources into exactly one fixed stdout line: `activity inbox: new eligible pending items`. No IDs, content, URLs, counts, source keys, timestamps or cursor values are printed.
- Explicit `passive-review` mode: the watcher instead scans only `eligible=0` items without a matching `(source_key,event_id,revision)` in `review_dispositions` (if the review table does not yet exist, all passive rows count as unreviewed). It emits exactly `activity inbox: new passive review items`. It uses an independent `passive_doorbell_cursor` table, so older passive rows are discoverable even when the active watermark has advanced. Neither mode records a review disposition. Active and passive notifications do not suppress one another; the passive review queue itself may include active items as well, but the passive doorbell does not notify for them.
- `doorbell_cursor` (active) or `passive_doorbell_cursor` (passive review) is an independent singleton table in the same SQLite file, initialized to zero. It is not a source cursor or an acknowledgement. After a successful stdout write callback, advance only to the highest runnable sequence observed by that scan. A scan never rings for uncommitted rows. New arrivals during output remain eligible for the next scan. Passive, decided, reserved, duplicate and unchanged rows make no new stdout lines; no periodic reminder or health doorbells are emitted.
- Crash after producer commit but before notification, or failed output: a later startup can recover the still-pending unnotified rows. Crash after notification but before watermark persistence: duplicate hint is possible. Stdout success does not guarantee host delivery or processing. If a hint is lost after the watermark advances, restarting the watcher alone will not replay previously notified rows. The recipient must independently inspect durable pending work and reconcile unfinished intents on its own startup/recovery. No exactly-once wake or processing guarantee; a hint may be stale by consumption time. Unresolved work can remain in the queue without further notifications until new arrivals or explicit review.
- This relies on the current append-only inbox sequence and immutable eligibility/decisions/intent reservations/review dispositions. Do not truncate or reuse sequence values, independently reset the notification table, or manually change old rows to runnable. Retention migrations/replay need a separate design. Keep the notification watermark and inbox together when recovering an approved consistent snapshot; restoring old state can replay hints. Stop and review any sequence rewind or mismatched copy before enabling.

## Manual invocation

With a private existing synthetic inbox and a trusted Node runtime supporting `node:sqlite` and type stripping:

```sh
node examples/activity/doorbell.ts /absolute/private/inbox.sqlite 1000
# Explicit opt-in, separate review recipient:
node examples/activity/doorbell.ts /absolute/private/inbox.sqlite 1000 passive-review
```

The absolute inbox path is mandatory, the optional scan interval is an integer 100–60000 milliseconds (default 1000), followed optionally by `active` (default) or `passive-review`. Polls are serial; the wait begins after each scan finishes. SIGINT/SIGTERM stop scheduling and cancel sleep, allowing an in-progress output/cursor update to finish. External process termination may interrupt that update and cause replay. Setup/DB/output failures stop the CLI with nonzero status; it does not log raw errors. No in-process retry or automatic reset is attempted.

If explicitly approved, an owner can manually place an executable wrapper in their trajectory's `services/` directory, with literal approved absolute Node, script and inbox paths. This example installs no wrapper. In particular keep real passive-only shadow inboxes detached unless the owner separately authorizes a passive review wake, recipient, scope and model exposure; the existing shadow approval alone is insufficient. Remove/disable the wrapper to stop recurrence, including on host restarts; abort and wait for exit before maintenance, snapshot or deletion. Umask 077 is applied by the CLI but existing paths and permissions must be checked privately by the operator. Keep SQLite files/sidecars and any approved snapshots under the same retention policy; stdout itself may be retained in the host transcript. The process cannot enforce access authorization or retention.

Offline checks (temporary synthetic SQLite only):

```sh
node --test test/activity-doorbell.test.ts
npm run check
```

Tests verify notification line count, not actual inference count; runtime host wake/delivery behavior needs separate integration evidence.
