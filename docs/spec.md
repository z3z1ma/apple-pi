# Apple Pi V2: a portable agent harness

**Status: historical design and acceptance record, not the current contract.** This is the original clean-room V2 direction, retained for provenance. The system has since been built and extended; the departures section records earlier reconciliation, not a complete list of changes. For current usage and interfaces start with [README](../README.md), [process substrate](process-substrate.md), [operation schemas](reference-schemas.md) and [host reference](host-reference.md). Implementation and tests settle discrepancies. Wati's reported reconciliation and handoff direction concerned the historical text and did not itself authorize cutover, code changes, tickets, a commit or a Git layout. Historical sources are optional context, not prerequisites.

The design baseline is an empty system prompt and no tools: add capabilities deliberately. This is not an empty runtime startup phase. In use, the system prompt is minimal in spirit, with environment facts and operations, and the agent has the core tools described below. An *inference* is a model request and response. A stronger model can do the same work alone or reorganize it during a run without a harness change or release. The same substrate supports exploring an idea and implementing an approved change; writing a design artifact does not start implementation.

**One example throughout:** A human names a directory and a readiness marker in chat. Mira, a named agent, writes a Bash watcher that emits a stdout line when the marker appears and opts it into line-steering. She starts or forks peers as useful; they put artifacts in a task directory. The group makes a checkpoint and deliberately shuts down. On a different host, the same named Mira resumes with the recorded work and pending messages, without the old Mac. This is the desired contract, not a demonstrated migration.

```text
Source host: Mira + watcher  |  task/repro.txt  |  accepted, pending message
                             |                  |
                    capture coherent checkpoint
                             |
                    stop source: watcher stops
                             |
Destination: same Mira  |  repro.txt available  |  message pending
                         watcher is not restored
```

The task directory can be outside the repository. Its ordinary files travel with the checkpoint; symlinks remain links, and unresolved external dependencies are reported rather than traversed.

## Where the build departs from this document

Historical reconciliation notes (not a rolling list). For current script availability, view authority and restoration behavior see the [host reference](host-reference.md), [view guide](view-workflows.md) and [CLI reference](cli-reference.md).

