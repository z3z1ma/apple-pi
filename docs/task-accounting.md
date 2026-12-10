# Task execution accounting and budgets

Task membership and current focus describe collaboration; they do not establish who
owns already-dispatched work. At the beginning of each run, the host snapshots one
owner task (or no task). A run retains that owner across focus changes, membership
changes, task closure and completion. The next run chooses the then-current open
focused task, or the spawn assignment if the trajectory has never explicitly focused
on a task. Leaving or closing an explicit focus does not revert to a spawn assignment.
`spawn` / `fork` can name an explicit open `task` for the child independently of
membership. Otherwise they inherit their starter's prospective task owner, not the
fork's transcript parent. Task closure prevents that closed task from being selected
for a new run; it does not itself cancel the previous run.

`task_usage {task}` reports direct (only that task) and subtree (that task plus all
its descendants) counts. Parent and child subtree figures overlap by design; sum
only direct usage across disjoint tasks. The report includes runs, active runs,
inference attempts, recorded assistant responses and their token counts, known USD
cost and the number of responses without recorded cost, commands, active commands,
Bash load-seconds, terminals and active terminals. Recorded resources are linked to
their run snapshot, not reconstructed from current membership. Commands and terminals
remain charged to the original owner even if they outlive the run or their agent
changes focus. Bash load-seconds measure the reported command load times elapsed
admitted runtime, excluding queued time; this is not CPU time. Terminal counts
attribute the opening run only, not subsequent controller changes. Verify calls,
reusable view sources, extension services and extension operation scripts are not
charged as task commands: they run as their registered owner, not necessarily the
invoking run. Commands launched outside a recorded run are likewise unowned. Pre-upgrade unowned history is not retroactively attributed.

A task may be created with `budget`, and the human may replace or clear it with
`set_budget {task, budget}`. This is distinct from `set_budget {name, budget}` for a
trajectory's spending subtree; the two measurements overlap and are not additive.
Task budget dimensions:

- `usd`, `responses`: advisory lifetime subtree targets measured from the recorded
  usage of every owned run, even if no budget was set at that time. They do not
  block inference; provider cost can arrive late or be unknown. No reservation is
  made. Adjusting or clearing a target does not erase recorded usage.
- `max_concurrent_runs`: hard admission cap on simultaneous active owned runs in
  the subtree. Wakes behind this cap wait without inference until eligible.
- `max_active_commands`: hard launch cap on outstanding queued or running Bash
  commands in the subtree. New launches at the cap are rejected with a reason;
  no additional queue is created. Commands that complete free their slots, even
  when their owning run has already ended. Terminals, verify, extension scripts and reusable
  view sources are excluded. The host-wide Bash admission budget still applies.

All enclosing task budgets apply independently. A zero concurrency cap admits no
new work in that dimension. Lowering caps below current activity does not kill
existing work, only prevent new admissions. Clearing a budget with `{}` removes all
four constraints. Parent tasks waiting for their children should yield/select
rather than occupying a constrained run slot while waiting on a child.

`select` supports a level predicate:

```json
{"any":[{"task_budget":{"task":12,"dimension":"usd","threshold":0.8}}]}
```

The threshold is a finite nonnegative fraction of the task's own current advisory
target (default 1), evaluated against its cumulative subtree usage. It matches at
or above the threshold, including a configured zero target. With no target in that
dimension it does not match. A changed target is read at evaluation time; the
predicate is not an event edge or a hard admission block. As with other selects,
the resulting wake must still pass the receiving trajectory's run admission gates.
