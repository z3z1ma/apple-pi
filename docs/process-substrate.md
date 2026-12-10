# Reasoning process substrate

Apple Pi gives reasoning processes mechanisms rather than prescribing an organization. Prioritize verified outcomes over visible activity. Use the model for intellectual work; use durable state, event delivery and scheduling for coordination. The existing `start` spelling remains an alias of `spawn` for recorded calls, scripts and views.

## Process and mailbox

- `spawn` creates a fresh named process; `fork` starts with an exact inherited context. Both first assignments wake the new process. Delegate a bounded, independently useful result, not ordinary status work.
- `send` deposits attributed mail. Informational peer mail is passive by default; use `wake: true` for an actionable handoff. Requests, answers and human-originated messages wake by default. `quiet` remains an explicit inverse of `wake`; contradictory values are rejected. Human-directed messages notify the human unless explicitly quiet.
- `observe` records evidence without injecting it into another process's context. Task-only messages and links also preserve evidence without waking recipients.
- `yield` ends the current reasoning run without another provider call; ordinary waking mail resumes it. `finish` can include a structured JSON result, explicit outcome, status, recipients and references, delivering the handoff and ending the run in one tool call. Neither retires the named process. A finish sends a single fallback result to any legacy waking-message creditors not already reached by its explicit handoff.
- Explicit human interruptions, stopping and retirement remain the human's control mechanisms. The host does not autonomously retire agents or treat absence of a response as failure.

## Waiting for events

`select` is a terminal tool call for the present browser run, not a busy wait or a tool request that keeps the model running. Use it alone in an assistant turn. `any` and `all` accept nonempty arrays of predicates or recursively nested groups, optionally raced against a root `timeout_ms`. A timeout alone is also useful. Nested `{ "timeout_ms": N }` predicates become true N milliseconds after the wait was armed, like any other leaf.

For example, resume when both independent processes report success, a test exits unsuccessfully with code 1, or the deadline expires:

```json
{
  "any": [
    {
      "all": [
        { "agent_completion": { "agent": "Builder", "outcome": "success", "after": "120" } },
        { "agent_completion": { "agent": "Verifier", "outcome": "success", "after": "120" } }
      ]
    },
    { "command_exit": { "id": 182, "exit_code": 1 } },
    { "timeout_ms": 600000 }
  ]
}
```

Available predicates:

| Predicate | Condition |
|---|---|
| `message: {from?, task?, answers?}` | Undelivered mail, including passive peer mail |
| `command_exit: id` | The command reached a terminal state, successful or otherwise |
| `command_exit: {id, state?, exit_code?, success?}` | The command reached a terminal state matching all supplied filters; `success:true` means exited with code 0, `false` any other terminal outcome |
| `command_event: id` | An undelivered watcher event for that command |
| `task_state: {task, key, value?, absent?}` | Current shared state exists, equals the specified value, or is absent |
| `task_status: {task, status}` | Task is draft, ready, or closed |
| `claim_release: resource` | No active advisory claim for that exact resource |
| `agent_idle: name` | That named process is currently idle |
| `agent_completion: {agent, outcome?, runId?, after?}` | A completed run matches the supplied outcome and exact ID or later-than cursor |
| `timeout_ms: N` | N milliseconds elapsed since the wait was armed |
| `any: [...]` / `all: [...]` | At least one / every child expression is currently true |

Predicates are evaluated against durable state, not a model. Human mail interrupts a wait. An unmatched peer message is queued even when marked waking. The next run receives the matching branch evidence and pending deliveries. Timeouts are absolute once armed, surviving a host restart; external processes themselves do not survive restart. These are level-triggered predicates: they may already be satisfied when armed; an `all` group must be true together, not merely have had each predicate true at some unrelated time. `agent_idle` is not proof of successful task completion. Inspect outcomes, results and exact evidence.

## Process completion records

Each reasoning run has a stable ID. Unlike a process identity, it refers to only one period of execution. A process can execute many runs over its lifetime. `finish` ends the current run with optional structured result and metadata, not the persistent process itself:

```json
{
  "outcome": "success",
  "message": "Parser verified.",
  "result": { "tests": 31, "failed": 0 },
  "refs": ["file:src/parser.ts"],
  "to": ["Lead"]
}
```

