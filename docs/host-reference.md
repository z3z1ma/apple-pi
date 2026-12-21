# Host operations and integration reference

This page describes the standalone browser host, not the [Pi extension](plugin-capabilities.md). Supported integration surfaces are the CLI, model tools, script operations and their result/reference shapes, documented [SQL projections](coordination-projections.md), and public file conventions. Browser transport and internal SQLite table layouts are implementation details, not a stable third-party API. For the installed version, read the host-generated `<state>/reference/host.md`, `<state>/reference/views.md` and `<state>/reference/decisions.md`. Local scripts execute trusted code with the host user's OS permissions; a trajectory identity is not a sandbox.

## Script calls

Inside a host-launched script, `APPLE_PI_URL` and `APPLE_PI_TOKEN` identify the host and caller. Send JSON parameters to `POST /api/tools/<name>` for an HTTP-callable model tool or `POST /api/ops/<name>` for an HTTP-only control or custom operation with an `Authorization: Bearer ...` header. Keep tokens private. For example, this read-only query uses positional binding rather than interpolating SQL:

```sh runnable
curl -sS --fail-with-body \
  -H "Authorization: Bearer $APPLE_PI_TOKEN" \
  -H 'Accept: application/json' \
  -H 'Content-Type: application/json' \
  -d '{"query":"SELECT name FROM trajectories WHERE name = ?","params":["Sol"]}' \
  "$APPLE_PI_URL/api/tools/introspect"
```

Discovery mirrors these two routes. With `Accept: application/json`:

| Discover | Result | Invoke |
|---|---|---|
| `GET /api/tools` | `{text, tools}` — HTTP-callable model tools only | `POST /api/tools/send`, `POST /api/tools/introspect`, … |
| `GET /api/ops` | `{text, operations}` — HTTP-only controls and custom operations | `POST /api/ops/stop`, `POST /api/ops/local-check`, … |

