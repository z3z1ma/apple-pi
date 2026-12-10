# Task execution controls

A task is a durable coordination record. Its membership, focus, run ownership and
logical status are separate facts:

- `task_join` and `task_leave` change participants and focus; they do not rewrite
  the owner of an already-admitted run.
- An agent can be assigned when spawned or forked with `task`, even without
  becoming a participant. Without an explicit assignment, the starter's (not the fork transcript parent's)
  prospective owner is inherited. The agent's later explicit focus supersedes
  this default permanently. A current open focus is the prospective owner of
  its next run; a closed or left focus is not. A run without an owner is
  ordinary workspace work.
- On admission, the host snapshots the prospective owner into
  `run_task_owners`. Its run-launched Bash commands and monitors retain that
  owner even if the model finishes, leaves, or changes focus. A later run can
  belong to another task.
- Status `draft`, `ready`, `blocked`, or `closed`, and the task completion outcome, are
  independent of execution control. Cancelling execution does not complete or
  close a task. Closing a task does not cancel active owned work; future runs
  do not acquire that closed task as their owner. Closure releases membership,
  current focus on that task and spawn assignments; it does not release claims
  or interrupt already-admitted work.

## Task lifecycle and membership operations

The browser task record indexes its one artifact directory and `task.md`.
`task_create` starts a draft without assigning it. The title is trimmed and must
be nonblank and one line; put longer content in `body` or edit `task.md`. A
supplied directory with an existing `task.md` can be adopted only without
`body`; providing both is refused. `task_rename` changes the title, not the
file. Renaming to the same trimmed title or setting the same status is refused,
except that an existing blocker can be updated.

`task_join` requires a trajectory. It joins and focuses the task, including if
already a participant (no duplicate membership). Without `pickup` or `when`,
other participants do not prevent joining. Closed tasks must be reopened before
joining. `pickup:true` requires a ready task
with no participants. `when` is a read-only SQL predicate with positional
`params`; it must return at least one row, not necessarily a true scalar. The
host checks it in a cancellable reader and again atomically with the join. Either
failed condition is an error with no change. `task_leave` also requires a
trajectory and fails if it is not a participant. Leaving does not close the task.

