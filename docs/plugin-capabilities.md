# Native Apple Pi capability map

The browser harness remains the primary Apple Pi product. The native package is an independent, idiomatic Pi expression of the same workspace philosophy. Comparable user-facing capabilities do not imply importing the host or reproducing its storage, HTTP API, rendering engine or inference loop. Pi owns inference, credentials, ordinary tools, session history and terminal UI. Files and small extension modules provide additional local workspace facilities.

The previous four-tool implementation is a foundation, not the full target. The original native spec and its verification record describe that foundation; this document tracks the capability expansion.

| Harness capability | Native approach |
|---|---|
| Editable stack, checkpoint and diagnostics | Native context hooks, custom history records and per-session files |
| Peer spawn/fork/send/discovery, select and handoff | Independent native SDK sessions, live mailbox and tool termination |
| Task directories, lifecycle, state and claims | Files with explicit operations, versioned state CAS and same-process exclusive claims |
| Links and passive record discovery | Attributed local records and structured read-only queries; no SQL |
| Human interaction | Pi commands, native input/selection and transcript |
| Ordinary file and shell work | Pi built-ins |
| Formal verification | Local formal engine adapter, independent of the web host |
| Host-only infrastructure | No companion HTTP server, SQLite, browser view engine or second extension framework |

Keep each feature in its own extension module with a narrow integration seam. Preserve native historical records and clearly distinguish live session state, durable workspace files and human-authored input. Do not silently claim exact host compatibility where the native data model differs. This work does not require expanding background automation or process supervision.

## Delivered workspace expansion

The native package now registers 23 additional tools: the peer tools (`spawn`, legacy alias `start`, `fork`, `send`, `peers`, `select`, `finish`, `yield`), task tools (`create_task`, `set_task_title`, `work_on`, `leave_task`, `set_task_status`, `tasks`, `read_task`, `task_state`, `claim`), `context_checkpoint`, `diagnostics`, `link`, `introspect`, `verify`, and `ask_human`. Ordinary filesystem and shell tools remain native Pi tools. The modules are installed identically for foreground and peer sessions; human dialogs are foreground-only.

### Live coordination

- `spawn` and `start` create a fresh native session; `fork` inherits the last complete tool batch, not the in-flight call. `send` is **quiet by default**: idle recipients record the attributed message without inference, and busy recipients accept queued mail, delivered at settlement or by `select`. Set `wake:true` or `quiet:false` for an ordinary wake. The human `/ap-send` still wakes peers. References are supported as message metadata and text.
- `select({any:[...],timeout_ms?})` or `select({all:[...],timeout_ms?})` waits in the current native tool execution, with no polling/model calls. Timeout alone is supported. Supported level predicates are `message:{from?}` (queued direct peer mail, including quiet mail), `agent_idle:name`, `task_status:{task,status}`, `task_state:{task,key,value?,absent?}`, `claim_release:resource`. Already-true levels satisfy immediately; `all` requires them together. Selected messages are recorded in the tool result, not delivered twice. Unselected queued mail remains queued. A quiet message already recorded before the current run is in its context, not a new pending event.
- `finish({message?,to?,refs?,status?})` records an optional quiet handoff to peers; `yield({message?})` simply settles the run. Native Pi honors terminal tool results when **all** calls in a batch terminate, so call either alone to avoid another narration inference. This neither retires a peer nor changes task status. Future waking messages may start another run.
- Native select is ephemeral: it keeps the SDK run open, supports cancellation via Escape/stop/shutdown, and does not persist a waiting continuation across process exit or session switch. It does not supervise shells, watch stdout, manage PTYs, wait on command exit, route task messages, or implement deferred request/answer IDs. Human input does not automatically interrupt a native wait with different criteria; use Pi cancellation. Native mail acceptance remains live-session scoped; a fresh native session which has never conversed may not yet have a JSONL file, and undelivered mail is not restart durable.

### Task state, claims and context

- Task metadata retains session-identified participation and focus, status history and Markdown descriptions in ordinary files. `task_state({task,key?,value?,remove?,expected?})` lists/reads or writes JSON. Conditional writes compare the revision (`expected:null` means absent), with monotonic revisions even across removal/recreation. JSON null is a stored value distinct from absence.
- `claim({resource,task?,release?})` atomically tests and acquires an exact resource string for a native session, optionally associated with a task; the current holder is returned on contention. Claims are advisory, group-scoped and serialized in the single native process, not OS locks or cross-process transactions. Stopped/disconnected sessions cannot hold live claims. The human can inspect `/ap-claims`, confirm release with `/ap-claim-release <resource>`, or inspect `/ap-task-state <id>`.
- `context_checkpoint({memory,commitments?,reset?})` records agent-authored memory in durable native custom history. By default it proposes replacing the published closed prefix at the next request boundary, retaining the completed current tool batch and newer tail. `reset:false` records without replacing. A conflicting manual draft or invalid candidate is refused; deterministic provider refusal restores the previous accepted projection within the same loaded session. Native history is never rewritten or historical calls replayed.
- `diagnostics({trajectory?})` passively reports live current/peer session measurements since extension load: observed input/output/cache/cost, inference attempts, current projection estimate/window/revision/path, settled runs, peer-mailbox-triggered runs, no-tool wake candidates and task milestones. A no-tool run is a candidate, not proof of waste. Native select resumes an existing run, so it does not count as a new peer wake. No watcher counts are claimed.

The link log is attributed JSONL with stable native session provenance. `introspect` projects native records (including `task_state`, `claims`, and selected messages) without SQL or executable expressions. `/ap-review` and task commands expose records through Pi's own UI. Formal verification uses the existing local engine adapter. No host, SQLite, HTTP server, new dependencies or separate inference loop has been introduced. The native edition remains separately installable from the repository root.

Validation: native SDK tests cover quiet versus waking mail, terminal batch termination, selector timeouts/cancellation and combined event conditions, state/claim contention, context conflict/refusal recovery and diagnostic wake attribution. The bundled CLI loopback-provider test verifies all 23 extension tools are available in both foreground and peer model requests; install/discovery/removal are also exercised.
