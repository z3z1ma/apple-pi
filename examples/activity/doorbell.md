# Durable inbox doorbell (opt-in, offline fixture example)

`doorbell.ts` is a standalone local SQLite watcher. It does not acquire provider data, discover credentials, install services, call host operations, dispatch, record decisions, or authorize triage. Importing it does nothing. A human must separately approve the exact inbox, owner, code, cadence, permitted data access and retention before enabling it; the passive shadow pilots do not authorize any wake or triage on real data.

## Contract

- Use **one** doorbell runner and dedicated SQLite connection per inbox. Do not enable both this and a collector's own notifications for the same queue. All source writers retain their existing atomic commit and cursor contracts.
- Startup immediately examines committed eligible (`eligible=1`) pending items newer than the durable notification watermark, excluding decided items and items already reserved by a triage intent. The latter need explicit reconciliation, not repeated wakeups. Each serial scan coalesces all such arrivals across sources into exactly one fixed stdout line: `activity inbox: new eligible pending items`. No IDs, content, URLs, counts, source keys, timestamps or cursor values are printed.
- `doorbell_cursor` is an independent singleton table in the same SQLite file, initialized to zero. It is not a source cursor or an acknowledgement. After a successful stdout write callback, advance only to the highest runnable sequence observed by that scan. A scan never rings for uncommitted rows. New arrivals during output remain eligible for the next scan. Passive, decided, reserved, duplicate and unchanged rows make no new stdout lines; no periodic reminder or health doorbells are emitted.
- Crash after producer commit but before notification, or failed output: a later startup can recover the still-pending unnotified rows. Crash after notification but before watermark persistence: duplicate hint is possible. Stdout success does not guarantee host delivery or processing. If a hint is lost after the watermark advances, restarting the watcher alone will not replay previously notified rows. The recipient must independently inspect durable pending work and reconcile unfinished intents on its own startup/recovery. No exactly-once wake or processing guarantee; a hint may be stale by consumption time. Unresolved work can remain in the queue without further notifications until new arrivals or explicit review.
- This relies on the current append-only inbox sequence and immutable eligibility/decisions/intent reservations. Do not truncate or reuse sequence values, independently reset the notification table, or manually change old rows to runnable. Retention migrations/replay need a separate design. Keep the notification watermark and inbox together when recovering an approved consistent snapshot; restoring old state can replay hints. Stop and review any sequence rewind or mismatched copy before enabling.

## Manual invocation

With a private existing synthetic inbox and a trusted Node runtime supporting `node:sqlite` and type stripping:

```sh
node examples/activity/doorbell.ts /absolute/private/inbox.sqlite 1000
```

The absolute inbox path is mandatory, the optional scan interval is an integer 100–60000 milliseconds (default 1000). Polls are serial; the wait begins after each scan finishes. SIGINT/SIGTERM stop scheduling and cancel sleep, allowing an in-progress output/cursor update to finish. External process termination may interrupt that update and cause replay. Setup/DB/output failures stop the CLI with nonzero status; it does not log raw errors. No in-process retry or automatic reset is attempted.

If explicitly approved, an owner can manually place an executable wrapper in their trajectory's `services/` directory, with literal approved absolute Node, script and inbox paths. This example installs no wrapper. In particular keep passive-only real inboxes detached. Remove/disable the wrapper to stop recurrence, including on host restarts; abort and wait for exit before maintenance, snapshot or deletion. Umask 077 is applied by the CLI but existing paths and permissions must be checked privately by the operator. Keep SQLite files/sidecars and any approved snapshots under the same retention policy; stdout itself may be retained in the host transcript. The process cannot enforce access authorization or retention.

Offline checks (temporary synthetic SQLite only):

```sh
node --test test/activity-doorbell.test.ts
npm run check
```

Tests verify notification line count, not actual inference count; runtime host wake/delivery behavior needs separate integration evidence.
