# Reasoning process substrate

Apple Pi gives reasoning processes mechanisms rather than prescribing an organization. Prioritize verified outcomes over visible activity. Use the model for intellectual work; use durable state, event delivery and scheduling for coordination. The existing `start` spelling remains an alias of `spawn` for recorded calls, scripts and views. Other former tool and predicate names remain [compatibility aliases](tool-vocabulary.md); new model requests advertise the canonical names. This guide describes the browser host. See the [operation schemas](reference-schemas.md) for arguments and [native capabilities](plugin-capabilities.md) for the separate Pi extension. A process (agent/trajectory) persists across many reasoning runs; a run is one admitted period of model and tool execution, which can include multiple inferences and may launch OS commands that outlive it.

## Process and mailbox

- `spawn` creates a fresh named process; `fork` starts with an exact inherited context. Both first assignments wake the new process. Delegate a bounded, independently useful result, not ordinary status work.
- `send` deposits attributed mail. Informational peer mail is passive by default; use `wake: true` for an actionable handoff. Requests, answers and human-originated messages wake by default. `quiet` remains an explicit inverse of `wake`; contradictory values are rejected. Human-directed messages notify the human unless explicitly quiet.
- Task-only mail is recorded without delivery unless `broadcast:true` or explicit recipients are supplied. A broadcast requires a task and excludes the sender; its participants receive passive peer mail by default even if also requesting a response from one peer. Direct responder, reply sender and explicit recipients take precedence over broadcast, with duplicate recipients delivered once. An answer without `to` or `task` inherits the original sender and task; only the named responder may answer. A request on a closed task also gives its last closer a passive notice (unless the closer is the sender or already directly addressed).
- `observe` records evidence without injecting it into another process's context. Task-only messages and links also preserve evidence without waking recipients.
- `yield` ends the current reasoning run without another provider call; ordinary waking mail resumes it. `exit` can include a structured JSON result, explicit outcome, status, recipients and references, delivering the handoff and ending the run in one tool call. Neither retires the named process. An exit sends a single fallback result to any legacy waking-message creditors not already reached by its explicit handoff.
- Explicit human interruptions, stopping and retirement remain the human's control mechanisms. The host does not autonomously retire agents or treat absence of a response as failure.

## Waiting for events

`select` is a terminal tool call for the present browser run, not a busy wait or a tool request that keeps the model running. Use it alone in an assistant turn. `any` and `all` accept nonempty arrays of predicates or recursively nested groups, optionally raced against a root `timeout_ms`. A timeout alone is also useful. Nested `{ "timeout_ms": N }` predicates become true N milliseconds after the wait was armed, like any other leaf. Choose exactly one root `any` or `all`, or a timeout alone. There are at most 32 levels and 1024 event nodes. A minimal wait for mail or a timeout is:

```json op=browser:select
{"any":[{"message":{}}],"timeout_ms":60000}
```

