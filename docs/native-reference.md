# Native Pi extension (experimental): operator guide and reference

The native extension runs **inside ordinary Pi**, without the Apple Pi browser host, SQLite, HTTP server or a second inference loop. Pi owns models, credentials, basic file/shell tools, session history and TUI/RPC. This is different from the [compiled native browser-host CLI](native-cli.md) and the [desktop shell](desktop.md). The [browser host](host-reference.md) remains the primary product; similar capabilities here have different lifecycles and storage.

## Install and activate

Use Node 26 and **Pi 1.9.1** (`@earendil-works/pi-coding-agent`, exact version). From a local checkout with the normal dependencies installed, the bundled CLI is `node_modules/.bin/pi`; below, `pi` means that version of the executable on PATH (or use its absolute path). Check `pi --version` first. This is a private local package, not a published npm extension or a promise of Git install compatibility.

Choose a Pi profile. The usual settings file is `~/.pi/agent/settings.json`, or `settings.json` under the directory selected by `--agent-dir` or `PI_CODING_AGENT_DIR`. Merge these fields into that profile's existing JSON; do not replace unrelated settings:

```json
{
  "compaction": { "enabled": false },
  "cacheWarming": "off"
}
```

Configure models and credentials through Pi's normal provider settings. The extension never changes your settings. Avoid other extensions that transform context or force a system prompt. Background peers inherit the foreground model/effort, use configured native/file-backed providers, and do not load other extensions. A provider available only via another foreground extension may not work for peers; do not expect automatic substitution.

From your local workspace, load once:

```sh template
pi -e /absolute/path/to/apple-pi
```

Or install for future sessions of the active profile:

```sh template
pi install /absolute/path/to/apple-pi
pi
```

Use the same `--agent-dir` (if specified) for every invocation. Pi may warn that the root's standalone SDK dependencies should be peer dependencies; this known warning is distinct from an extension load failure. `pi list` checks persistent installation, not activation.

In a normal persistent TUI session, enter `/apple-pi`. Expect **Apple Pi native profile active.** Persistent RPC mode is also supported (dialogs require a UI-capable client). Print/JSON or `--no-session` are refused, as are wrong Pi versions or incompatible settings. For example, a profile with compaction enabled gets `Apple Pi requires compaction.enabled=false and cacheWarming="off" in Pi settings.` Fix the active profile, quit/relaunch a persistent session, then check status again. Command discovery alone is not proof of a valid profile.

## First workflow: review a local document

The following is a guided interactive exercise, not a promise about a model's wording or tool choices. Use a disposable local workspace with a small README. Ordinary inference uses your Pi provider. To check behavior without paid credentials, use the deterministic fixtures under [Checks](#checks).

1. After `/apple-pi` confirms activation, enter `/ap-task-new Review README` and note the returned task ID and directory. Inspect `/ap-task <id>`. The task is draft, without participants. Enter `/ap-task-status <id> ready`; this does not run an agent.
2. Ask main: “Join task `<id>`, put the README review scope in its `task.md`, create an idle peer named Reviewer assigned to the task, record the current run cursor before waking Reviewer, and ask it to independently report file/line references. Wait for that new run, not historical success.” For example, the following are **tool arguments for the agent**, not shell commands or slash commands; replace task `1` and cursors with actual returned values:

   `task_join`:

   ```json op=native:task_join
   {"task":1,"pickup":true}
   ```

   `spawn`:

   ```json op=native:spawn
   {"name":"Reviewer","task":1}
   ```

   `runs`:

   ```json op=native:runs
   {"agent":"Reviewer"}
   ```

   `send`:

   ```json op=native:send
   {"to":["Reviewer"],"message":"Review setup prerequisites; exit with a result and file/line references.","wake":true}
   ```

   `select`:

   ```json op=native:select
   {"any":[{"run_completion":{"agent":"Reviewer","after":"0"}}],"timeout_ms":60000}
   ```

   Use the `runs` cursor in place of `"0"`; accept any outcome, then inspect the actual returned outcome/result. A timeout is not a failure report from the peer. `send` reports acceptance with an envelope ID; it is not proof of delivery or completion. `/ap-peers` shows status and record paths. `/ap-send Reviewer Please include the Node version` wakes that peer (replace its name with the actual one). Slash commands follow Pi's dispatch and may wait until the current foreground tool finishes; Escape cancels a foreground wait.