`task_status` sets draft, ready, blocked or closed. Closing requires a nonblank textual
`outcome` or explicit `completion` (`success`, `failure`, `cancelled`). A
structured `result` or `completion` is only allowed on closure. Reopening
preserves earlier [result records](process-substrate.md#task-outcomes-and-resource-accounting).
Closure atomically records the outcome, ends every active participation and focus
on that task, releases its spawn defaults, and queues a quiet notice for each
former participant (including the closer if participating) and agent whose
prospective task assignment ended. Other memberships and focuses remain intact.
No agent is retired or woken by the notice; an independently satisfied wait
(e.g. awaiting the task result) can still wake it. Reopening does not restore
prior membership, focus or spawn defaults. Historical records remain queryable.

Blocking requires a nonblank `reason` and accepts optional `refs` to valid
workspace references. For example:

```json op=browser:task_status
{"task":7,"status":"blocked","reason":"Waiting for the review result","refs":["task:8"]}
```

Blockers can be updated while blocked; an unchanged reason and references
are refused. `reason` and `refs` are only valid with `blocked`. The task row's
`blocked_reason` and `blocked_refs` (JSON text) represent the current blocker
and clear when leaving blocked status; earlier transition records retain their
reason and references. Like draft and ready, blocked can reopen a closed task
without losing closure history. Blocking does not stop, interrupt, pause or
resume execution, and ordinary participation and focus remain possible.
To wait for the status itself, use `select` with a `task_status` predicate.

See [operation schemas](reference-schemas.md) for parameters and a
[first delegated task](process-substrate.md#a-first-delegated-task) for one workflow.

## Control operation

Inspect using `task_control({task: 7})`, or explicitly set
`action: "status"`. The result includes `mode` (`enabled`, `paused`, or
`cancelled`), `idle`, and the exact active `runs` (immutable run and trajectory
IDs) and `commands` (command and trajectory IDs). An absent mode record is
`enabled`. `idle` means no active owned run or queued/running owned command,
not that every task message is delivered or that the task is complete.

The human or this task's creator may change its execution:

| Action | Effect |
| --- | --- |
| `pause` | Stop admitting new task-owned runs. Already-admitted runs and commands drain normally, including commands they launch before settling. |
| `cancel` | Block new admissions and abort the exact active task-owned runs and queued/running commands. Wait for their termination before returning. |
| `resume` | Enable task-owned admissions and reconsider pending wakes. Does not recreate cancelled runs or commands. |

The latest durable event in `task_execution_events` defines the mode; repeated
setting of the same mode is idempotent. Pending wake mail and armed selectors
remain queued; a pause or cancellation does not discard them, remove members,
change focus, hold an agent, or retire it. An agent whose prospective owner
changes can undertake unrelated work without resuming the previous task.
Human mail does not override a task admission gate: resume or change ownership
first. The existing trajectory-level Stop/hold control remains independent.

Control is **exactly scoped** to the specified task, not its children or an
agent's descendants. [Parent budgets](task-accounting.md) may constrain child admission; cancelling a
parent does not cancel the child. A command from an earlier run of this task is
cancelled even when its agent is now working elsewhere; a command owned by that
other task is not. A task creator cannot cancel its own active execution from
inside it: this would await itself. Instead exit/yield and arrange external
cancellation, or ask the human.

The host persists a `task_execution_deferred` marker for pending wakes or
selectors deferred by mode or concurrency limits. It reconsiders deferred work
on relevant state changes and after host restart. `resume` permits admission;
it does not bypass trajectory holds or hierarchical concurrent-run limits, and
it does not promise queue fairness. Already-started interrupted work is not
automatically replayed as a fresh run. If a parent budget has no available run
slot, use `select` rather than holding an active slot while waiting on a child.

## Wait for execution, not membership

Use the existing durable host wait:

```json op=browser:select
{"all":[{"task_control":{"task":7,"state":"cancelled"}},
        {"task_control":{"task":7,"state":"idle"}}],"timeout_ms":60000}
```

The `task_control` leaf is a level predicate. `idle` and `running` refer to
active owned runs and queued/running commands; `paused` and `cancelled` refer
to mode, so the latter can be true before work has settled. Combine mode and
idle if both matter. `select` ends the current model run, so a wait owned by the
same task does not consume its run slot. It still cannot resume while its
prospective owner is gated. Use `task_result` to wait for a declared
logical result rather than inferring one from idleness.

## Task quiescence

The browser host notices sustained quiescence in ready, staffed tasks only.
After ten minutes of quiescence it may wake one eligible participant with a
factual reminder. Further reminders are separated by a thirty-minute cooldown
and rotate among eligible participants, rather than waking the whole task.
Draft, blocked, closed and unstaffed tasks do not receive these reminders. Work active
in the task or a descendant task, participant activity and open human
requests from the task or its participants prevent quiescence. A reminder
recipient must be a participant whose prospective run owner is either this
task or no task.
Human holds, admission controls and explicit `select` suspension take
precedence; a reminder is not a way to force a run.

Quiescence is not failure, completion or evidence that no meaningful external
work remains. A reminder makes no managerial decision: it does not change
status, assign work, interrupt an agent or resolve dependencies. The human and
participants still decide what, if anything, to do next. A separate opt-in
trajectory-level idle wake interval, which can wake an otherwise idle model
while its monitor runs, is configured through
[`attentiveness`](host-reference.md#controls-and-task-errors).

## Scope and limitations

The browser host controls model runs and Bash command handles it owns; the
underlying abort is the same cooperative session mechanism used by Stop.
Commands are cancelled through their process handles/groups, not by killing
all processes attributable to a trajectory. User-transferable terminals,
extension services and operation scripts, view sources, and arbitrary detached processes
are outside this group cancellation contract. Historical rows predating run
ownership are not retroactively assigned. There is no OS sandbox or external
system transaction implied by task execution controls. Cancelling a run cannot
undo effects already performed. The native Pi edition has its own native-tool
implementation and narrower cancellation scope; see
[Native plugin capabilities](plugin-capabilities.md).