For historical results, use a cursor: `runs({agent:"Builder"})` returns a decimal-string cursor including already-started runs; pass it as `after` to wait only for later runs. Capture before sending a new assignment; use `runId` instead for a known run. See [completion records](#process-completion-records) below.

For example, resume when both independent processes report success, a test exits unsuccessfully with code 1, or the deadline expires (replace names, cursor and command ID with discovered values):

```json op=browser:select
{
  "any": [
    {
      "all": [
        { "run_completion": { "agent": "Builder", "outcome": "success", "after": "120" } },
        { "run_completion": { "agent": "Verifier", "outcome": "success", "after": "120" } }
      ]
    },
    { "command_exit": { "id": 182, "exit_code": 1 } },
    { "timeout_ms": 600000 }
  ]
}
```

Available predicates (see [shared state and claims](#shared-state-and-advisory-claims), [task outcomes](#task-outcomes-and-resource-accounting) and [task controls](task-execution.md) for their semantics):

| Predicate | Condition |
|---|---|
| `message: {from?, task?, answers?}` | Undelivered mail, including passive peer mail |
| `command_exit: id` | The command reached a terminal state, successful or otherwise |
| `command_exit: {id, state?, exit_code?, success?}` | The command reached a terminal state matching all supplied filters; `success:true` means exited with code 0, `false` any other terminal outcome |
| `command_event: id` | An undelivered watcher event for that command |
| `state: {task, key, value?, absent?}` | Current shared state exists, equals the specified value, or is absent |
| `state: {task, key?, prefix?, after, value?, absent?}` | Earliest matching state revision strictly after cursor (including deletion); omit key/prefix to watch whole task |
| `observation: {after?, subject?, task?}` | An observation after its ID cursor with exact subject and/or focused task |
| `link: {after?, from?, relation?, to?}` | A link after its ID cursor matching exact recorded reference strings and relation |
| `human_answer: {request, after?}` | A human response to that request's message ID, even if addressed to another agent or previously delivered |
| `elicitation: {id}` | The structured question is answered or cancelled; returns the record and disposition |
| `consultation: {id}` | The consultation completed or was cancelled; returns the deliberation record |
| `artifact_revision: {path, after?, revision?}` | A link after its ID cursor whose source or destination is `file:<absolute path>@<revision>` |
| `task_status: {task, status}` | Task is draft, ready, blocked, or closed |
| `task_result: {task, outcome?, completionId?, after?}` | A recorded task closure with optional exact outcome, ID or later-than cursor |
| `task_control: {task, state}` | Exact owned work is idle/running, or the admission mode is paused/cancelled |
| `task_budget: {task, dimension, threshold?}` | Recorded subtree usage meets a fraction of the configured advisory USD/response target |
| `lock_release: resource` | No active advisory claim for that exact resource |
| `lock_available: {resource or resources, task?, mode?}` | All requested exact names could be acquired by this waiter without conflicting holdings; no reservation |
| `agent_idle: name` | That named process is currently idle |
| `run_completion: {agent, outcome?, runId?, after?}` | A completed run matches the supplied outcome and exact ID or later-than cursor |
| `timeout_ms: N` | N milliseconds elapsed since the wait was armed |
| `any: [...]` / `all: [...]` | At least one / every child expression is currently true |

See [structured elicitation and consultation](elicitation.md) for the two decision predicates. Predicates are evaluated against durable state, not a model. Human mail interrupts a wait, subject to task admission controls. An unmatched peer message is queued even when marked waking. The next run receives the matching branch evidence and pending deliveries. Timeouts are absolute once armed, surviving a host restart; external processes themselves do not survive restart. These are level-triggered predicates: they may already be satisfied when armed; an `all` group must be true together, not merely have had each predicate true at some unrelated time. `agent_idle` is not proof of successful task completion. Inspect outcomes, results and exact evidence.

## Process completion records

Each reasoning run has a stable ID. Unlike a process identity, it refers to only one period of execution. A process can execute many runs over its lifetime. `exit` ends the current run with optional structured result and metadata, not the persistent process itself:

```json op=browser:exit
{
  "outcome": "success",
  "message": "Parser verified.",
  "result": { "tests": 31, "failed": 0 },
  "refs": ["file:/work/src/parser.ts"],
  "to": ["Lead"]
}
```

Use `success`, `failure` or `cancelled` for an explicit declared outcome; `exit` defaults to success (legacy `status` remains descriptive). A natural prose ending, `yield`, or browser `select` suspends a run rather than asserting successful work. Runtime errors, cancellation and host interruption are separately recorded. A completion is an attributed record, not proof that the work is correct.

`runs({agent?})` inspects run history without waking the agent. It returns a cursor and completed runs newest first, including run ID, process identity, timings, outcome and any result and metadata. The `run_completion` selector returns matching evidence; without an ID or cursor it can match an old run. Use `runId` for one exact run or `after` for a later run (decimal string ID, `"0"` for no prior run); these cannot be combined. Capture a cursor before issuing a new assignment if the next result, rather than a previous successful result, is relevant. The cursor includes runs already started, so capture it *before* sending work. If a specific active run is the relevant one, select its exact ID instead.

## A first delegated task

This is one optional coordination pattern, not a required workflow. Start with a fresh browser agent and ask it to create a task, ask an independent peer to produce a tiny result, and wait for that result. The following are model-tool calls (not shell commands), with illustrative IDs and names:

1. `task_create({title:"Check a sum",body:"Independently compute 6 + 7."})` returns the real task ID and artifact path. `task_join({task:27})` joins and focuses on it; substitute its actual ID for 27.
2. `spawn({name:"Checker",task:27,message:"Compute 6 + 7 independently. Use exit with outcome success and result {sum:<computed answer>} if verified, or failure otherwise; send the result to Mira."})` starts the peer immediately. Choose a free name and substitute your own agent name for Mira. Assignment is distinct from membership.
3. For this new identity, wait for its first run with `select({any:[{run_completion:{agent:"Checker",after:"0"}}],timeout_ms:60000})`. For an existing idle peer, first call `runs({agent:"Checker"})`, capture its cursor, then `send({to:["Checker"],message:"Recheck 6 + 7 and exit with the result.",wake:true})`; use that captured cursor instead of `"0"`. If the peer is already running, select its exact run ID if it is the one you need. Do not filter for success if you also need to learn about failure.
4. When resumed, inspect `runs({agent:"Checker"})` and the selected run evidence; distinguish a timeout from completion. Check the arithmetic yourself and record the actual result using `task_status({task:27,status:"closed",completion:"success",outcome:"Independent sum checked",result:{sum:13}})` only after verification. Otherwise record the actual unsuccessful outcome or continue working.
5. Hand off the result with `send` to the requesting peer (or report it in your reply to the human). Closing the task is not cancellation, and leaving does not close it. The task page retains its artifact, result and history. The [task execution guide](task-execution.md) explains ownership, controls and refusal cases. The [scripted host test](../test/select.test.ts) exercises this first-result pattern with no provider credentials.

## Command events

`bash` is synchronous shell work. `monitor` starts asynchronous work and returns a process ID and durable command record. Full outputs are stored in files regardless of its wake mode:

- `wake: "exit"` (default): wake on command termination.
- `wake: "event"`: additionally wake on complete JSON stdout lines containing a nonempty string `event` field. Ordinary logging is not notification.
- `wake: "lines"`: notify on each stdout line. Use only when line-by-line interaction is needed.

Both notification modes collect lines in a fixed 3-second window starting at the first pending notification, then deliver them together. Completion flushes any pending lines alongside the exit notification. Lines remain separate records; a busy agent takes pending records at its next inference boundary. Agent-owned services use the same batching.

If an external job remains running, do not print the same state periodically as an event. Emit a change with evidence or terminal result and retain raw logs independently. Installed service files retain their existing line-steering convention; emit only meaningful events from them.

## Shared state and advisory claims

Task state is arbitrary JSON under a task and key, with an append-only history, attribution and current revision. Read `state {task}`, read one key with `{task,key}`, write `{task,key,value}` or remove with `{task,key,remove:true}`. Optional `expected` is the previous revision (or `null` for absent state); a mismatch does not apply the update. Keys and prefixes must be nonblank and at most 200 characters; each JSON value is at most 16 KiB serialized (put larger artifacts in task files). Typical keys are `objective`, `owner`, `blocker`, `next`, `milestone`, `decision`, and `evidence`. They are conventions, not required workflow phases.

Use slash-delimited hierarchical keys. `{task,prefix:"jobs"}` lists `jobs` and its descendants such as `jobs/parser`, not `jobs2`. Read all or a filtered subtree using `snapshot:true` to obtain `{cursor,states}` from one transaction. The cursor is the workspace-wide state-event ID (0 before any events); unrelated task revisions can advance it. `at:<cursor>` reconstructs the state at that event cutoff. Use cursors returned by snapshots for committed historical snapshots; arbitrary revision IDs from inside a multi-key transaction are event-replay cutoffs and may not represent a committed snapshot.

For correlated changes or atomic compare-and-set of several keys, use a single transaction:

```json op=browser:state
{
  "task": 27,
  "transaction": [
    {"key": "jobs/parse", "expected": 12, "value": "done"},
    {"key": "jobs/verify", "expected": null, "value": "queued"},
    {"key": "jobs/obsolete", "remove": true},
    {"key": "jobs/owner", "expected": 8}
  ]
}
```

A transaction has 1–128 entries. All preconditions compare against the original state; no mutations are published unless every comparison passes. Each key may occur once. The last entry is a compare-only guard; omitting `expected` makes a mutation unconditional. A mismatch yields `applied:false`, `conflicts` (keys), and `records` (current state per requested key). A success yields the post-transaction records. JSON null is a real value; deletion is distinct. Byte-identical writes and deletion of absent state produce no new revision.

After reading a snapshot, select `{ "state": { "task": 27, "prefix": "jobs", "after": 12 } }` (substitute the snapshot cursor). Unlike a current-value predicate, the revision watch finds durable history even if a matching value was later replaced, or a key was removed and recreated. It returns the actual matching key and revision. Use that revision as the next `after` to replay successive events; a deletion is returned with `absent:true`, not a null JSON value. With `after`, omitting value and absent matches any change, `absent:true` matches deletion, and `absent:false` matches a present value. Independent history predicates remain true once their matching event exists, so nested `all` may combine past records with current-state requirements.

Observation, link, human-answer and artifact-revision predicates likewise match durable records, with numeric exclusive `after` cursors in their respective tables (0 if omitted). Read the appropriate maximum ID before initiating new work when only new evidence matters. They do not consume records. Artifact revisions are explicitly published references, not filesystem notifications: for example, link `task:27` via `produced` to `file:/absolute/report.txt@sha256:<digest>`. This matches a waiter on that path and optional revision. The host does not hash or monitor arbitrary files on behalf of the predicate; the assertion identifies the revision the author recorded, not proof of current file bytes.

`lock {resource,task?}` acquires an exact global advisory resource name exclusively or returns the current holder. Use `resources: [...]` instead of `resource` to request up to 100 distinct names in one atomic all-or-none acquisition. The optional `mode:"shared"` permits simultaneous shared holders; an exclusive request conflicts with every other holder. Claim before beginning a contended implementation slice. An owner can release its own claim with `{resource,release:true}`; the human can clear an abandoned one. Claims survive idle periods and host restarts and are released on retirement. They are not permissions, operating-system locks, or automatic enforcement of arbitrary external actions. Use precise resource names; separate actual writes, read-only verification, and reservation of a shared execution environment.

### Example: coordinating writes to a shared module

Before editing, attempt to acquire a precisely named resource:

```json op=browser:lock
{ "resource": "file:src/parser.ts", "task": 27 }
```

The operation returns `acquired: true`, `claims` (all requested holdings), and the legacy single `claim` record if all resources are compatible. On contention it returns `acquired: false`, an empty `claims` array, and `blockers` (all conflicting holdings with owner, task, mode and deadline). A repeated acquisition by the same actor for the same task and mode is idempotent; changing task or mode requires release and reacquisition. The caller can work on a different resource or wait:

```json op=browser:select
{ "any": [{ "lock_release": "file:src/parser.ts" }], "timeout_ms": 60000 }
```

A release event means the resource is free at the time of selection, not that the waiter owns it. Attempt the acquisition again; another waiter may win. A `lock_available` predicate can instead test compatibility for a shared or multi-resource request, including the waiter's own matching holdings. No automatic queue or fairness guarantee is implied. Pending `select_waits` records expose the wait expression and `active_claims` exposes current holders; a potential cycle of waits is diagnostic, not proof of deadlock (nested alternatives, timeouts and human intervention may resolve it). Once work and any necessary validation are complete, release it:

```json op=browser:lock
{ "resource": "file:src/parser.ts", "release": true }
```

Claims are workspace-global, even if associated with different tasks. The resource is an exact case-sensitive string; a claim for a directory does not automatically cover files underneath it, and aliases for the same file do not conflict. Agree on canonical names. A task closing, an agent yielding, or a host stopping does not implicitly release a browser claim. This lets an owner retain responsibility across reasoning runs; it also means forgotten claims need explicit release or retirement. The human can clear an abandoned claim. A multi-resource release drops the caller's holdings on the specified names; the human releases all holders on those names. A holder can transfer one resource using `{resource,transfer_to:"peer-name"}` (or `"human"`). This records the old holding as transferred and creates the new holding in the same transaction, preserving task, mode and expiry. Transfer is refused if the target already holds that name.

Optional `lease_ms` sets an absolute expiry deadline on newly acquired holdings; repeating a matching claim does not renew a lease. Held claims cease to conflict at their deadline, and the host records expiration at that deadline and checks waiters even without incoming mail, including on restart. A lease is advisory, not fencing: an overdue owner may still be acting. Do not treat a lease as protection against external concurrent writes.

The task page displays task-associated claims, and `introspect` can inspect `active_claims` and the historical `claims` table.

## Context and measurement

Use the model-only memory `checkpoint {memory, commitments?, reset?}` at a natural break (see [context lifecycle](context-lifecycle.md); not a portable host checkpoint). Record unresolved obligations, authoritative decisions, evidence references and enough context for the next assignment. The full transcript is unaffected. `reset:false` saves a version without trimming.

Use `stats` to identify wake-only activity and accumulated usage. Metrics are evidence for investigation, not a productivity score: a no-tool response may be a useful decision, and a tool call may be redundant. Evaluate the substrate on comparable workloads, using independent outcomes and verified artifacts alongside recorded cost and latency.

## Task outcomes and resource accounting

A task's lifecycle (`draft`, `ready`, `blocked`, `closed`) is distinct from its execution mode and its result. Blocking records a nonblank reason and optional references, suppresses task quiescence reminders, and does not change execution admission. Changing the blocker records another transition; leaving blocked clears its current metadata but preserves transition history. A close can carry an explicit `completion` of `success`, `failure`, or `cancelled` plus an optional structured JSON `result` and descriptive `outcome`. Legacy closes without an explicit classification are `unspecified`, never inferred successes. Closing also ends all active membership, focus on that task and spawn assignments. Affected agents receive a quiet notice, without interrupting active work. Reopening preserves the immutable completion record but does not restore staffing; a subsequent close creates a new record.

```json op=browser:task_status
{
  "task": 28,
  "status": "closed",
  "completion": "success",
  "outcome": "All regression checks passed.",
  "result": { "passed": 31 }
}
```

Use `task_results({task})` for a completion history and cursor, and `select` with `task_result: {task, outcome?, after?, completionId?}` to wait for a particular outcome or completion. `after` and `completionId` are decimal-string cursors and are mutually exclusive. Capture the history cursor before assigning work when you mean a new completion, not an earlier one.

Run ownership is fixed on admission; see [ownership and control](task-execution.md) for the exact precedence. Read `task_usage({task})` for totals directly owned by that task and totals for its entire descendant task tree; spending with missing cost values is identified separately.

See [task accounting](task-accounting.md) for advisory spending targets, enforced admission caps, hierarchical scope and exclusions, and [task execution workspaces](task-workspaces.md) for opt-in working-directory selection.

`select` with `task_budget: {task,dimension,threshold?}` waits for cumulative subtree usage to reach a fraction of that task's configured `usd` or `responses` target (`threshold` defaults to `1`). This observes a level, not a reservation or hard stop; absent targets cannot match. A cost total may undercount spend where the provider does not record a price.

See [task execution controls](task-execution.md) for exact group pause, cancellation, resume and restart behavior.

## Inspection without waking anyone

Use the stable read-only [coordination projections](coordination-projections.md) through `introspect` to inspect process status, task overview, ownership, nested wait expressions, dependency edges and exact claim conflicts. They are projections of recorded facts, not new scheduler authority.
