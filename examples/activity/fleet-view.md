# Read-only activity fleet dashboard

Combine existing, operator-approved local inboxes without installing or running collectors, accessing providers, changing cursors, acknowledging reviews or dispatching work. From the checkout, explicitly refresh into an existing, authorized dashboard task directory:

```sh
node examples/activity/fleet-view.ts /path/to/dashboard-task \
  'Fixture A' /path/to/a/inbox.sqlite \
  'Fixture B' /path/to/b/inbox.sqlite
node src/instruments/check.ts /path/to/dashboard-task/instruments/activity-fleet.json
```

The CLI accepts 1–100 explicit label/path pairs; no discovery or network access. Labels must be unique, non-sensitive aliases (1–64 ASCII letters, digits, spaces, underscores or hyphens, starting with a letter or digit). The aggregate JSON in `instruments/data/activity-fleet.json` contains only labels, a refresh-start timestamp and numeric counts. No source identifiers, paths, error details, cursors, event IDs, raw activity, review notes or decision/effect references are exported. Use a private dashboard task directory consistent with the access policy of **all** input inboxes; counts can themselves be sensitive. Files are published by temporary-file rename with mode 0600. The instrument only reads the JSON, with no actions or executable data sources.

- **Health:** Counts of registered sources partitioned into disabled (`mode=off`), OK (last success, no current recorded error), no result (neither recorded success nor error), backoff (recorded error and retry time), and error (recorded error, no retry time). Backoff does not imply that the retry time is still in the future. These are historical acquisition indicators, not current liveness or coverage guarantees.
- **Active decisions:** All accepted local revisions partition into terminal decisions, eligible unresolved and passive unresolved. Needs reconciliation counts unresolved blocked/uncertain intents, an overlapping subset, not another partition or a terminal decision. Without a triage ledger there are no recorded reconciliation cases.
- **Independent review:** All revisions partition into reviewed and unreviewed, whether or not they are eligible or actively handled. Reviewed counts partition by `pass`, `consider`, `ask`. A missing review ledger means no recorded reviews, not an empty inbox. See [review-queue.md](review-queue.md) for semantics. This dashboard never initializes a ledger or records a review.

Counts cover all rows, not a sample or the capped individual inbox view. Fleet totals sum local revision counts; overlapping observations in distinct inboxes are not globally deduplicated. Each input is read in its own SQLite read-only transaction, so the fleet is not a distributed point-in-time snapshot. SQLite may use local WAL/shared-memory coordination on live inboxes. Use trusted existing inbox files and stable paths under the operator's control; this helper is not a sandbox.

If any input is missing, unreadable, duplicated (including filesystem aliases) or has an unsupported schema, the entire refresh fails instead of omitting that inbox. The prior data snapshot stays visible with its old timestamp. An empty initialized inbox is valid and shows zero counts. The instrument and data file are individually replaced atomically; they do not form a transactional pair. Refresh explicitly again to update the dashboard; opening it never refreshes or schedules anything.
