# Reasoning process substrate

Apple Pi gives reasoning processes mechanisms rather than prescribing an organization. Prioritize verified outcomes over visible activity. Use the model for intellectual work; use durable state, event delivery and scheduling for coordination. The existing `start` spelling remains an alias of `spawn` for recorded calls, scripts and views.

## Process and mailbox

- `spawn` creates a fresh named process; `fork` starts with an exact inherited context. Both first assignments wake the new process. Delegate a bounded, independently useful result, not ordinary status work.
- `send` deposits attributed mail. Informational peer mail is passive by default; use `wake: true` for an actionable handoff. Requests, answers and human-originated messages wake by default. `quiet` remains an explicit inverse of `wake`; contradictory values are rejected. Human-directed messages notify the human unless explicitly quiet.
- `observe` records evidence without injecting it into another process's context. Task-only messages and links also preserve evidence without waking recipients.
- `yield` ends the current reasoning run without another provider call; ordinary waking mail resumes it. `finish` can include a result, status, recipients and references, delivering the handoff and ending the run in one tool call. Neither retires the named process. A finish sends a single fallback result to any legacy waking-message creditors not already reached by its explicit handoff.
- Explicit human interruptions, stopping and retirement remain the human's control mechanisms. The host does not autonomously retire agents or treat absence of a response as failure.

## Waiting for events

`select` is a terminal tool call for the present run, not a busy wait or a tool request that keeps the model running. Use it alone in an assistant turn. `any` or `all` accepts a nonempty array of predicates, optionally raced against `timeout_ms`. A timeout alone is also useful. For example, wait for one command to end, a handoff, or an elapsed deadline:

```json
{
  "any": [
    { "command_exit": 182 },
    { "message": { "from": "Verifier" } }
  ],
  "timeout_ms": 600000
}
```

Available predicates:

| Predicate | Condition |
|---|---|
| `message: {from?, task?, answers?}` | Undelivered mail, including passive peer mail |
| `command_exit: id` | The command reached a terminal state, successful or otherwise |
| `command_event: id` | An undelivered watcher event for that command |
| `task_state: {task, key, value?, absent?}` | Current shared state exists, equals the specified value, or is absent |
| `task_status: {task, status}` | Task is draft, ready, or closed |
| `claim_release: resource` | No active advisory claim for that exact resource |
| `agent_idle: name` | That named process is currently idle |

Predicates are evaluated against durable state, not a model. Human mail interrupts a wait. An unmatched peer message is queued even when marked waking. The next run receives the matching event and pending deliveries. Timeouts are absolute once armed, surviving a host restart; external processes themselves do not survive restart. Level-triggered predicates may already be satisfied when armed. They do not imply an external action succeeded: inspect exit codes, results and exact evidence. `agent_idle` is not proof of successful task completion.

## Command events

`bash` is synchronous shell work. `monitor` starts asynchronous work and returns a process ID and durable command record. Full outputs are stored in files regardless of its wake mode:

- `wake: "exit"` (default): wake on command termination.
- `wake: "event"`: additionally wake on complete JSON stdout lines containing a nonempty string `event` field. Ordinary logging is not notification.
- `wake: "lines"`: wake on each stdout line, as in older versions. Use only when line-by-line interaction is needed.

If an external job remains running, do not print the same state periodically as an event. Emit a change with evidence or terminal result and retain raw logs independently. Installed service files retain their existing line-steering convention; emit only meaningful events from them.

## Shared state and advisory claims

Task state is arbitrary JSON under a task and key, with an append-only history, attribution and current revision. Read `task_state {task}`, read one key with `{task,key}`, write `{task,key,value}` or remove with `{task,key,remove:true}`. Optional `expected` is the previous revision (or `null` for absent state); a mismatch does not apply the update. Typical keys are `objective`, `owner`, `blocker`, `next`, `milestone`, `decision`, and `evidence`. They are conventions, not required workflow phases.

`claim {resource,task?}` acquires an exact global advisory resource name atomically or returns the current holder. Claim before beginning a contended implementation slice. An owner can release its own claim with `{resource,release:true}`; the human can clear an abandoned one. Claims survive idle periods and host restarts and are released on retirement. They are not permissions, operating-system locks, or automatic enforcement of arbitrary external actions. Use precise resource names; separate actual writes, read-only verification, and reservation of a shared execution environment.

## Context and measurement

Use `context_checkpoint {memory, commitments?, reset?}` at a natural break. Record unresolved obligations, authoritative decisions, evidence references and enough context for the next assignment. The full transcript is unaffected. `reset:false` saves a version without trimming.

Use `diagnostics` to identify wake-only activity and accumulated usage. Metrics are evidence for investigation, not a productivity score: a no-tool response may be a useful decision, and a tool call may be redundant. Evaluate the substrate on comparable workloads, using independent outcomes and verified artifacts alongside recorded cost and latency.
