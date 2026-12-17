# Coordination SQL projections

The browser host exposes read-only SQLite views to `introspect`, including from
scripts. They describe a database snapshot; they are not new scheduling records.
Use `ORDER BY` for display ordering. A trajectory is identified by its immutable
ID, not its reusable display name. Numeric task/command/run IDs are integer SQL
columns unless projected as graph keys (which are text). Null is generally
unknown, absent, or not applicable; it is not an inferred failure or success.

## Process and task status

```sql
SELECT name, status, focused_task_id, active_run_task_id, wait_mode
FROM process_status
WHERE retired_at IS NULL
ORDER BY name;
```

`process_status` has one row per trajectory, including retired trajectories but
excluding the special workspace owner. `runtime_state` is the underlying
running/idle state. The display `status` prefers retired, held, running, waiting
(an idle process with an armed `select`), then idle. Pending deliveries, active
commands (queued or running), active claims, last run completion, and current
wait timing are separate columns. A waiting process may still have commands
running. An idle process is not proof of successful completion.
`idle_wake_ms` is the configured interval in milliseconds (null when disabled),
`idle_since` the idle timing baseline, and `idle_last_wake_at` the last recorded
interval wake time.

`focused_task_id` is current focus, `spawn_task_id` is the original assignment until released by closure,
and `active_run_task_id` is the owner captured at admission for the active run.
These may differ; see [run ownership at admission](task-execution.md) for the precedence. `run_owner_recorded` distinguishes an explicit unowned
active run from an old run for which there is no accounting record; it is false
when there is no active run. No historical ownership is inferred from focus.

```sql
SELECT task_id, title, status, outcome, execution_mode,
       member_count, focused_count, active_run_count, active_command_count
FROM task_overview
ORDER BY task_id;
```

`task_overview` has one row per task, including closed and reopened tasks.
`outcome`, `detail`, and `result` refer to the current closure only (legacy
closures are `unspecified`; `result` is JSON text). `blocked_reason` and
`blocked_refs` (JSON text) refer to the current blocker only. Execution mode is independent
of status; in particular, paused does not mean closed. Counts are direct, not
recursive; descendant accounting is available separately through task usage.
The view also reports active claims, non-ended terminals, workspace path,
latest status revision, deadline and configured budget values/caps. A configured
budget is not remaining headroom, and a workspace path is not a sandbox.
`quiescent_since` is the host-recorded start time of the current quiescent
period (null when not quiescent). `quiescence_last_wake_at` and
`quiescence_last_recipient` preserve the latest task reminder time and its
recipient’s immutable trajectory ID. See [task quiescence](task-execution.md#task-quiescence).

`task_ownership(task_id, owner_kind, owner_key, role, record_key)` returns one row
per active membership, focus, claim, spawn assignment, owned active run, owned
queued/running command or owned non-ended terminal. `role` identifies which
relationship the row represents; `record_key` identifies the corresponding
record (text). `spawn_assignment` records the original assignment of a non-retired
trajectory until the assigned task closes, not necessarily the next run's owner. The original assignment remains in `spawn_task_owners`; `released_spawn_task_owners` records its release. Claim owners can be human or
trajectory; the other roles use trajectory IDs. Execution ownership follows the
actual run, not current membership or focus.

## Results in finish order

```sql
SELECT run_id, agent, task_id, outcome, substr(body,1,160) AS preview, surprises
FROM work_returns
ORDER BY ended_at DESC, run_id DESC LIMIT 12;
```

`work_returns` joins completed runs to their recorded outcomes. A suspended run with a reply is included; a silent suspension is not. `authored` distinguishes an agent message from host detail. `refs` and `result` are JSON text. `entry_id` points to the final entry when present, not necessarily a prose answer. `usd` sums recorded usage; `commands` counts owned commands and `surprises` counts prediction mismatches, not failed checks. These facts describe the run, not a particular request or the fate of a task. [Catch up](workspace-reference.md#catch-up) shows authored answers and actionable failures for the viewer’s own local wake messages, following explicit wait resumptions. Side threads and internal runs stay out of the inbox but remain in the SQL view. `return_reads` records individual receipts and `return_marks` records bulk reads by person and finish order. [Studio](../examples/studio/README.md) uses the same projection in an ordinary instrument.

## Wait trees and dependency graph

```sql
SELECT path, parent_path, position, kind, event
FROM select_wait_nodes
WHERE trajectory_id = ?
ORDER BY depth, parent_path, position;
```

`select_wait_nodes` expands each armed wait into a rooted tree. The synthetic
root `$` contains the top-level `any` or `all` group; children use zero-based
positions (`$[0][2]` is the third child of the first branch). `parent_path` is
null at the root. `event` is JSON text containing the node's exact predicate or
group. `armed_at` and `deadline_ms` (optional absolute root timeout in epoch
milliseconds) apply to the entire tree; `timeout_ms` leaves are relative to
`armed_at`. A timeout-only wait has an empty synthetic root. Paths are stable
within one armed expression, not across re-arming. Once a wait disappears, its
nodes disappear from this live projection.

```sql
SELECT source_kind, source_key, relation, target_kind, target_key, origin, record_key
FROM dependency_edges
ORDER BY source_kind, source_key, origin, record_key;
```

`dependency_edges` is an attributed directed multigraph. Each node is identified
by its `(kind,key)` pair; keys are text. Edge `origin` distinguishes these
sources:

- `select`: each specifically named target in each leaf (trajectory, command,
  task, message, human, elicitation, consultation, resource, file, or exact written reference). The source
  is the waiting trajectory; `record_key` is the corresponding wait node path.
  A leaf can have multiple targets, or none (e.g. unrestricted message or timer).
- `task`: a child-to-parent structural edge with relation `parent`.
- `link`: recorded task-to-task links with their original direction and relation,
  not a special interpreted scheduling primitive. `record_key` is the link ID.
- `debt`: a creditor-to-debtor reply obligation. There is no separate edge ID.
- `claim`: a resource-to-current-holder edge. `record_key` is the claim ID.
- `claim_wait`: waiter-to-conflicting-holder edges, with wait node path.
- `command` / `run`: an active command/run-to-trajectory ownership edge.
- `ownership`: task-to-owner relationships from `task_ownership`, with role and
  underlying record key.

`claim_wait_resources` lists the exact resources requested by every claim wait
leaf, including each member of a multi-resource availability predicate.
`claim_wait_blockers` joins these against active claims, applying the
actor-relative compatibility rules for shared/exclusive mode and task association.
A release wait requires all claims on the resource to disappear; an availability
wait may coexist with compatible shared holders or the waiter's identical
holding. Expired leases are omitted by `active_claims`.

```sql
SELECT trajectory_id, path, resource, owner, mode, expires_at
FROM claim_wait_blockers
ORDER BY trajectory_id, path, resource, claim_id;
```

**This graph is not a deadlock detector.** An `any` branch may be bypassed, a
leaf can already be satisfied while another branch is pending, timers and human
mail can break waits, links are assertions rather than enforced dependencies,
and ownership edges are relationships rather than waits. A claim-conflict row
reports only a conflict local to its leaf at the query's time. Use the exact wait
tree, runtime status, and source records to investigate potential contention;
never act on a graph cycle alone. These SQL projections are provided by the
browser host, not the native Pi extension.