Append `?q=word` to either discovery URL to filter names and descriptions. Plain text shows short built-in parameter shapes and, for operations, a custom operation count. Built-ins include `name`, `description`, `parameters` (the host's actual tool or control schema) and `callerScope` (a coarse category, **not** permission). Local custom entries include `name`, `description`, `owner`, `task`, `state`, `revision` and a generic parameter declaration; programs validate their own inputs. No matches is an empty array, not an error. Use the exact names returned by discovery. The two routes are not interchangeable.

```sh
curl -sS --fail-with-body -H "Authorization: Bearer $APPLE_PI_TOKEN" \
  -H 'Accept: application/json' "$APPLE_PI_URL/api/tools?q=select" |
  jq '.tools[] | select(.name == "select") | .parameters'
```

Tool discovery is local. For tools that accept `host`, pass it in the JSON body, not the query string. For custom operations only, `GET /api/ops?host=<peer>&q=word` searches one host by ID or `user@machine` alias. It lists local custom operations if the address identifies this host, otherwise only the peer's published grants for this caller's host. `POST /api/ops/<host>/<name>?revision=sha256:<hex>` invokes the discovered revision with the usual JSON body. A pin is required remotely and optional locally, including on `POST /api/ops/<name>`. A qualified path never invokes a built-in or accepts `proposed_by`. An unavailable peer is not an empty result or a fallback to a local command.

Use JSON fields, not display prose: `observe` and `link` return `id` and `ref`; `task_join` returns `task` and `joined` (false if already participating); `task_status` returns `task`, `status`, `ref`, plus `reason` and `refs` when blocked, or `completion`, `openRequests`, `cancelledDecisions` and `openChildren` on closure. `openRequests` lists peer requests; `cancelledDecisions` lists the pending human questions cancelled by closing the task. `stop` and `retire` return `agents` with `name`, `host`, `id`, `address` for the full affected lineage. A disconnected request cancels work still listening for cancellation, not effects already recorded.

| Availability | Operations |
|---|---|
| Model only | `bash`, `monitor`, `terminal`, `checkpoint`, `yield`, `exit` |
| Model and HTTP | All other advertised built-in model tools, subject to caller checks |
| HTTP only | `network`, `delivery` (connected hosts), `stop`, `retire`, `deadline` |
| HTTP, human only | `publish_operation` (connected hosts), `budget`, `retry_directory` (confirm replacement at the recorded path and retry pending mail), `elicitation_answer`, `decision_invite`, `decision_contribute`, `consultation_decide` and `consultation_cancel` (legacy) |

Discovery is not permission. Model-only tools have no HTTP route and do not appear in HTTP discovery. `select`, `task_join`, `task_leave` and `elicit` require a trajectory caller; a human calling `runs` must specify a trajectory. Held agent callers are refused before invocation. `stop` and `retire` are restricted to descendants for agent callers, and `deadline` can target any task, the calling trajectory or its descendants.

For `peers`, `transcript`, HTTP-only `delivery`, and cross-host `send`, `spawn`, `runs` and `select`, see [network operations](network.md#agent-operations). For human-authored local notes, `person:<id>` addresses one person and `human` addresses people collectively. Agents contact people with `elicit`, not `send`. See [named access](team-access.md) for browser roles and authority.

### Results and refusals

- Successful calls use status 200. By default the response is plain text with a trailing newline; `Accept: application/json` returns an object with `text` and any operation-specific structured fields, including `ref` if the operation returned a recorded reference. Logical negative results such as lock contention can be 200; inspect the operation result itself.
- Errors are plain text with a trailing newline or `{error: string}` in JSON mode. Ordinary argument and operation refusals are 400; invalid identity is 401; forbidden origins or access policy are 403; unmatched routes (including unknown tools or operations and calls in the wrong namespace) are 404. `curl --fail-with-body` preserves the error body and returns nonzero for HTTP errors.
- Built-in operations use shared model argument validation/coercion; custom operations receive the original parsed JSON without host validation. Disconnecting aborts ongoing call work (including a running read-only query), not already recorded changes.
- Agent script calls are recorded in `script_calls` except their `introspect` calls. Human built-in calls are not recorded there; custom operation calls, including by a human, are recorded. Validation errors after call creation are recorded, too.
- `introspect` accepts read-only SQLite `query` and optional positional `params` (array of strings, numbers or null). JSON HTTP results include complete `{text, columns, rows}` without model-facing truncation; model/plain trajectory text may spill the full result to a file. Integers outside JSON's safe range use `{"integer":"<decimal>"}`, blobs `{"blob":"<base64>"}`, and infinities `{"real":"Infinity"}` or `{"real":"-Infinity"}`. See [coordination projections](coordination-projections.md) for supported diagnostic queries.

### Wait from a script

`POST /api/tools/select` accepts the [same event expression](process-substrate.md) as the model tool. For example, `{"any":[{"agent_idle":"local/Ada"}],"timeout_ms":5000}` on a standalone host waits for Ada to be idle or five seconds to elapse. A trajectory script receives `{text, reason}` without consuming mail, suspending a run or replacing a model wait. Timeout is a successful response, not an HTTP failure. Disconnect cancels the script wait; unlike model waits, it does not survive host restart. Pending mail is not a permanent event log. Read cursors before starting work when you need durable completion evidence.

## Structured questions and deliberation

Use [decisions](elicitation.md) for free-text or structured human answers and attributed advice. `elicit` creates a question, revises your own pending question or delivers a one-way `notice` without creating a question. An agent contributes with `send` addressed only to `decision:<id>`, including the current `revision`. Use peer mail to invite an agent or a notice to point a person to the discussion. For [authored presentations](decision-visuals.md), see the installed `reference/decisions.md`.

Human controls include `decision_contribute` (`id`, `revision`, `body`; optional `answer`, `refs`, `replyTo`) and `decision_invite` (`id`, `revision`, `to`, `body`). Neither submits an answer. Pass the revision you reviewed when answering or cancelling. `elicitation_get` reads the current revision and its history; a stale revision is not permission to act on a newer question.

## Side-Thread questions

The human can call `fork({from, entry?, message, refs?, sideThread:true})` to open a question at a committed trajectory cut. `from` is the source name or immutable trajectory ID; `entry` is an exact committed entry ID, or omit it for the latest committed entry. A Side-Thread is an ordinary fork: it has the full normal runtime, tools, transcript, commands, model selection and run lifecycle. Its initial message instructs the fork to freely explore and validate without editing the workspace, and to give the answer in its own record. Its internal name is generated by the host; the browser presents the record alongside the source instead of adding an agent rail item. The operation returns `id`, `name`, `entry` and an ordinary `trajectory:<id>` reference. Files in the source's working directory are shared as they are now, not a historical or isolated checkout. Use the normal Stop or message operations if needed, and ordinary entry references to attach an answer.

## Message attachments

The composer uploads attachments to the workspace record. `send` and `spawn` accept an optional `attachments` list of uploaded IDs (up to 8 files, 10 MiB each and 20 MiB total). These IDs refer to immutable bytes rather than an arbitrary filesystem path. Image attachments are delivered as image content for capable models; other attachments are materialized as local files. For an attachment already in the record, its original bytes remain available by authenticated `GET /api/attachments/<id>`. `GET /api/attachments/<id>/meta` returns its ID, filename, MIME type and size. Upload itself is a human-only composer action.

## Controls and task errors

`stop({names: string[]})` holds the named agents and their descendants (excluding detached branches unless explicitly named) until the stopper or human writes to them, ending ordinary runs and commands. The human's Stop all also pauses shared services; live terminals remain live.

`retire({names: string[], expected_ids?: string[]})` follows who started whom, but skips detached branches. A named agent is always a root of the operation, even within a detached branch. All agents in reach must be at rest and any supplied identity set must exactly match their immutable IDs. Retirement removes agent directories and frees names while retaining records.

Pass `detach: true` to `spawn` or `fork` to start a permanently detached, top-level branch. For example, `spawn({name: "Scout", message: "Watch the build.", detach: true})` keeps Scout and its team out of the starter’s Stop, Put descendants on leave and Retire actions. The default is `false`. A detached fork still inherits history through the requested entry. Remote spawns are already top-level. Detachment does not prevent explicitly targeting the new agent or using Stop all.

To detach an existing branch, the human records a `link` from `human` to `trajectory:<id>` with relation `detached`. This is permanent. The host also recognizes the legacy `lifted` relation and honors historical `nested` decisions but rejects new `nested` ones. Detaching does not change who started or forked the agent, budgets or permissions. A surviving agent keeps its historical starter ID even if the starter retires; the live state no longer lists that starter by name.

`budget({name|task, budget})` requires exactly one of a trajectory name or integer task ID. `budget` is an object: `usd` and `responses` are advisory subtree targets; `max_concurrent_runs` and `max_active_commands` are task-only hard admission caps. Empty `{}` removes constraints without resetting measured usage. Only humans can change budgets after creation; creation-time budgets are separate from task membership. See [task accounting](task-accounting.md).

`deadline({name|task, deadline})` likewise requires exactly one target, and an ISO 8601 time with timezone or `null` to clear. Deadlines are advisory, do not wake agents, and do not stop or constrain work. Creation-time deadlines also require a timezone.

`attentiveness({agent?, idle_wake_ms})` sets a persistent idle-wake interval for a trajectory. Agents may target only themselves (the default when `agent` is omitted); humans supply a trajectory name. `idle_wake_ms` must be an integer from 60000 through 86400000 inclusive, or `null` to disable. The default is disabled. Idle wakes are factual prompts to reconsider work, not new assignments. Explicit `select` suspension and human holds/admission controls are respected. This operation is available to models and authorized HTTP callers, not view proposals. See [task quiescence](task-execution.md#task-quiescence) for task-level reminders.

See [task execution](task-execution.md) for task mutation contracts, failures, cancellation and ownership; [process substrate](process-substrate.md) for run, wait, state, lock and message routing semantics; [task workspaces](task-workspaces.md) for paths and cwd.

## Agent identity and owed words

Agent names match case-insensitively with an optional leading `@`; names are unique among nonretired agents, and records retain immutable IDs rather than following reused names. When no name is supplied, the host first chooses an unused listed name from `src/names.txt`, then the listed name whose last holder was retired longest ago; when these cannot supply a name, it constructs names from syllables with a consonant, vowel and optional final n, l or r, beginning with two syllables and increasing length. Consecutive syllables share neither consonant nor vowel. A case-insensitive name collision is refused.

An agent woken by another agent's `spawn`, `fork` or explicitly waking `send` that does not answer a request owes it a word until it sends a message reaching it (including broadcast). A message paying a debt creates none back unless it is a request. If the debtor finishes its own run, is not stopped and awaits nothing the host knows will wake it (including pending waking mail or interruption, monitor, running service, unanswered request or another agent's owed word), the host wakes the creditor once with a fact quoting the debtor's final reply and entry reference. Provider failures or interrupted runs do not count as normal completion. A fact opens no debt; a stopped creditor sees the fact on its next run. The `debts` projection exposes open debts; retirement drops debts involving the retired agent. Prefer explicit handoffs and request answers over relying on this fallback.

## Shell tools (model only)

| Tool | Parameters and result |
|---|---|
| `bash` | Required `command` string; optional `timeout` seconds (no default), `load` >= 0 (default 1), `expect: success\|failure`. Runs `bash -c` in trajectory cwd, stdin closed, waits for exit. `expect` records a prediction and marks mismatch as a fork point. |
| `monitor` | Required `command` string; optional `timeout`, `load` as above, `wake: exit\|event\|lines` (default `exit`). Returns after launch with process ID and log paths. |
| `terminal` | Optional `id` and `input` strings. Without ID opens a PTY; input is typed literally (`\n` Enter, `\u0003` Ctrl-C). Returns screen, process ID and log path; human takeover suppresses model-facing terminal events while held. |

Bash stdout and stderr are each shown as the tail (last 2000 lines or 50 KB); full streams remain in the command's files. Structured bash/monitor details include `command` (record ID), `state`, `exitCode` (or null), `stdout`, `stderr`. Load is the host-wide Bash admission budget (500 units initially), shared with terminals and `verify`, held while running and independent of model spend. A launch above the total budget is refused; other queued commands wait for room without inference. Monitor process groups can be ended with `kill <pid>`. All monitor modes wake on completion; `event` also wakes on complete newline-terminated stdout JSON objects with nonempty string `event` (at most 50 KB each), whereas `lines` also wakes on stdout lines. Stderr and other non-event output are logged but do not wake in event mode. Human command cancellation and host shutdown can interrupt work; a terminal is separately controlled. The terminal log is `<state>/trajectories/<id>/terminals/<terminal id>` under the opening agent (or first calling agent for a human-opened terminal). Only one controller types at a time. Human takeover is private: input and output are excluded from the agent-facing log and record, and agent calls are refused until relinquished; the screen is cleared on release. `kill <pid>` ends the terminal.

## Formal verification (shared with the Pi extension)

`verify` accepts a file path, one explicit engine object and optional positive `timeoutSeconds` (no default). Paths are resolved relative to the caller's cwd; an explicit TLC/Apalache config path is also relative to caller cwd. The engine runs in the checked file's directory. Engine fields are strict; unknown keys are refused.

| Engine key | Options |
|---|---|
| `tlc` | `config` string (defaults to sibling `.cfg`), `simulate: {traces, depth}` positive integers (omit for exhaustive checking), `checkDeadlock` boolean (otherwise as configured), `workers` positive integer. |
| `apalache` | Exactly one of `length` (integer >= 0, bounded mode) or `invariant` (string, inductive mode); optional nonempty string arrays `inv`, `temporal`; boolean `checkDeadlock`; strings `config`, `cinit`, `init`, `next`. |
| `alloy` | Optional `command` string (name, wildcard or index; omit for all commands). |
| `lean` | Required nonempty `theorems` string array. |

Example: `{"path":"Model.tla","engine":{"tlc":{"config":"Model.cfg"}},"timeoutSeconds":60}` checks a local model using TLC. Install optional engines with `scripts/install-engines.sh` in a checkout, or supply your own: Java with `TLA2TOOLS_JAR`/`ALLOY_JAR`, or `apalache-mc`/`lean` on PATH. The host prefers explicitly configured jar locations; missing files/tools and incompatible parameters are errors. Engines run local code; do not check untrusted input as a security isolation mechanism.

The returned JSON report includes `engine`, `path`, `timeoutSeconds`, engine version (when identifiable), options and evidence, `verdict`, and `meaning`. A completed operation is not necessarily a proof:

- TLC `no_violation` applies only to the configured finite model; in simulation it applies only to sampled behaviors. `violation` includes any extracted errors and trace.
- Apalache bounded mode checks deadlock unless `checkDeadlock:false`; induction disables deadlock checking and does not check `temporal`. Bounded `no_violation_up_to_length` covers at most the requested length; `violation` or `deadlock` indicates a violating bounded execution. Inductive `inductive` establishes the stated invariant and implied invariants for fixed constants; `refuted` reports the failed obligation. Do not equate bounded checking and induction.
- Alloy `completed` contains separate command outcomes (`counterexample`, `no_counterexample_within_scope`, `satisfiable`, `unsatisfiable_within_scope`) with their scopes and available instance evidence. No claim is made about larger scopes.
- Lean `proved` applies to the listed theorems and standard axioms; `proved_assuming_axioms` lists extra assumptions. `incomplete` means a listed theorem depends on `sorry`; `failed` means the file or theorem audit failed.
- `timeout` and `error` do not establish a successful check. Inspect the evidence and options; the timeout covers engine subprocesses in the operation, not each subprocess separately.

## Extension files

The generated host reference describes executable `operations/` and `services/` directories in each agent, open task and the workspace's `<state>/shared`. Task files run as the creator; closed tasks do not contribute operations/services, and retired creators' tasks retain views only. Shared files belong to the workspace. A custom operation is a non-hidden executable file directly in `operations/`. Its name is the file basename without its final suffix, restricted to lowercase letters, digits and hyphens; collisions with host operations or another custom operation are refused. Its first comment after the shebang is its description. It must validate stdin JSON itself; `APPLE_PI_CALLER` names the caller (`human` for human calls). It executes in the directory containing `operations/`, as its owner, unless held. Stdout is the result, nonzero exit (or launch/cancellation failure) returns the failure with stderr tail, and an exact final stdout line `Recorded <reference>.` with a nonspace reference returns `ref`. See the `extensions` SQL view for registered files.

Services are direct-child, non-hidden executable files. They start only once the host serves HTTP and the owner can act. Removal, revision or holding/retiring the owner cancels a running service; resuming a held owner can restart a cancelled revision, but not one that finished. Normal exit or failure is not retried until the revision changes or the host restarts. After a crash, human cancellation, or a startup-discovered workspace revision that has never run, services wait for the human to start them or leave them until a revision change or host restart. Shared services wake no trajectory and Stop all pauses them. A newly discovered workspace service can start immediately during a running host; the startup guard is not an approval gate. Unreadable files are not necessarily confirmed removals. See [agent-made views](view-workflows.md) for links to the generated view reference and examples; view proposal approval does not sandbox owner-authorized commands.

---

[Field guide](README.md) · [Operation schemas](reference-schemas.md)