3. Have main compare the review against the source and record a `link` to evidence. Inspect `/ap-review tasks <id>` or ask main to call `introspect` as below. Task participation and run ownership are explicit: a spawned peer's task assignment is for its initial run ownership, not an automatic task closure. A quiet handoff can record a peer's findings without waking main; `select` can consume pending mail while an agent is in a run. A positive run outcome is an agent report, not proof of correctness.
4. Have main close the task only after checking findings. For example, call `task_status` with an explicit outcome and JSON result:

   ```json op=native:task_status
   {"task":1,"status":"closed","completion":"success","outcome":"Checked README prerequisites","result":{"reviewed":"README.md"}}
   ```

   `task_results({"task":1})` returns immutable completion history and a cursor. Alternatively close it yourself with `/ap-task-status 1 closed --success Checked prerequisites` and confirm. Reopen via `/ap-task-status 1 ready`; the close history remains. Failure or cancellation can be recorded explicitly too.
5. Inspect `/ap-task-state <id>` and `/ap-claims` if agents used state/claims. Try `/ap-task-execution <id>` to inspect admission, and `/ap-task-budget <id>` to inspect observed usage (not a billing ledger). Ask main to record a `checkpoint` with important memory; use `reset:false` for a record without replacing working context. Use `/ap-stop all` to stop background peers, not the foreground. Quit/reload the foreground and resume the same Pi history: saved task/link/run records and accepted context survive, but no live peer or wait is restored. Uninstall with `pi remove /absolute/path/to/apple-pi` in the same profile after stopping. Removal does not erase native session history.

## Agent tool reference

All 26 canonical additional tool signatures below use `?` for an optional property; the arguments are one JSON object, IDs for tasks are positive integers, and `result`/state values are JSON. For exact types and limits, see the [generated registry and JSON schemas](reference-schemas.md). Legacy callable names are hidden from provider declarations; the generated registry lists actual registered aliases. Restricted Pi tool sets may omit aliases or canonical tools. Native record collection names remain unchanged. The foreground and peers install the same stack, except dialogs require the foreground.

### Peers, waits and run settlement

| Signature | Behavior / result |
|---|---|
| `spawn({name?,message?,task?,namespace?})` | Fresh native session, unique name (generated if omitted), no conversation. Message starts it; without one it is idle. Returns actual name. Optional initial run owner task and task workspace cwd (`namespace:true` requires task). |
| `fork({name?,message?,task?,namespace?})` | Same launch options; copies own accepted context and history through the last complete tool batch, excluding the calling batch. Returns actual name and cutoff entry, or refuses inconsistent pairing. Does not copy filesystem, mail, or running processes. |
| `send({to,message,quiet?,wake?,refs?})` | Nonempty recipient name array, string message, optional string reference array. Quiet by default; `wake:true` or `quiet:false` wakes idle recipients. Conflicting flags, unknown/self/stopped targets refused before sending. Returns acceptance per target and envelope ID. |
| `peers({})` | Live names, state, origin, unacknowledged count, session path and recent message. Passive. |
| `select({any?,all?,timeout_ms?})` | Wait for native conditions within a live tool call; see below. Returns nested index/event evidence or timeout. |
| `exit({outcome?,result?,message?,to?,refs?,status?})` | End current run with explicit success (default), failure or cancelled; optional JSON result and quiet handoff (requires message with `to`). Legacy status is metadata, with failure/cancelled defaults. |
| `yield({message?})` | End run as suspended; still available for future waking mail. |
| `runs({agent?})` | Settled history (self default), newest first, and decimal-string group cursor including active run IDs. Records agent/sessionId, run ID, start/end timestamps, outcome and optional result/metadata. |

Mail is quiet by default: it is recorded without inference for idle recipients, or queued for busy recipients then delivered by `select` or at settlement. Human `/ap-send` wakes. Acceptance, native record acknowledgement, and run response are separate events; ambiguous delivery is reported rather than retried automatically. No durable undelivered mailbox. A fresh idle peer may not have a JSONL file yet.

`select` takes either nonempty `any` or `all` groups (nested up to 32 levels and 1024 event nodes) with optional independent root timeout; a root timeout alone is allowed. Supported leaf objects:

- `message:{from?}`: pending direct mail, including quiet mail, only consumed on selected branches. Already recorded quiet mail in context is not pending; passive lifecycle notices never satisfy a message wait.
- `agent_idle:name`, `task_status:{task,status}` (draft, ready, blocked or closed), `state:{task,key?,prefix?,after?,value?,absent?}`.
- `lock_release:resource` (fully free), `lock_available:{resource?,resources?,task?,mode?}` (compatibility test, not a reservation).
- `task_result:{task,outcome?,completionId?,after?}`, `run_completion:{agent,outcome?,runId?,after?}`. Exact ID and `after` are mutually exclusive; absent a cursor this can match historical evidence. Capture the relevant cursor before new work.
- `task_control:{task,state}`, `task_budget:{task,dimension,threshold?}` (fraction of target, default 1), `timeout_ms:N` (leaf measured from arming).

Level predicates can match immediately. Native `all` requires simultaneous truth; native `any` selects the first matching branch in expression order, unlike the browser's all-matching report. Only selected queued mail is consumed once, into the tool result. No polling or inference while waiting. Escape/stop/shutdown cancels the wait, and waits are ephemeral — no continuation across restart/session switch. Human input does not automatically interrupt unrelated waits.

Call `exit` or `yield` alone; mixed batches are refused. Natural replies are suspended; provider errors failure; aborted runs cancelled. Completion is published at SDK settlement, or interrupted if disposal or an earlier generation left an unsettled run. Terminal tools neither retire peers nor change tasks. A new waking message can start another run.

### Tasks, coordination and usage

| Signature | Behavior / result |
|---|---|
| `task_create({title,body?,path?,workspace?,parent?})` | Creates draft without participants; returns task, directory and `task.md` path. One-line title, optional Markdown body; existing `task.md` at supplied path is kept. Parent links another task; optional launch cwd. |
| `task_rename({task,title})` | Retitles task, no wake or participation change; edit `task.md` for description. |
| `task_join({task,pickup?})` | Join and focus, with task facts; pickup defaults false, true requires ready and unoccupied; closed tasks must be reopened first. |
| `task_leave({task})` | Leave and clear own focus if applicable; status unchanged. |
| `task_status({task,status,outcome?,completion?,result?,reason?,refs?})` | Set draft/ready/blocked/closed. Block needs a nonblank `reason`, optional `refs`; does not change execution admission. Close needs legacy string summary/reference `outcome` or explicit completion success/failure/cancelled, optional JSON result. Returns task, completion and non-closed children. |
| `task_results({task})` | Immutable close history newest first, decimal-string IDs and cursor. |
| `tasks({})` | List tasks, directory, participants and focus; passive. |
| `read_task({task})` | Metadata and current Markdown description. |
| `state({task,key?,prefix?,snapshot?,at?,value?,remove?,expected?,transaction?})` | Read/write task-local versioned JSON; compare revisions, historical snapshots and atomic transaction as below. |
| `lock({resource?,resources?,task?,mode?,lease_ms?,release?,transfer_to?})` | Advisory same-process resource claims, atomic acquisition and blockers; see below. |
| `task_control({task,action?})` | Inspect (default `status`), `pause`, `resume`, `cancel` task-owned mailbox admission. |
| `task_budget({task})` | Read direct/subtree observed usage and remaining advisory targets. Only human command changes targets. |

Task mutations themselves wake nobody. Identity is native session ID, not reusable peer name. Closing ends participation, clears focus targeting that task and permanently releases its implicit peer launch assignments, sending each affected live session a quiet host notice (including a participating closer). Other task assignments are unaffected. Legacy closes have unspecified outcome, not inferred success; reopening preserves completion history but does not restore assignments. Closed tasks must be reopened before joining or assigning new peers. Startup and reopening also reconcile stale assignments left by older closure records, without adding another completion. Closing does not stop active runs, release claims or force descendants closed. `namespace:true` changes launch cwd to the specified task workspace or lazily creates `task.dir/workspace`; it is not filesystem isolation.

State reads omit key to list or specify a key, prefix (exact key and slash-delimited descendants), `snapshot:true` for current records and revision cursor, or `at` for historical state. JSON null is distinct from absence. For example, `state({"task":1,"key":"review/status","value":null,"expected":null})` creates a null-valued record only if absent. Use its returned revision for subsequent comparisons. A transaction of 1–128 `{key,value?,remove?,expected?}` items compares all expected revisions first, then applies all writes or none in one file replacement; expected-only items are guards. `remove:true` deletes; do not also write value. Revisions increase across deletion/recreation. No pre-upgrade history beyond legacy current state can be recovered.

