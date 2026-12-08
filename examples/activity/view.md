# Read-only activity instrument

From the recipe checkout, with an initialized inbox and an existing activity task directory:

```sh
node examples/activity/view.ts /path/to/activity-task/activity/inbox.sqlite /path/to/activity-task
node src/instruments/check.ts /path/to/activity-task/instruments/activity.json
```

This **explicit refresh** takes a consistent read-only SQLite snapshot and atomically publishes `instruments/data/activity.json`; the generated `instruments/activity.json` renders that file only. It does not install a service, fetch external activity, call the host, schedule work, or mark a row as handled. Run refresh again to update the timestamp and displayed counts. The instrument itself needs no executable data source or periodic polling. Stale snapshots remain visible with their original timestamp; a failed refresh does not replace the old snapshot. Health represents the last recorded acquisition result, not whether the collector is currently running. The cursor version tracks committed pages, not provider lag.

Totals cover the entire inbox; each displayed table is capped at 500 rows, with eligible unresolved observations first. Terminal disposition is taken only from the decisions table; a prepared or attempted effect is not a decision. Review is an overlapping subset of unresolved observations; uncertainty is shown separately from successful dispatch. Local task and file references can open evidence via the normal view controls. Link and message record IDs are shown as text where the view does not support opening them. No raw message text, titles, source URLs, decision notes, intent goals, cursor contents or effect payloads are copied into the snapshot. Source identifiers and local evidence paths remain visible; keep the task and snapshot under the authorized retention/access policy. This projection is intentionally not an audit archive, queue, or authority mechanism.