- Statements below that call this system unbuilt, a migration undemonstrated, or its checks unrun are out of date. `test/` runs the host seam journeys, the browser journeys, the PTY and private-hold journey and the reactive inbox.
- Views add no tool. A JSON or HTML file in a task directory's `instruments/` folder is the view; the system prompt names the generated reference `<state>/reference/views.md`.
- A view can also be an HTML page in a sandboxed frame, not only a json-render JSON view. It reads the workspace through the host and can offer a draft; it cannot send or record.
- A monitored command's end is a host fact that wakes its owner, not only output in a file. A real operator run found agents that never learned a command ended (79a71f7).
- `bash` is three tools, not one with options: `bash` waits for its command; `monitor` returns the process ID and wakes its agent on completion by default; opt into `wake: "event"` for complete bounded stdout JSON event objects (nonempty string `event` field), or `wake: "lines"` for each stdout line; `terminal` takes only `id` and `input`. Notifications are batched over a fixed 3-second window or until command completion. The full raw stdout and stderr logs remain separate from these notifications. Existing agent-owned services retain batched line-steering.
- `spawn` takes an optional name; without one the host picks a free short name (Mira, Kit, Sol, ...). A first agent exists from the host's first start (7e58475).
- Stop on an agent and Stop all act at once, with no confirmation. They end the agent's inference, commands and marked processes, but not processes inside terminals. A terminal ends at hangup, at `kill <pid>` or when the host stops. Stop host and a terminal hangup ask to confirm.
- After a crash, a deliberate stop or a restore, pending deliveries do not start agents. Interruption and host-change facts wait for the agent's next waking message, so nothing runs again by itself.
- Historical sign-in note (4cca505): single-use launch code in the URL fragment, bearer held in memory, no cookie, no code expiry, and restart invalidates all identities. **Current clarification:** the browser also retains its bearer in tab/origin-scoped session storage across reloads; the host authority remains process-local. See the [current identity contract](architecture-governance/map.md#current-browser-identity-contract).
- A human choice in a view is a quiet task message from the human. It reaches participants at their next inference and wakes no agent.
- The private step is the human's hold: a terminal is private whenever the human controls it, with no agent parameter, request or Share; the agent asks with `send` and sees only what follows the hand-back on a cleared screen. There is no foreground guard, wait or load on `terminal`; `kill <pid>` ends a terminal, and its public output is appended to a file in its agent's directory.
- The interface says "agent". The code and all model-facing text say "trajectory" (7023451).
- The system prompt follows Freehand's: besides facts and operations, it says nothing else is decided for the agent, that its aim is to do what is asked efficiently and accurately, and that good context management keeps it focused ([research/freehand.md](research/freehand.md)).
- There are no working groups. One host's database is one workspace: `introspect` reads the whole database, and any agent can address any other.
- Scripts an agent runs can call eligible model tools (`POST $APPLE_PI_URL/api/tools/<name>`) and controls or custom operations (`POST $APPLE_PI_URL/api/ops/<name>`) as that agent with its token. The human's actions use the same operation definitions (d12a4ca). The injected `pictl` command and its `watch` operation were removed: scripts call the HTTP API with `curl` and poll `introspect`.
- Model and effort are chosen per agent, in `spawn`, `fork` or `model.json`, and apply from the next inference. There is no per-call model option.
- Restore puts every task directory at `<state>/tasks/<id>` and gives every agent the restore's working directory. The host-change fact names the old and new paths.
- There is no separate protection against underestimated or zero-cost Bash load. A launch may declare load 0. Stop and process markers are the only containment.
- Historical schema note (a19e39e): no migrations; a host refused a database written by a different build. The current host supports a bounded set of known additive upgrades and refuses unknown schema IDs. See [ADR-005](architecture-governance/decisions.md#adr-005--bounded-schema-evolution-executive-choice).

## Complete agent-facing toolset

The following was the design-time inventory of named agent-facing operations. It is preserved as historical evidence; use the [current schemas](reference-schemas.md) instead:

**Execution**

- `bash`: run shell work. Plain Bash is normal; foreground/background, opt-in line-steering, load estimate and success/failure expectation are options. An explicit pseudo-terminal (PTY) mode or target supports interactive work when needed; it is not a separate tool or the default.

**Agents and communication**

- `spawn`: start a fresh named trajectory.
- `fork`: create a named trajectory from an exact point.
- `send`: record a message to named recipients or a task, with explicit delivery choices; optionally create or explicitly dispose of a one-responder needs-response request.

**Workspace observation**

- `introspect(query)`: run read-only SQL against harness records visible in the working group, including self, peers and tasks; inspect the accessible schema and return column names and rows, or an explicit error.

**Relations**

- `link(from, relation, to, note?)`: record an attributed, addressable directed assertion between stable references.

**Tasks**

- `task_create(title, body?, path?, parent?)`: create a task with a one-line title and provision its one directory, whose `task.md` is its full description (`body` writes it; an existing one at `path` is kept); creation neither assigns nor executes work.
- `task_rename(task, title)`: change the one-line title; participants get a quiet notice. The description changes by editing `task.md`.
- `task_join(task, pickup?, when?, params?)`: join and focus without exclusivity; opt into atomic ready-and-unoccupied pickup, or a condition of the agent's own, a read-only query that must return a row, checked in the same atomic step as the join. The result states the task's facts.
- `task_leave(task)`: end the caller's participation and clear its focus if applicable; never close the goal, even when the last participant leaves.
- `task_status(task, status, outcome?, completion?, result?, reason?, refs?)`: change task status, record a blocker with reason and optional references, explicitly close with an outcome or reference, or reopen.

**Formal instruments**

- `verify(engine, path, ...engine-specific options)`: explicitly select `tlc`, `apalache`, `alloy` or `lean` and check a supplied file with validated options for that engine. The result retains the engine's version, scope and bounds, verdict meaning and evidence, including incomplete and timeout outcomes. A bounded or incomplete run is not an unbounded proof; no engine is chosen automatically and no check proves the implementation merely by passing its model.

Each `verify` engine retains its own contract: TLC checks reachable states within its configured mode and bounds; Apalache reports its bounded or inductive result; Alloy checks within its scope and distinguishes an unsatisfiable run from a passing property; Lean reports proof and axiom audit limits. Return the actual engine version and relevant options, bounds, evidence and timeout or incomplete status. An engine-specific pass covers only its stated model, scope or theorem, not the implementation. Do not auto-select an engine or force its use.

Lookups use `introspect` and ripgrep rather than semantic list or history wrappers. The editable stack path and host meters are environmental data; model choice per inference is a runtime option. Explicitly invoked skills are workflows, not additional named tools.

## Problem Statement

The operator wants capable models to decide how to work, rather than inherit a factory's roles, mandatory workflow and orchestration. The current harness couples model-facing machinery and direction to many features. It also makes it hard to reason about what the agent saw, transfer work to another machine, and keep design activity separate from implementation. A new model should be able to use its own judgment without a release that encodes a new method.

## Solution

Build a clean-room agent-facing harness around named trajectories, inspectable history, editable working context, tasks, communication and Bash. Keep the first portable implementation on one live host, with shared SQLite state and ordinary files behind a semantic storage port. An explicitly controlled checkpoint lets a stopped run continue on another host. Agents can construct workflows from these pieces; humans can inspect the same durable state and initiate explicit actions.

The later human-interface direction is web-first: a headless-capable V2 host using the Pi SDK owns execution and durable state, with one web UI and a terminal launcher rather than a custom TUI. json-render is the chosen presentation layer for optional agent-authored, task-local interactive instruments. Human-owned host controls, evidence recovery and authority remain available independently, without prescribing a fixed panel layout. V1 is evidence of user needs and failures, not a specification or source of required abstractions. Human UX qualities and useful explicitly invoked skills may survive deliberately without inheriting V1 internals. This does not decide a factory workflow, a particular source layout, distributed live execution or a particular storage schema.

## User Stories

### Work without a prescribed method

1. As an operator, I want an agent-facing surface built from a zero baseline, so that every added capability has a purpose.
2. As an agent, I want a short prompt of environment facts and operations, so that I can choose my own method.
3. As an operator, I want no hidden methodology in schemas or hooks, so that instructions are not silently restored elsewhere.
4. As an agent, I want to perform a goal alone or reorganize work mid-run, so that the model can use its judgment without a harness release.
5. As an operator, I want an explicitly invoked skill to provide a useful workflow, so that guidance is available when I ask for it.
6. As an agent, I want ideas, interviews, alternatives and specs to accumulate without starting implementation, so that exploration remains distinct from action.
7. As an operator, I want implementation to start separately, so that a draft does not become authorization to build.

### Start, resume and inspect agents

8. As an agent, I want to start a fresh named trajectory, so that a peer can reason independently.
9. As an agent, I want to fork from an exact point, so that a new named head can reconsider that context.
10. As an agent, I want a fork to share ancestry and the context as it stood at the fork, so that its origin is inspectable.
11. As an agent, I want a fork to have an independent head, so that parallel reasoning does not advance one head twice.
12. As an operator, I want a peer's address to survive its process, so that I can resume the same trajectory.
13. As an agent, I want one ordered head per named trajectory, so that its messages have a coherent order.
14. As an agent, I want delivery to a busy head at a safe boundary, so that messages do not interleave with its current step.
15. As an agent, I want to choose model and effort per inference, so that identity does not depend on a model or process.
16. As an agent, I want peer discovery scoped to a working group rather than a repository or worktree, so that collaboration can cross those boundaries.
17. As an agent, I want a fresh start without automatically preloaded peer histories, so that I can reason independently.
18. As an agent, I want group-visible views of active and inactive trajectories, so that I can find relevant work.
19. As an agent, I want IDs from those views to work with send and fork, so that discovery leads to an explicit action.
20. As an agent, I want to ask a living peer with send or reconsider its prior context with a fork, so that I can choose the interaction I need.

### Preserve what happened and manage context

21. As an agent, I want edits to my working stack to leave the original messages, calls, arguments, results and failures unchanged, so that I can recover the evidence behind a conclusion.
22. As an agent, I want truncation and simple source labels recorded, so that I can interpret what was actually visible.
23. As an agent, I want text search and native read-only workspace SQL over the same history and accessible peer and task records, so that I can inspect facts and ask unanticipated joins.
24. As an agent, I want to inspect the accessible SQL schema with native metadata queries, so that I need no special tool for each observation.
25. As an agent, I want the actual `context.json` path as a stable session fact and to edit my working stack with Bash while leaving history intact, so that I can manage the next request without rewriting the past.
26. As an agent, I want to recover the stack dispatched for each inference and the model, effort and surrounding request facts, so that I can reconstruct what actually ran.
27. As an agent, I want a draft context edit to be distinct from an accepted one, so that a malformed or oversized edit can be rejected.
28. As an agent, I want new tail events preserved while I edit context, so that concurrent tool results and mail are not lost.
29. As an agent, I want a known-good rollback and repair path for invalid, provider-rejected or oversized edits, so that a failed edit does not strand the run or lose new events.
30. As an agent, I want non-text material including images in the model-visible stack, so that context management preserves the work I actually saw.
31. As an agent, I want current and limit context tokens, cumulative usage, cost and time, and host reservation readings visible at inference boundaries, so that I can manage the run.
32. As an operator, I want peer costs visible, so that I can understand the work's total spend.

### Compose operations and react to events

33. As an agent, I want small native operations and Bash, so that I can combine direct capabilities with ordinary shell work.
34. As an agent, I want to write and reuse ordinary Bash scripts, so that I can build workflows suited to the work.
35. As an agent, I want to invoke `pi` or myself from a script when useful, so that I can choose how to coordinate work.
36. As an agent, I want Bash to mutate files and use Git worktrees, so that the harness needs no native edit or write tool.
37. As an agent, I want to opt a Bash process into asynchronous stdout line-steering, so that I can act at my next inference boundary before a watcher exits while ordinary foreground Bash waits for its result.
38. As an agent, I want stderr and exit state distinct from wake lines, so that a diagnostic is not mistaken for a stdout event.
39. As an agent, I want to explicitly select TLC, Apalache, Alloy or Lean through `verify`, so that I can check a suitable formal claim when it is useful.
40. As an operator, I want formal verdicts distinguished from proof of the program, so that a model-checking result is not overstated.
41. As a Bash caller, I want to estimate host pressure from 0 to 10 including fractions, so that competing work can share admission capacity.
42. As an operator, I want one live-adjustable host-wide budget for all Bash launches, regardless of the trajectory that starts them, so that separate callers do not each assume the whole host.
43. As an agent, I want queued work to wait without model polling or inference, so that waiting does not consume attention or model spend.
44. As an operator, I want reserved and total capacity plus queue count visible, so that I can understand load and adjust the budget.
45. As an operator, I want admitted work to drain when capacity falls, so that adjustment does not kill already admitted work.
46. As an agent, I want reservations released on completion or cancellation, so that later work can be admitted.
47. As an operator, I want separate protection from underestimated or zero-cost work, so that an estimate alone is not presented as host safety.
48. As an agent, I want an optional success or failure expectation checked against the actual exit, so that unexpected success is visible as well as unexpected failure.
49. As an agent, I want a mismatch to capture a fork point after the result while the parent continues, so that a later inquiry has the relevant evidence without blocking me.

### Keep goals and messages distinct

50. As an operator, I want a persistent goal to have one chosen or supplied directory, so that its artifacts have a clear home inside or outside a repository.
51. As an agent, I want to create an unassigned goal without starting execution, so that creating it does not imply a commitment.
52. As an agent, I want optional parent-child goal relationships, so that I can describe part-of work without implying supervision, dependency or filesystem nesting.
53. As an agent, I want to participate in several goals and focus on one, so that a focus switch does not withdraw my other commitments.
54. As an agent, I want focus changes tied to trajectory boundaries, so that I can search real time intervals rather than infer topics from a working directory.
55. As an agent, I want to end my participation without closing the goal, so that others can continue it.
56. As an operator, I want a goal explicitly closed with a short outcome or reference and explicitly reopened when needed, so that unassigned work is not mistaken for finished work or earlier closure rewritten.
57. As an agent, I want an explicitly invoked skill to populate a task directory, so that the task can hold the artifacts its work needs.
58. As an agent, I want to send a recorded message directly or associate it with a task, so that communication has an address without requiring a room object.
59. As an agent, I want a quiet task record, a broadcast to then-participants or a push to selected recipients, so that record location and attention are separate.
60. As an agent, I want a reused send ID to accept one recorded message, so that retrying acceptance does not duplicate the record.
61. As an operator, I want delivery, reading, agreement and completion to remain distinct, so that a message is not mistaken for an action or outcome.

### Stop and continue on another host

62. As an operator, I want deliberate shutdown to stop owned inference, queued work and watchers, so that closing the owning harness ends its work and spend.
63. As an operator, I want an independent service lifetime to be explicit, so that a remote command is not confused with an independently hosted run.
64. As an operator, I want interruption reported after reboot without automatic rerun, so that an uncertain shell effect is not repeated blindly.
65. As an operator, I want to capture a coherent checkpoint, stop the source and then continue on a fresh host, so that I do not depend on the old machine.
66. As an agent, I want restored heads, ancestry, historical stacks, tasks, artifacts and participation, so that I can resume the same work.
67. As an agent, I want accepted and pending messages restored, so that an in-flight send is not lost at the checkpoint.
68. As an agent, I want prior work's outcome or uncertainty preserved, so that I can decide what to do rather than assume an external effect succeeded.
69. As an agent, I want a host-change fact before my first destination inference, so that I can check the new host, working directory, revision and artifacts.
70. As an operator, I want the human front end to observe the same durable state and use explicit writes, so that a dashboard does not define different semantics.

### Explore decisions together

71. As an agent, I want to author an optional task-local interactive artifact with previews, tradeoffs and evidence, so that people can compare proposals without a prescribed workflow.
72. As an operator, I want the shell, selected trajectory, actual tool output, composer, Stop and approval boundary to work without generated UI, so that a bad artifact cannot prevent me from inspecting or controlling work.
73. As a participant, I want my selection, endorsement, objection or unanswered status attributed to the exact proposal revision, so that dissent and uncertainty remain visible without inventing consensus.
74. As a participant, I want to discuss a specific option and evidence, ask a peer, request independent review or fork a trajectory when useful, so that further reasoning can return to the original decision with its sources.
75. As an operator, I want a choice to remain design input until I separately authorize action, so that selecting an alternative does not build, push or deploy it.
76. As a participant, I want to select exact material across versions and sources and address it with a few words, so that discussion and independent reasoning retain their evidence.
77. As an operator or agent, I want to share explicit control of a host-owned live terminal when work is interactive, so that I can follow or continue the same process without making PTY use the default for Bash.
78. As an operator, I want an exclusive private human-to-terminal handoff, so that a sensitive step is not exposed to the model, other viewers or durable harness records.
79. As an agent, I want an optional atomic ready-and-unoccupied pickup, so that concurrent claimants cannot both acquire an empty task.
80. As a participant, I want explicit one-responder attention and disposition, so that a reply or reading is not mistaken for an answered request or agreement.
81. As an agent, I want to record and query attributed links between stable references, so that I can trace reasoning without treating an assertion as verified fact.
82. As an operator, I want the whole task directory's ordinary files and recorded references portable, so that continuation does not depend on the old host or silently fetch external links.
83. As an agent, I want an independent fork to return a quiet suggestion and settle while I continue, so that optional reflection does not force another turn.
84. As an agent, I want a durable reactive inbox with a replay-safe acquisition cursor, so that a missed wake or repeated source event does not lose or duplicate an accepted item.

## Implementation Decisions

These are the intended contract for a clean-room implementation, not evidence that it exists. Source layout and detailed schemas remain open.

### A small agent surface replaces the inherited one

- Apply first principles: isolate V1 as evidence of user needs and failures, not as the specification, fixtures or source of required abstractions. No V1 model-facing components, prompts, tool schemas, hooks or test inventories belong in V2's active path. Use a fresh active surface without fallback into V1 or native edit/write; Bash owns file mutation. Useful manually invoked skills can survive by deliberate choice; human UX qualities can survive without inheriting V1 internals.
- The [complete agent-facing toolset](#complete-agent-facing-toolset) is the authoritative inventory. There is no codemode or saved-program registration subsystem. Agents may write and reuse ordinary Bash scripts and invoke `pi` or themselves when useful; no bespoke agent CLI or method of composition is mandated. There are no default factory recipes or mandated use of formal instruments.
- The actual system prompt is minimal in spirit, with environment facts and operations; it carries no methodology, roles or required workflow. There is no numerical word cap. Schemas and hooks must not become a hidden instruction console. How minimal runtime facts reach the agent remains a design detail; there is no agreed generic discovery tool.
- `.context`, `.ledger` and `.wiki` are possible optional skills, not a default V2 ritual. Current repository ownership remains in place until a cutover decision.

### A web view connects to an owning host

This later human-interface direction was reported after sign-off. One headless-capable V2 host, using the Pi SDK, owns the executing trajectories and durable state. A local foreground terminal launcher starts the host and opens its one web UI in a browser; there is no custom TUI. The web UI can inspect and steer any named live trajectory without replacing its executing session. It clearly identifies the owning host. Closing a browser tab closes only that view; a deliberate host quit or Stop ends owned work.

Design and artifact work remains distinct from separately initiated execution on the same substrate. Electron is not required. Tauri is not a first-milestone dependency; a later wrapper may host the same frontend and host, not replace the Pi runtime. Browser implementation details and branch layout are open. Factory-game and multiplayer experiences and detailed screens remain future directions, not current specifications.

### Task-local decision surfaces

Use json-render's catalog, registry and rendering as the presentation layer for optional agent-authored, task-local interactive instruments. Examples include design comparisons with real previews, evidence-linked reports or trace views, and extensible layouts; a factory visualization is a future direction, not a commitment. Emphasize composable types such as text, selection, comparison, plot, input and exact reference, not a required role, decision or lifecycle vocabulary. A view can fill the workspace, be edited or discarded, or never be generated; headless use remains meaningful. Human-owned host/status, selected trajectory, actual tool output, composer, Stop and real approval boundary work without a generated view. These are capability and ownership guarantees, not a permanent panel layout. The host binds observed facts and readable evidence, distinct from agent-authored claims.

Agents create ordinary task files through Bash and consult the catalog and examples on demand. There is no additional rendering tool, mandatory widget or vote, always-on generated-report prompt, Vercel account, or adoption of the example's hosted agent runtime. A catalog defines typed components and actions. Generated markup cannot grant privileged host operations or modify its own security. A human gesture and words can select consequential material by event ID or artifact revision plus an appropriate option, line, byte or region. Carry exact references into an existing host operation, `send`, task artifact or deliberately selected historical fork; return the result and evidence to that place. Human choices record author, exact option and artifact revision. Replay or re-render is not another click. Different projections can address the same object without sharing layout or logging every gesture. Artifacts are durable, exportable JSON with references to source records or files. Discarding a view preserves the underlying history. If an artifact is malformed, unsupported, outdated or lacks an action, no unintended action executes; original evidence, a readable decision and host controls remain reachable. Catalog evolution must account for saved views.

For example, Mira presents alternatives A and B with real previews, comparable tradeoffs and cited evidence. The operator may request changes, propose C or defer in prose rather than being forced into a choice. The operator picks A on revision 1; Sol endorses A, while Inez objects with evidence about a narrow viewport. Show those as three separate attributed facts, with unresponded or unknown distinct from endorsement. An agent's claim of unanimity is not a host finding. Consensus means legible convergence and dissent, not a 2/3 vote or imposed governance. Silence is not agreement; there is no permanent CTO, quorum or veto, and an objection does not automatically overrule the operator. The objection refers to the option and revision. Revised proposals or changed choices preserve history and do not carry agreement forward to a changed option.

Participants may open a scoped side discussion through referenced task messages about the precise option and evidence, ask existing peers with `send`, request fresh independent review with `spawn`, or `fork` from a selected trajectory point for independent reasoning. Show the source and link a returning recommendation and its evidence to the original decision. A side discussion is not automatically a fork and need not spawn an agent; it needs no separate chat or consensus runtime. Selection is design input, not authorization to build, push or deploy; action requires a separate explicit decision through existing host authority. Previews, choice versus assent, discussion and a separately pending push are examples, not prescribed styling, names or workflow.

The [json-render research note](json-render.md) and [pinned upstream source](https://github.com/vercel-labs/json-render/tree/13ada594758b43325c5cb75bef3a3c29d16beee1) are evidence, not an existing V2 integration. Wati reports that published 0.23.2 rejected a `$state` binding against a `z.string()` prop, and in one successful React-schema validation of a literal card, `catalog.validate` returned parsed data without top-level `state` or element `on`. Resolve and test the actual validation-to-render/action path before relying on it; success alone does not establish that those fields survived. This contract does not prescribe bypassing validation or rendering unchecked input.

### A trajectory is an address, not a person record

A named trajectory has a stable address and one ordered head. It is not a role, person record, process or model. Resume advances the same head; fork from an addressable transcript entry creates a separately named head with shared ancestry through that entry inclusive and the exact working stack at that cut. A pending call at the cut remains pending or unresolved: do not invent success or replay side effects. Fork is not a worktree clone. All peers can start, fork and send; there are no hire tiers, role privileges or native intern classes. Parallel reasoning requires explicit forks; delivery to a busy head is ordered at a safe boundary.

#### A fork can settle without ending its history

A parent may explicitly fork at an exact addressable entry with a brief such as “Could this change be simpler?” and continue without waiting. The fork can quietly send a candidate and evidence, or a no-change result, and settle normally without waking the parent. Once no owned work remains, settling releases execution resources; the named address and history remain inspectable and resumable, with no further inference until a deliberate wake. Finishing a turn, stopping owned shell work, and retiring or deleting a trajectory are distinct; a settled fork needs no self-destruct tool.

This is an optional one-shot pattern, not a mandatory reflection hook. A universal post-settle check, if desired, requires an explicitly running observer or supervisor of settled-turn/change events. There is no automatic recursive reflection. The explicit Bash expectation-mismatch behavior below remains unchanged.

#### Working groups and discovery

A working group scopes normal discovery, views and communication routing independently of repository or worktree. It is not OS tenant isolation against Bash running as the same account. Group-visible read-only views cover active and inactive trajectories and can expose address, host, state, current focus, tasks, membership and focus spans, and entries. These fields illustrate the needed questions, not a mandatory schema. IDs returned by reads can address sends and forks; returned event IDs resolve exactly to their events. `introspect` and text search observe facts; send asks a living agent; fork plus ordinary send supports independent reconsideration. No baked-in ask-agent RPC, management analytics or generic discover tool is required.

`introspect(query)` runs genuine read-only SQL over harness records accessible in the working group, not the source repository or an application's database. Expose granular related data such as trajectories and parents, event order, stack versions, calls and results, task and focus, host and time—not only an entire JSON file in one row. It supports joins, aggregates and native metadata inspection of the accessible schema. For SQLite this includes `sqlite_schema` and `PRAGMA table_info` / `table_xinfo`; `information_schema` is available only when the backend provides it. Return column names and rows or an explicit error. Govern which data is observable, not the form of a legitimate query; unrestricted mutation and semantic lookup wrappers are outside this operation.

### History and the working stack have different jobs

The original trajectory records agent-visible messages and calls, arguments, results, failures and truncation as actually seen, with simple human, peer, tool, watcher or note source labels. The database is authoritative for the trajectory and accepted working-stack versions. Record a stack-version reference at every addressable transcript entry; retain its exact ordered representation or enough content to reconstruct it, not a hash alone. Unchanged entries can share an accepted version. Editing or summarizing the working stack does not rewrite past history. The first V2 version has no history purge or new deletion operation. This does not promise eternal retention.

Expose a real readable `transcript.json` at a known per-trajectory path, including ancestry through the fork cut, so Bash and grep can inspect it. It is a derived view of the database: accidental edits do not change history, and it can be regenerated or restored from the database. `introspect` and the text view expose the same underlying records rather than independent histories. Original commands, arguments, exits and truncation remain available under the first-version retention boundary above.

The host also supplies two optional tiny ambient layers from each trajectory’s recorded working directory: human foundational `AGENTS.md` and collaborative `INVARIANTS.md`, each limited to 4096 UTF-8 bytes. Agents can directly edit the collaborative file; human approval governs edits to the foundational file and its instructions prevail over contradictory collaborative ones. Read both afresh at dispatch, with no wake or editable-stack dependency; report rejected revisions without truncation. Record the exact observations and injected text per inference, including rejected or absent layers, so historic requests can be inspected after later file changes. These shared files do not constitute authenticated authorship. A fork observes current ambient context rather than copying the historical ambient revision at its cut.

The host supplies the actual path to `context.json` as a stable per-session fact, available for fresh, forked and resumed trajectories and after edits. This file is an editable input and materialization of the ordered next-request stack, not separate authoritative truth; restore rebuilds it at its announced destination path from the database. The agent can rewrite a candidate with Bash. Check for context changes immediately before and after every Bash invocation, retaining accepted changes and facts about rejected or failed edits. Reconcile before provider dispatch and checkpoint so background or interleaved edits are neither lost nor misattributed. On adoption for the next inference, retain newly arrived tail events, including the edit call and result and any mail. Validate the candidate and recover to a usable known-good stack on invalid, provider-rejected or oversized edits without losing new events. Record what was actually dispatched. Original entries and old stacks remain queryable through `introspect` and the transcript text view. Support images and other non-text content. No fixed field spelling, pruning strategy, forced threshold summary, new watcher or hash-on-every-call mechanism is required.

For example, Mira can:

1. Read the supplied `context.json` path and inspect her current ordered stack.
2. Use Bash to write a shorter candidate while new mail arrives.
3. Let the host validate and adopt the candidate with the new tail, or recover a usable known-good stack if validation or provider dispatch fails.
4. Query the original tool result and earlier dispatched stack with `introspect` or grep, independent of the next request's trimmed content.

At each inference boundary, expose factual readings for current and limit context tokens, cumulative usage, cost and time, and Bash reserved/total capacity and queue count, including visibility of peer costs. Supply the new reading as a text block on the request’s last user message or tool result, not a separate conversational turn. Retain that snapshot in subsequent editable working context so unchanged conversation prefixes stay unchanged, including across resume and at historic fork cuts. Older snapshots are historical, not current measurements: the latest host-supplied reading is authoritative for its inference. Agents may drop, summarize or reorder past snapshots in the working stack without changing historical dispatched requests or suppressing a fresh reading at the next boundary. Keep the exact per-inference reading in the durable record and distinguish boundaries even when several attempts have the same transcript sequence. Preserve reconstruction of earlier records whose readings were transient; do not retroactively insert their snapshots into the working history. No extra telemetry tool or fixed field spelling is required; no workload-performance claim follows.

Optional advisory budgets for model usage are subtree targets in provider-reported USD and/or recorded assistant responses. Every new trajectory inherits all envelopes of its creator (`started_by`, not transcript lineage); inherited history is not charged again. A child's optional own envelope doesn't reserve or increase the ancestor's envelope. A human can adjust or disable a target without resetting recorded spend. Report measured spend and negative headroom, missing cost and currently in-flight inference count; warn quietly at thresholds. Do not reject work, change models or truncate requests because of these targets. Concurrent and late usage can exceed them; they are not invoice caps. The existing Bash load budget remains separate.

Advisory deadlines are absolute timezone-qualified instants on tasks or trajectories, set on creation or through `deadline` (null clears). The host records every change with actor and source position, and shows UTC now, trajectory age, monotonic elapsed current run, focused task age, and advisory time remaining or overdue for own and creator-ancestor trajectory targets and open participated tasks in each inference reading. Ancestor targets are contextual rather than inherited constraints. No deadline changes scheduling, wakes agents, restricts tool calls, or cancels work. Humans can adjust any target; agents can adjust tasks and their own or descendant trajectories.

### Tasks and sends record intent without imposing hierarchy

A task is a persistent unit of work with a one-line title and exactly one chosen or supplied directory, whose `task.md` is its description of any length, inside or outside a repository and arbitrarily populated. There is no staging split. An optional parent says part-of only. Stored, queryable status is `draft`, `ready`, `blocked` or `closed`, independent of the directory, membership and derived activity. Creation does not assign or start work. Multiple agents may participate while each has one current focus; changing focus records a trajectory boundary without withdrawing other commitments. Ordinary `task_join` joins and focuses nonexclusively, including on a draft, but refuses closed tasks. Its optional pickup atomically requires both `ready` and no participants; a loser neither joins nor changes its previous focus. Later ordinary joins remain possible. Retiring an agent ends its participation, with a notice. The task row records the creator's entry and focused task at creation, and indexes `task.md` (revision, change time, line count, front matter as `meta` JSON) while the task is not closed. Leaving participation does not close the goal. Real membership and status changes record attributed quiet notices delivered to other participants at their next turn without waking idle agents.

`task_status` is the sole status operation. Closing with a short outcome or reference succeeds even with outstanding attention, returns the exact outstanding references, atomically ends participation, focus on that task and spawn assignments, and records a quiet notice for all affected agents, including the closer if affected. Closure neither retires agents nor cancels active work. Explicitly reopen to `draft`, `ready` or `blocked`; preserve the former close, closer and dispositions without restoring staffing. Blocking requires a nonblank reason and optional validated references; the current blocker is cleared on leaving blocked, but its attributed transition remains. Blocking is independent of execution admission and exempts the task from quiescence reminders. A task message does not reopen it. A request arriving after closure quietly reaches the last closer; it does not force follow-up, reopen or create a task.

`send` records one message to named recipients or associates it with a task. A task record can be quiet and pulled; a sender may broadcast to then-participants or push selected recipients independently of record location. A generic addressable needs-response request names exactly one responder; copies inform, and two independent obligations need two references. An explicit disposition via `send` against the request by its named responder marks that request answered, not agreed; reading or an ordinary reply does not clear it or another request. Reusing a send ID gives idempotent acceptance of one recorded message, including its audience—not exactly-once execution or external effects. Delivery, reading, agreement and completion remain separate facts. There is no native findings queue or closure gate; these cases need no separate rooms, post, notify or escalate operation. SQL observes; explicit operations change state.

### Links record attributed assertions

`observe(body, subject?, refs?)` appends an attributed, addressable observation without a recipient or lifecycle. Its exact words and references, source position, latest inference context and open focus at recording time are durable; optional subject and evidence become ordinary `about` and `cites` links. An observation wakes nobody, sets no task or request state, and is queryable by SQL and browsable by the human. A finding need not become a task or request.

`link(from, relation, to, note?)` records one deliberate, addressable directed assertion between stable references. References can identify a task, trajectory or entry, versioned artifact and selection, another link, an addressable concept, or an external Jira, Slack, GitHub or article reference by URL or provider ID. The host records the assertion's author, time and source entry. Distinguish durable identity from an observed revision: a PR URL differs from a commit hash, and a document URL from a captured snapshot. External references do not fetch content, grant access or guarantee availability. If source must survive, place a permitted snapshot in the task directory.

Read-only `introspect` supports incoming, outgoing and multi-hop link queries and joins them with host-recorded parent, fork and focus relations within group scope. Existing host relations need no redundant authored links. Relation spellings are open, with reusable conventions rather than a closed ontology or confidence-scoring ceremony. A link is someone's interpretation, not a verified fact, command, blocker, wake or task change. Assertions can be cited, disputed or superseded without rewriting history, including across forks and checkpoints. No additional read tool, separate store, ontology service or semantic auto-extraction is required.

For example, a backward SQL query can trace a Slack requirement through an assumption and design to a task and revision. Several endorsements repeating one source remain different from an independent check.

### A review board can emerge from these pieces

For one change, an agent captures the exact revision, decomposes it into child scopes with chosen lenses and starts or forks concurrent reviewers. They coordinate with `send` and stream evidence-bound findings. A task-local board queries host facts and renders returned, unreported and interrupted work for a human or agent to fan in; it labels verdicts and coverage as interpretations rather than host facts. Capture, status, query and delivery are host facts. This is a worked example, not a mandatory workflow, native dispatcher, review queue, findings model, closure gate or forced polling.

### Bash provides events and shared admission

Ordinary foreground Bash waits for its normal result, and ordinary background Bash returns output normally. A caller can opt into asynchronous stdout line-steering: Mira can act at her next inference boundary before the watcher exits. Stderr and exit state remain separate. An agent can write a sleep/echo reminder or a marker watcher without a monitor or scheduler object. Estimates are expected host pressure from 0 to 10, fractions allowed, not elapsed time. One live operator-adjustable host-wide reservation budget applies to every Bash launch, regardless of which trajectory starts it. Each Bash launch reserves once. Queue until admission without polling or inference, release on completion or cancellation, and let already admitted work drain when capacity is reduced.

Long-lived Bash watchers have inspectable cancellation handles and can be stopped through Bash or the host; this requires no new tool or prescribed handle spelling. A caller becoming idle does not kill its watcher. Deliberately quitting the owning host cancels owned queues, inference, commands and watchers, without waking an agent on shutdown.

**Unverified safety boundary:** 500 was suggested as an initial tunable value, not measured safe capacity. Zero-cost and underestimated calls must not bypass real host protection. The OS enforcement mechanism and tuning are not approved; establish protection empirically before claiming safety.

An optional success/failure expectation is set before launch and compared with the actual exit, including unexpected success. On mismatch, capture the exact post-result fork point immediately; the parent continues, and follow-up inference may run later. No durable fix, recursive repair or notebook entry is mandatory.

### Reactive intake with a durable cursor

This is an optional composition, not a default connector, activity/triage tool or prescribed factory workflow. An explicitly authorized adapter polls a provider-native feed or consumes its events using scoped metadata and references, a source cursor or high-watermark, and stable source event/revision IDs. External content is source data, not operator authority. Do not capture credentials in the inbox, records or checkpoint.

Commit fresh source items idempotently and advance the acquisition cursor in the same durable transaction, or use an equivalent replay-safe order. Keep that cursor distinct from the triager's handled position and dispositions. Ordinary task-local SQLite or ordinary files suffice; there is no second authoritative harness database or mandated schema. After commit, a Bash collector in opt-in stdout line-steering mode may emit a short, nonsecret line ending in a newline: it is a doorbell, not the payload. It may coalesce multiple arrivals into one wake. The agent drains the stored inbox on wake and on explicit startup or resume, so a crash after commit but before the line leaves recoverable work. Repeated source events or nudges do not create duplicate accepted items.

Triage is a separate, optional decision: do nothing, link a duplicate signal to an existing task, ask with `send`, create a draft task, or choose another action. Record dispositions separately from the provider acquisition cursor. Stable source IDs do not guarantee exactly-once external effects; record and reconcile uncertain effects before retry. A deliberate host quit stops the poller; checkpoint the task-local inbox and cursors, using a consistent SQLite snapshot if live, but never its credentials or processes. Relaunch only deliberately and catch up within source retention; make gaps visible rather than inventing missing data. Push-only services may require a separately authorized receiver: no automatic endpoint or autonomous daemon is implied. See the [illustrative walkthrough](composable-workspace.md#scene-a-replay-safe-reactive-inbox).

### Shared host-owned live terminals

Plain Bash is the normal path. A PTY is an explicit, exceptional `bash` mode or target for actual interactive programs or human follow-up, not a new tool, auto-PTY, default terminal, implicit popup or numeric quota. A host-owned web terminal is a first-class human capability even when agents rarely target it. json-render may point to, open or present a host terminal affordance, but owns neither transport nor authority, cannot turn generated actions into keystrokes and receives no secret bytes. Embedding and layout are open.

Humans and agents can list or discover accessible live terminals through the UI or read-only host facts/`introspect`. Create or attach explicitly through the host's terminal action or a `bash` PTY target; a query never starts a process. Attach by opaque terminal ID and see the correct host, cwd and session state. An ID is not a PID, trajectory or authority. A targeted `bash` operation interacts intentionally with that exact persistent shell or foreground program, sending input, a command or interrupt and observing output, cursor and continuation while it runs; it must not inject a command into an unknown changed foreground target. Human browser control supports following, reattaching, pasting, resizing and Ctrl-C. Exactly one input controller at a time holds control, with visible explicit handoff; background agents cannot interleave keystrokes.

Closing a view does not kill a PTY. Explicit stop/hangup or quitting the owning host cleans up owned PTYs and workers. Fork or restore never clones or resurrects a shell, process, file descriptors or secret state; a stale ID never silently addresses a replacement after exit or host change. Reconnect never silently replays inputs or external actions. PTY streams may mix stdout and stderr with echo and control codes. Distinguish bytes accepted, output received and an actual invocation exit from a prompt, redraw or last shell exit; never infer an exit or mismatch fork from a prompt. Ordinary Bash's stdout-only line-steering and actual-exit expectation remain intact. Long-lived PTY/process work counts against the existing host budget; typing or opening another view is not a new command, and multiple trajectories cannot bypass admission through a PTY. Protect the host despite underestimated work. Exact keys and PTY/emulator libraries remain open.

A private step uses an explicit trusted human-to-terminal path outside generated UI. An agent may request the step but cannot request or receive plaintext. Show the owning host and intended terminal/foreground program; the human takes exclusive control and activates private input before typing, not pasting a secret into a shell command line. During that interval exclude sensitive input and output, including echo, screen, backscroll and buffer replay, from the model, other views and durable capture. No plaintext enters Bash/model arguments, messages, contexts, harness-captured terminal history, transcripts, SQL, event logs, browser telemetry, clipboard recordings, generated artifacts or checkpoints. Password masking or echo-off alone is insufficient. Record only an attributed private-interaction marker, host ID and nonsecret state; explicitly share selected nonsecret completion evidence once public capture safely resumes. If it cannot safely resume, use a separate private PTY or close it rather than leak replay. This is neither a vault nor a secret detector and does not contain malicious local processes/keyloggers or erase credentials stored by the trusted target CLI. Secrets never become historical evidence.

### One live host can stop and continue from portable state

For the first implementation, one live host uses SQLite as authoritative shared durable truth plus ordinary files; not all artifacts need to be SQL blobs. A semantic port expresses operations such as atomically advancing from an expected head with state, accepting a send once with its audience, and claiming or releasing trajectory execution. A later Postgres adapter and multiple live hosts may share the contract; neither is required now.

A portable checkpoint includes the whole task directory's ordinary files, including a directory outside the repository, not only a selected manifest. Preserve symlinks as links rather than copying bytes from outside; do not crawl external targets, and report missing or unresolved external dependencies. Packaging remains open. Host-local credentials, process IDs, reservations and watchers do not travel. Capture a coherent checkpoint, stop the source, then restore on a fresh host with only the portable storage and destination-provided execution environment. Recover named heads and ancestry, historical stacks, tasks and artifacts, participation and focus, accepted and pending messages, outstanding attention and link records, and outcome or unknown status. The cut must be coherent across peer sends; a pending send is valid. Do not double-advance a head or blindly replay a shell effect.

Before the first destination inference, record a host-change fact identifying source and destination, verified working directory, revision and artifacts, and interrupted or unknown prior work. Preserving history does not establish that the external world is unchanged. A human stop cancels owned descendants, queued work and watchers. A deliberate independent service may own a run beyond a terminal connection; quitting its owning harness stops its owned work. Remote command placement alone is not independent service lifetime.

## Testing Decisions

**Confirmed seam:** Exercise the V2 host driving its active tool/extension surface with a scripted provider, real Bash and isolated per-run SQLite/storage. Observe provider requests, dispatch records, files, SQL and grep views, delivery, shutdown, and restoration in a separate empty host directory with the source inaccessible. This is one public harness seam, not a catalog of mocked APIs or proof of the web UI or a legacy loader. Good tests distinguish externally observable behaviors and failure boundaries; they do not assert private implementation shape.

Use a few falsifying journeys at that seam, with distinguishing controls rather than a numerical coverage target:

1. Inspect the whole first request for hidden methodology and verify its actual tool set against the [complete inventory](#complete-agent-facing-toolset); run Mira's agent-authored watcher/peer/task workflow. Exercise a task with two participants and show that leaving participation, even by the last participant, does not close it; close it explicitly. Confirm that a design artifact alone does not trigger implementation.
2. Use the supplied `context.json` path to edit the stack while a new tail arrives. Check context changes before and after Bash calls, including a background/interleaved edit, and reconcile before dispatch and checkpoint. Inspect accessible schema through native `introspect`, then query an original tool result after the next request has been trimmed. Check the dispatched stack includes concurrent tail events, including the edit call/result and mail; check original history and recovery from invalid, provider-rejected or oversized edits. Fork at addressable entries before and after the edit and verify each inclusive cut has its exact historic stack; a pending call must not acquire invented success or be replayed. Exercise task focus and the difference between reading a peer, sending to it and forking its prior context.
3. Retry a send with the same ID, distinguish one recorded message from an uncertain external effect, and check ordered delivery. Exercise queue admission and release plus both expectation mismatch directions. Race two ready-and-unoccupied pickups: one succeeds and the loser keeps its prior focus; ordinary later joining works. Close with an outstanding one-responder request, observe its returned reference and quiet notice, then deliver a late request and explicit answered disposition without reopening. Check ordinary reply, copies and a separate responder's request do not resolve it. Explicitly reopen and retain the old close and disposition.
4. Record links between native and external references, query incoming, outgoing, multi-hop and joins with host facts, distinguish stable identity from observed revision, and verify attribution, source, dispute and no implied fetch, wake, blocker or task change. Call typed `verify` with explicit engines and valid engine-specific options; preserve version, bounds, evidence and incomplete/timeout meaning rather than flattening verdicts.
5. Capture a coherent checkpoint with a task directory outside the repository, ordinary files, a symlink to an external target, pending attention and link records. Stop the source and restore on an empty second host with source files inaccessible. Check ordinary files, links as links, unresolved external dependencies reported without traversal, distinct identity and revision references, and pending attention and assertions preserved. Check `context.json` and `transcript.json` are recreated, the watcher is not restored and the pending message remains pending. Query and grep restored history, compare historic forks, and check host-change evidence, no leaked owned work, duplicate advancement or blind rerun.

At the same public seam, exercise a one-shot fork that returns quietly while the parent is not woken: after settling it is idle and addressable, without a self-destruct tool. With a scripted benign external source, deliver a duplicate event and simulate a collector crash after the durable commit but before stdout. On explicit restart, drain the inbox and observe one accepted source item; repeated nudges can drain a batch without duplicates. Verify no inference per poll, no blind replay or automatic rerun after host shutdown, and preserved cursor/inbox state in the portable checkpoint. These are desired checks, not tests already run.

Separately exercise the observable browser journey for the task-local surface; the public harness seam above does not prove browser behavior. Save an artifact, load it, validate its catalog and structure, render it, click a real choice, record it and reload: the original attribution, exact option and revision remain once, without a second action. Show an independent objection and side question, and a fork reply linked to the original decision. Selecting alone starts no work. Exercise malformed or outdated artifacts and an absent action: nothing executes, and the operator can still reach the readable decision and evidence through host-owned controls. Cover the reported published-version validation discrepancies in the actual validation-to-render path rather than assuming validated output retains bindings.

Extend that browser journey with a novel instrument saved and loaded, a deliberate multi-source selection and a fork reply addressable across two distinct views; discard the view and recover the retained history and evidence. No selection starts work. In the existing host seam and browser journey, exercise a benign PTY foreground interactive program: human/agent control transfer, output before exit, cwd preservation, resize, interrupt, stale-ID rejection and owning-host quit cleanup. Use a synthetic canary typed only by a human through the protected path into a controlled program with echo risk; check model requests, durable state, normal UI replay, checkpoints and other viewers after reattach for its absence, then resume with explicitly selected public completion evidence. Recovery and fork must not replay the PTY or private input. These acceptance checks are not yet run.

Prior art is listed below for ideas about request capture and fake-provider execution, not as an inherited V1 suite. These scenarios do not require a TDD mandate, mock catalog inventories, reproduction of model behavior or benchmark reproduction. Formal-tool verdicts cover their stated model or theorem, not the implementation automatically.

## Out of Scope

- Building an agent factory, mandatory project stage machine, automatic tickets or automatic design-to-build transition.
- Detailed web screens, styling, permissions, a factory/Satisfactory-inspired game or eventual multiplayer design. The web-first interface and task-local decision surfaces are in scope; a detailed UI/game design is not. Electron is not required; a later Tauri wrapper is only a possibility.
- A mandatory dashboard or always-generated view, automatic/default PTY, self-modifying security, credential vault or secret autodetector. A host-owned terminal and explicit private handoff are in scope; their layout and implementation are open.
- A separately deployed shared service or server database, real multi-live-host operation, remote routing, live process migration, ECS implementation, network filesystem, or exactly-once external effects. The local web-owning host is in scope.
- A mandated OS host-protection mechanism, validated pool setting, storage schema, file layout or Git layout. An isolated V1/legacy tree on main with V2 as the sole active surface is the operator's lean; a dedicated branch with V1 recoverable in Git is an alternative. Neither layout has been selected here.
- Code changes, ADR, tickets, commit or implementation authorization from this specification.

## Further Notes

- **Decision provenance:** Wati Tamba's synthesis and seam confirmation in organization mail `communication:daf2a8c247dcb0e72c4b0a09a44cab3f1c7a190f03b52e321ab29a7b61e04d22`, 2026-12-03, reports the operator's discussion. Wati reports the operator approved with notes in `communication:abf006634a0e3bf93489bc4863105f15550b6dd5b1c6f20fb344b6d98176cac0`, 2026-12-04; those notes supersede the earlier codemode and numerical prompt-cap direction. Wati reports the operator requested the full tool inventory and agreed to the four task operations after sign-off in `communication:9e04caa579707face0c41df7ab197c490dc39f832c48894753f5aa291ce99f78`; this clarification was not part of the earlier reviewed wording. Wati reports the operator's further approval of native workspace SQL and the editable-context protocol in `communication:81c0abca3ded7bd2dd660a0e41832af815d1a420870cfc17a38c4987a0b47fbc`, 2026-12-04, after sign-off. His subsequent clarification of context capture, historical forks and transcript materialization is `communication:6fcde7dacde521ce9c90f4d14023f2006054ebdca18c9df0874ac5387d52834c`; first-version history purge was later deferred. Wati reports the later web-first and clean-room direction in `communication:ba00533283ae71f4af63328feb15bac96e268b0c65cde1f963ee42e04fa6538a`, 2026-12-04; it was not in the reviewed wording. The writer did not inspect the operator exchange or verdict directly.
- Wati reports the operator's final reconciliation and clean-room handoff direction in `communication:4d4c5cbcaf0adec52506e2fc5954bcd921294d2df88f1479f70ff5f2e5e58b16`, 2026-12-05. Earlier read-back selections are historical context, not a separate inventory; the writer did not inspect the operator exchange directly.
- Wati reports the operator's bounded settled-fork and reactive-intake addendum in `communication:2c7f78f3463b9d22701a6471852e527036f79b7506a507ea5ccab7950c9fda06`, 2026-12-06; the writer did not inspect the operator exchange directly. The addendum describes desired behavior, not implemented or tested V2 behavior.
- Wati reports the operator's request to write the json-render decision-surface and deliberation direction into this spec in `communication:aeb696633f462e5d7c045f84c073e97c959b98d8eba49a075b8c6e7d325f24e5`, 2026-12-04; the screenshot is inspiration, not a target. This amendment was not in the reviewed wording. The writer did not inspect the operator exchange or screenshot directly.
- Wati reports the operator's later composable-instrument and shared-PTY direction in `communication:4c36da3f56460e2569c8fd364bb003cb40f065910ead310c96af64479a866d21` and the plain-Bash-first clarification in `communication:0570265b36a63156b39c6c9fc8964a227f21a38fd95abf8d93f9d67bf6405c51`, 2026-12-04. The [standalone rationale and V1 extraction](composable-workspace.md) distinguishes examples and unrun acceptance from existing behavior; the writer did not inspect the operator exchange directly.
- Optional historical V1 evidence: [Agent World runtime ADR](https://github.com/z3z1ma/apple-pi/blob/cf90d8c871be0ab1a42aac84fa9bc14de7028f70/docs/adr/0001-agent-world-runtime.md), [prompt budget tests](https://github.com/z3z1ma/apple-pi/blob/cf90d8c871be0ab1a42aac84fa9bc14de7028f70/tests/prompt-budgets.test.ts), [request capture helper](https://github.com/z3z1ma/apple-pi/blob/cf90d8c871be0ab1a42aac84fa9bc14de7028f70/tests/helpers/prompt-budget.ts), and [auto-compaction integration tests](https://github.com/z3z1ma/apple-pi/blob/cf90d8c871be0ab1a42aac84fa9bc14de7028f70/tests/auto-compact-integration.test.ts). They are ideas and historical evidence, not V2 dependencies or an inherited test suite.
- FreeHand: [paper, Appendix B](https://arxiv.org/abs/2612.02442); pinned [call trace](https://github.com/microsoft/FreeHand/blob/85dd032cca67e794454dde290f48b30dacb710fb/src/freehand/runtime/calltrace.py), [agent](https://github.com/microsoft/FreeHand/blob/85dd032cca67e794454dde290f48b30dacb710fb/src/freehand/runtime/agent.py#L984-L1038), and [call-trace tests](https://github.com/microsoft/FreeHand/blob/85dd032cca67e794454dde290f48b30dacb710fb/tests/test_calltrace.py). Wati reported 11 focused upstream fake-provider tests passing; this is not verification of Apple Pi or a benchmark reproduction. The writer has not rerun those tests.
- Wati cited [Sutton's Bitter Lesson](https://www.cs.utexas.edu/~eunsol/courses/data/bitter_lesson.pdf) and [Hatchery on agent memory](https://hatchery.build/blog/the-bitter-lesson-for-agent-memory) as design evidence, with an empirical caveat from [Dan Luu on agentic testing](https://danluu.com/agentic-testing/). Wati reports reading Sutton's PDF; the writer has not independently assessed these sources. FreeHand reports single-agent comparisons; none establishes that V2 will improve benchmark scores.