Claims use exactly one `resource` or `resources` (1–100 distinct exact names, each 1–2048 characters), optional task, exclusive (default) or shared mode. Compatible repeat claims by same owner are idempotent, not renewal. Lease range 1–2147483647 ms, absent means no expiry until release/disconnect. For example `lock({"resource":"README-review","lease_ms":60000})` returns `acquired` and holdings/blockers. Release own holdings with `release:true`; transfer one own holding with `transfer_to` (active peer or human, not already holding it), preserving lease deadline. Release/transfer are mutually exclusive with each other and acquisition options. Claims are group-scoped, not OS locks or cross-process transactions; disconnected/stopped sessions cannot retain live claims.

Only task creator or human may mutate admission; self-cancel is refused. Pause drains active runs and blocks new task-owned mailbox admissions; cancel is cooperative. Direct human foreground prompts are not gated by admission. No child task/OS process supervision or automatic lifecycle closure. Budget targets are advisory, exclude inherited usage and detached processes, and can be disabled with JSON null. They never enforce a hard cap.

### Records, context, human questions and verification

| Signature | Behavior / result |
|---|---|
| `link({from,relation,to,note?})` | Attributed directed assertion between string references. Returns link ID; no delivery or other state change. |
| `introspect({source,select?,where?,order_by?,descending?,offset?,limit?})` | Structured read-only record query returning `{columns,rows}`; see below. |
| `ask_human({question,options?})` | Foreground only, dialog-capable UI; nonempty question and optional nonempty unique string options. Returns `{answered:true,answer}` or `{answered:false}` if dismissed; never invents answer. |
| `verify({path,engine,timeoutSeconds?})` | Shared local engine adapter, exactly one of TLC/Apalache/Alloy/Lean; resolves path/config relative to group cwd; needs engine installed. Returns version, options, verdict, meaning/evidence. See [shared verifier contract](host-reference.md#formal-verification-shared-with-the-pi-extension) and exact engine schemas in [registry](reference-schemas.md). |
| `checkpoint({memory,commitments?,reset?})` | Durable native memory, nonempty (max 100000 chars), up to 100 commitments (10000 chars each). Default reset proposes new context prefix; false records only. Returns checkpoint ID and proposal/refusal/record status. |
| `stats({trajectory?})` | Passive live measurements since extension load (self default), not authoritative billing. |

Link forms include `task:<id>`, `trajectory:<name>`, `entry:<trajectory>/<id>`, `message:<id>`, `link:<id>`, `file:<absolute path>`, `concept:<name>`, `human`, URL/provider ID, optionally retaining `@revision` and `#fragment`. Native provenance records author session identity and source entry, not just peer display name. Links are assertions, not validation.

`introspect` sources: `trajectories` (alias `peers`), `entries`, `messages`, `links`, `tasks`, `task_completions`, `task_state`, `task_state_events`, `task_runs`, `task_execution`, `claims`, `schema`. Start with `{"source":"schema"}` to discover columns. Then, for example:

```json op=native:introspect
{"source":"tasks","where":{"status":"ready"},"select":["id","title"],"order_by":"id","limit":10,"offset":0}
```

`where` compares exact scalar values (string, number, boolean, null); no SQL or executable expressions. Invalid columns refused. Default limit 100, maximum 1000, nonnegative offset; use explicit ordering when paging. Delivered messages/entries derive from native JSONL; claims and peer status reflect live state, not durable acquisition history. Human review has a narrower source list below.

The shared verifier's verdicts describe checked scope and assumptions, not a universal guarantee of safety or correctness. Missing engine or failure is not a proof. `stats` includes observed tokens/cache/cost, inference attempts, projection estimate/window/revision/path, settled runs and mailbox-triggered wakes, no-tool wake candidates and task milestones. No-tool is a candidate, not proof of waste; native select resumes an existing run, not a new wake. No watcher counts.

## Human slash commands

These are the 15 registered commands (not agent tool calls). Passive inspection does not wake agents; cancelling a confirmation/dialog does not authorize a mutation. `grill` is a separate packaged prompt template.

| Command | Effect |
|---|---|
| `/apple-pi` | Profile status; active or reason refused. |
| `/ap-peers` | Inspect peers/record paths. |
| `/ap-send <name> <message>` | Human-attributed waking message to one peer. |
| `/ap-stop <name\|all>` | Stop background peers; Escape interrupts foreground. |
| `/ap-task-state <id>` | Inspect task-local JSON. |
| `/ap-claims` | Inspect live advisory claims. |
| `/ap-claim-release <resource>` | Confirm release of all holdings on exact resource; refuses if changed during confirmation. |
| `/ap-tasks` | List tasks. |
| `/ap-task <id>` | Inspect task metadata and description. |
| `/ap-task-new <title>` | Create draft task. |
| `/ap-task-title <id> <title>` | Retitle task. |
| `/ap-task-status <id> <draft\|ready\|blocked\|closed> [reason or close summary]` | Change lifecycle; block requires reason, close requires summary or `--success`, `--failure` or `--cancelled`, and confirmation. |
| `/ap-task-budget <id> [JSON {usd,responses}]` | Inspect or set advisory targets (null disables). |
| `/ap-task-execution <id> [pause\|resume\|cancel]` | Inspect or change task mailbox admission; confirm cancellation. |
| `/ap-review [tasks\|entries\|messages\|links\|peers\|schema\|clear]` | UI widget review; `tasks` may take ID, `clear` dismisses. Requires dialog-capable UI. |

## Storage, shutdown and recovery

Native history JSONL is authoritative. Locate the foreground session file using Pi's session controls (RPC `get_state` also reports it). Relative to its directory, `.apple-pi-peers/<foreground-session-id>/` contains peer JSONL, `tasks/`, and `records/links.jsonl` and `records/runs.jsonl`. Tasks can have an explicit directory outside this default. The editable projection lives at `.apple-pi-context/<session-id>/context.json` beside each session record (including peer session records). Use `/ap-peers` and task tools to discover actual paths; inspect the files after quit. These are local Pi files, not the browser host's workspace database.

Owned context preserves native history, applies valid edits at the next request boundary, and retains new tool results/tail. Native manual compaction and native tree/fork/clone navigation are refused while active. Use the extension `fork` for independent peer context instead. Checkpoint reset replaces only a published closed prefix, keeping the current completed tool batch and newer messages. Conflicting manual draft or invalid candidate is refused, deterministic provider refusal restores the previous accepted projection in the same loaded session. If no compatible projection exists, repair the reported issue or resume from native accepted history; never replay historical tools to repair context. Unaccepted drafts are discarded on resume. Native history is never rewritten by projection replacement.

Stop, quit, reload or session switch closes live admission and disposes peers cooperatively; undelivered mail is reported/discarded, never automatically retried. Historical peer files, task metadata, state, links and run outcomes survive; live claims, peer registry, mailbox and waiting continuations do not. No automatic peer restart. Native extension is trusted local collaboration, not a sandbox or an OS process supervisor. It has no host monitors/PTY supervision, command-exit select, task-routed messages, deferred request/reply IDs, arbitrary historical forks, services or instruments.

## Checks

From the installed checkout on the supported Node/Pi versions:

```sh runnable
node --test test/plugin*.test.ts
```

These tests use isolated profiles and synthetic/faux or loopback model responses; no paid credentials required. External formal-engine tests may skip when engines are unavailable. `test/plugin-package.test.ts` exercises one-shot discovery, install/discovery/remove (the discovery RPC uses `--no-session`, not proof of activation), and separately persistent RPC with a loopback provider, real peer session, foreground/peer canonical tool inventory, JSONL, human send and stop. Other fixtures cover:

- `test/plugin-profile.test.ts`: accepted/refused settings and modes.
- `test/plugin-peers.test.ts`: peer/fork lifecycle, quiet/wake, acknowledgements, nested selects, cursor filtering, timeout/cancellation and mixed terminal refusal.
- `test/plugin-tasks.test.ts`, `test/plugin-task-state.test.ts`, `test/plugin-task-completions.test.ts`: task mutation/participation, claims, transactional revisions, outcome/reopen history.
- `test/plugin-records.test.ts`, `test/plugin-human.test.ts`: references, projections, native review and dialog cancellation.
- `test/plugin-context.test.ts`, `test/plugin-readings.test.ts`: edit/refusal/resume, projections, checkpoint behavior and diagnostics.
- `test/plugin-verify.test.ts`: conditional engine checking and cancellation.

No paid-provider smoke or general compatibility with third-party extensions is claimed. The [capability comparison](plugin-capabilities.md), [historical specification](plugin-spec.md) and [historical implementation plan](plugin-plan.md) record design decisions and earlier evidence, not current callable contracts.