Use `success`, `failure` or `cancelled` for an explicit declared outcome; `finish` defaults to success (legacy `status` remains descriptive). A natural prose ending, `yield`, or browser `select` suspends a run rather than asserting successful work. Runtime errors, cancellation and host interruption are separately recorded. A completion is an attributed record, not proof that the work is correct.

`completions({agent?})` inspects run history without waking the agent. It returns a cursor and completed runs newest first, including run ID, process identity, timings, outcome and any result and metadata. The `agent_completion` selector returns matching evidence; without an ID or cursor it can match an old run. Use `runId` for one exact run or `after` for a later run (decimal string ID, `"0"` for no prior run); these cannot be combined. Capture a cursor before issuing a new assignment if the next result, rather than a previous successful result, is relevant. The cursor includes runs already started, so capture it *before* sending work. If a specific active run is the relevant one, select its exact ID instead.

## Command events

`bash` is synchronous shell work. `monitor` starts asynchronous work and returns a process ID and durable command record. Full outputs are stored in files regardless of its wake mode:

- `wake: "exit"` (default): wake on command termination.
- `wake: "event"`: additionally wake on complete JSON stdout lines containing a nonempty string `event` field. Ordinary logging is not notification.
- `wake: "lines"`: wake on each stdout line, as in older versions. Use only when line-by-line interaction is needed.

If an external job remains running, do not print the same state periodically as an event. Emit a change with evidence or terminal result and retain raw logs independently. Installed service files retain their existing line-steering convention; emit only meaningful events from them.

## Shared state and advisory claims

Task state is arbitrary JSON under a task and key, with an append-only history, attribution and current revision. Read `task_state {task}`, read one key with `{task,key}`, write `{task,key,value}` or remove with `{task,key,remove:true}`. Optional `expected` is the previous revision (or `null` for absent state); a mismatch does not apply the update. Typical keys are `objective`, `owner`, `blocker`, `next`, `milestone`, `decision`, and `evidence`. They are conventions, not required workflow phases.

`claim {resource,task?}` acquires an exact global advisory resource name atomically or returns the current holder. Claim before beginning a contended implementation slice. An owner can release its own claim with `{resource,release:true}`; the human can clear an abandoned one. Claims survive idle periods and host restarts and are released on retirement. They are not permissions, operating-system locks, or automatic enforcement of arbitrary external actions. Use precise resource names; separate actual writes, read-only verification, and reservation of a shared execution environment.

### Example: coordinating writes to a shared module

Before editing, attempt to acquire a precisely named resource:

```json
{ "resource": "file:src/parser.ts", "task": 27 }
```

The operation returns `acquired: true` and the claim record if the resource was unowned or was already held by the same actor for the same task. On contention it returns `acquired: false` and the existing claim, including its owner and optional task. The caller can work on a different resource or wait:

```json
{ "any": [{ "claim_release": "file:src/parser.ts" }], "timeout_ms": 60000 }
```

A release event means the resource is free at the time of selection, not that the waiter owns it. Attempt the acquisition again; another waiter may win. No automatic queue or fairness guarantee is implied. Once work and any necessary validation are complete, release it:

```json
{ "resource": "file:src/parser.ts", "release": true }
```

Claims are workspace-global, even if associated with different tasks. The resource is an exact case-sensitive string; a claim for a directory does not automatically cover files underneath it, and aliases for the same file do not conflict. Agree on canonical names. A task closing, an agent yielding, or a host stopping does not implicitly release a browser claim. This lets an owner retain responsibility across reasoning runs; it also means forgotten claims need explicit release or retirement. The human can clear an abandoned claim. The task page displays task-associated claims, and `introspect` can inspect `active_claims` and the historical `claims` table.

## Context and measurement

Use `context_checkpoint {memory, commitments?, reset?}` at a natural break. Record unresolved obligations, authoritative decisions, evidence references and enough context for the next assignment. The full transcript is unaffected. `reset:false` saves a version without trimming.

Use `diagnostics` to identify wake-only activity and accumulated usage. Metrics are evidence for investigation, not a productivity score: a no-tool response may be a useful decision, and a tool call may be redundant. Evaluate the substrate on comparable workloads, using independent outcomes and verified artifacts alongside recorded cost and latency.
