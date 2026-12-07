# DeepSeek Harness (dsh): the core and how things compose — ideas for Apple Pi V2

Lens: core, composition, model-facing surface, runtime extension, interception, unattended work.
Clone root: `/private/tmp/claude-502/s/605852170980/scratchpad/research/deepseek/repo` (all dsh paths below are relative to it).
Apple Pi paths are relative to `/Users/alexanderbut/code_projects/personal/apple-pi-v2`.
Method: read the docs named in the brief and the source where they were vague. Nothing was run, built or installed. Token figures are estimates (characters / 4) and say so.

Scale, for calibration: about 435 `package.json` files under `packages/`, about 580k lines of TypeScript under `packages/*/*/src`, 136 services in the generated seam graph (`docs/capability-seams.md`). Apple Pi's `src/*.ts` is about 4.8k lines.

---

## 1. Real primitives, and what "everything is a plugin" buys

### The primitives (Cordis)

From `docs/cordis-primer.md` and `docs/cordis-tutorial/`:

| Primitive | What it is | Where |
|---|---|---|
| Context (`ctx`) | A registry of services by key (`ctx.tools`, `ctx.llm`, `ctx.sessions`). Consumers find a capability by key, not by import. | `docs/cordis-primer.md` "Cordis In Five Ideas" |
| Plugin and fiber | A function or `Service` class with `apply(ctx)`. Each loaded instance is a fiber: `PENDING → LOADING → ACTIVE → UNLOADING → DISPOSED`, or `FAILED`. | `docs/cordis-tutorial/02-lifecycle-and-effects.md` |
| `inject` | A plugin names the services it needs; it stays `PENDING` until they exist. Load order is derived from dependencies, not written. | `docs/cordis-tutorial/03-services.md`, `06-composition-and-hmr.md` |
| Effect | `ctx.effect(() => disposer)`; `ctx.on`, `ctx.plugin`, and every registry `register` are effects. Unload runs disposers in reverse order (async ones concurrently). | `docs/cordis-tutorial/02-lifecycle-and-effects.md` |
| Typed events with dispatch modes | `emit`, `waterfall` (around-middleware with `next()`), `parallel`, `serial`, `bail`. The mode is part of the event's contract. | `docs/cordis-primer.md` "Dispatch Modes" |
| Config rows and patches | The app is a tree of YAML rows with stable `id`s. Profiles stack bundles; a patch replaces a row by id or inserts rows. `isolate` gives a group its own instance of a service. | `docs/architecture.md` "Profiles and bundles", `docs/cordis-tutorial/06-composition-and-hmr.md` |
| HMR | Because unload undoes effects and load follows `inject`, a changed file or YAML row is unloaded and reloaded in place; rows are diffed by `id`. | `docs/cordis-tutorial/06-composition-and-hmr.md`, `packages/boot/hmr` |

On top, dsh adds one harness primitive that matters most for agents:

- **Scope** (`packages/core/scope`, `docs/subsystems/scope.md`, `docs/glossary.md#agent-scope`): a registration is either global or owned by exactly one agent. "Registrations through `agent.ctx` are scope-visible AND scope-lifetime (one fact drives both)." Scopes are flat (two levels). Subtree behaviour is expressed by lineage data, never by scope nesting. A scoped tool of the same name *shadows* the global one for that agent. A restriction removes a tool from the prompt *and* from execution, "indistinguishably from a nonexistent one".

### What it buys in practice

1. **Replaceability by configuration.** Every part, including the agent loop (`core/agent-loop`) and the session log, is a row that a patch can replace (`docs/architecture.md` "Core packages", "Where new behavior goes"). One provider swap moves Bash, PTY and LSP together to a remote sandbox because they share one filesystem/subprocess seam (`docs/architecture.md` "Capability seams").
2. **Teardown that cannot leak.** A prompt section, a tool, a listener, a timer, all unwind when their owner unloads. This is what makes HMR and per-agent registration safe.
3. **Per-agent worlds.** An agent preset (`packages/preset/agent-preset`, `packages/bundle/web-app/presets/standard.patch.yml`) mounts a whole plugin group in one agent's scope. Delegation gives a child a persona and a tool filter (`packages/subagent/subagent/src/child-agent.ts` around line 210).
4. **Ordering without a central script.** `inject` orders loading. Prompt sections use a central order table (`SECTION_ORDERS` in `packages/core/system-prompt/src/index.ts` lines ~191–226). Waterfalls run in registration order, with `prepend` as the only escape.
5. **Distribution.** A bundle is an npm package carrying config rows; `plugin_manager` installs one into a live profile (`packages/boot/plugin-manager/README.md`).

What it costs, visible in the repo: silent `PENDING` plugins (the tutorial has a whole section on diagnosing them, `06-composition-and-hmr.md`), async disposers that race, a per-step `ToolStep` freeze so that a tool added mid-response fails as `UNKNOWN_TOOL` (`docs/subsystems/tools.md` ~line 307), prompt "replacement" and "retirement" notices when a section changes or its plugin unloads (`docs/subsystems/system-prompt.md`, `packages/core/system-prompt/README.md` ~line 80), generated catalogs with freshness gates (`docs/tool-catalog.md`, `docs/event-producer-consumer.md`). Much of the machinery exists to make a *changing tool list* safe.

### Which of these Apple Pi lacks in a way that hurts composition, and the smallest form of each

Apple Pi's equivalent primitives today: operations (`src/operations.ts`), the record (`src/store.ts`), links, task directories, views in `instruments/` (watched, revisioned, unwatched when a task closes, `src/host.ts` ~lines 182–207), process markers so Stop reaches descendants (`src/shell.ts`), `agent watch`.

| Cordis property | Apple Pi today | Does its absence hurt composition? | Smallest form in Apple Pi's idiom |
|---|---|---|---|
| Service registry (find a capability by name) | Fixed operation list in `src/host.ts` (`operations`, `controls`); `agent help` lists them. Agents cannot add one. | **Yes.** An agent's useful script is reachable only by path, unattributed as an operation, invisible to `agent help`, not callable by the human, not proposable by a view. | An `operations/` folder (task directory or state directory). Each executable there is `agent <name>`, listed by `agent help`, run as the caller, recorded in `script_calls` with the file's revision. See idea 1. |
| Effects undone when scope ends | Views stop when their task closes. Stop ends an agent's marked processes. Nothing else an agent sets up has a lifetime. | **Yes**, at thousands of agents: watchers and collectors outlive the reason they exist; nobody can tell what is still standing for which task. | Bind every agent-made registration to a task: a task marker on processes started under task focus; closing the task ends them and records a fact naming what ended. Operations, guards and scheduled messages that live in a task directory lapse with it. See idea 3. |
| Hot reload | Views already: a rewrite is a new revision. | No, if operations are files: reload is free. | Record the revision of the operation file each call ran (like `file:<path>@sha256:<hex>` for views). See idea 11. |
| Dependency between plugins (`inject`, PENDING) | None needed. | Weakly. The useful part is not ordering, it is *visible failure*. | Failure facts to the author for every agent-made thing, as views already do. See idea 8. |
| Ordering (waterfalls, order tables) | None. | No, if interception is deny-only. dsh's own `ToolGuard` has no "allow" result exactly so that order does not matter (`docs/subsystems/tools.md` ~line 543). | Keep any guard deny-only. See idea 6. |
| Scoped services and shadowing | Every agent has the same eleven tools. | Not for capability: without a sandbox a restriction is not a boundary. Possibly for conventions. | Task-local operations shadow global ones for task participants. See idea 15 (low). |

---

## 2. The model-facing surface

### Prompt

- The system prompt *text* is small. The harness identity is one sentence: `'You are an AI agent powered by DeepSeek Harness.'` (`packages/core/system-prompt/src/index.ts` line ~519). The deployment persona prefix and suffix are empty by default (`packages/bundle/base/cordis.patch.yml` around line 552, `personaPrefix: ''`).
- Each tool plugin may add a one- or two-sentence section, for example bash: "Check the [exit code: N] marker on every bash result; investigate failures before moving on." (`packages/shell/tool-bash/src/index.ts` line ~320); jobs: "Track every background job id you start … do not busy-poll …" (`packages/jobs/tool-jobs/src/index.ts` line ~317); goal guidance (`packages/goal/tool-goal/src/index.ts` line ~117); workflow: "Use the workflow tool ONLY when the user explicitly asks …" (`packages/workflow/tool-workflow/src/index.ts` line ~328); plan mode (`packages/plan/plan-mode/src/index.ts` line ~202).
- A rule moves single-tool guidance into the tool's own description (`docs/core-guidelines/prompt.md` P.1). Cross-tool rules stay in sections.
- Dynamic facts (working directory, sandbox policy, approval policy, subagent depth, time) are "runtime contexts": cache-safe user-role snapshots appended only when they change (`CONTEXT_ORDERS` in `packages/core/system-prompt/src/index.ts`; `docs/subsystems/system-prompt.md` "Dynamic prompt context"; `packages/context/time-context`). `AGENTS.md` chains are loaded with a byte budget (`packages/context/agent-instructions/README.md`). The skill catalog (name + description) is injected as a user message (`docs/subsystems/skills.md`; `packages/skill/tool-skill`).
- The recorded prompt fixtures in `packages/test-support/session-snapshot/tests/fixtures/` are placeholders ("SYS PROMPT"), so the assembled default prompt was not observed directly.

### Tools, and their size

`docs/tool-catalog.md` lists 87 model-facing tools from shipped packages. A rough measure (description plus pretty-printed JSON schema, characters / 4; my script, `scripts/toolsize.py` in the research folder) gives about 19.6k tokens for all of them. Largest: `run_code` ~1.2k, `workflow` ~1.0k, `str_replace_editor` ~0.9k, `plugin_manager` ~0.76k, `schedule_create` ~0.68k (most of it RRULE rules), `ask_user_question` ~0.5k, `bash` ~0.49k.

The default Web preset `standard` (`packages/bundle/web-app/presets/standard.patch.yml`) mounts about 35 tools: `bash`, `read`, `read_image`, `write`, `edit`, `apply_patch`, `glob`, `grep`, `job_kill/list/output`, `schedule_create/edit/list/view`, `skill`, `create/get/update_goal`, `exit_plan_mode`, `interrupt_agent`, `list_agents`, `send_message`, `wait_agent`, `subagent`, `subagent_fork`, `list_subagent_models`, `workflow`, `ask_user_question`, `todo_write`, `web_fetch`, `web_search`, `cordis_inspect`, `present`, `plugin_manager` (document tools join after an Office skill loads). Summing the per-tool estimates gives roughly **8–9k tokens of tool schema per request**, before runtime contexts, `AGENTS.md` and the skill catalog. Apple Pi: a ~560-token prompt and eleven tools.

### Description, discovery, deferral

- **Description:** per P.1, in the tool schema. Tool order is lexicographic unless a deployment sets `toolOrder` (`packages/core/system-prompt/src/index.ts`, `orderTools`).
- **Discovery:** `cordis_inspect` reads the live service/event/config/tool catalogs (`packages/extensions/cordis-host-runner/README.md` "Host inspect providers"). `list_agents` lists the agent tree with "shared capacity running/limit". Skills are a pushed catalog; their bodies load with `skill`.
- **Deferral:** MCP servers can be `toolLoading: on-demand`: the prompt lists names and first lines, `mcp__<server>__load_tools` adds them to one agent only (`packages/mcp/mcp-client/README.md` "On-demand tool loading"). `deferLoading: true` is carried to providers (`packages/core/tools/README.md` ~line 213). Office document tools are declared only after the Office skill loads (`docs/tool-catalog.md`, tool-document row). PTC mode replaces the whole tool list with one `run_code` tool and a generated TypeScript SDK (`packages/core/tool-registry-ptc`, `docs/tool-execution-pipeline.md`).
- **Freeze per step:** tools are captured once per step; changes take effect at the next step (`docs/subsystems/tools.md` ~line 307).

### Sub-agents, jobs, schedules, goals, plans as the model sees them

| dsh exposure | What it gives the model | Apple Pi composition, or gap |
|---|---|---|
| `subagent`, `subagent_fork`, `send_message`, `wait_agent`, `interrupt_agent`, `list_agents` (`packages/subagent/*`) | Delegate, fork, steer, wait for input, interrupt descendants, list the tree. Completion notice to the parent. | **Composition.** `start`, `fork` (from any entry, not only the latest), `send`; a reply without a tool call is the wait; a background `bash sleep N` gives a wait with a deadline; `agent stop` from a script; `workspace_sql` lists all agents. |
| External providers: Codex, Claude Code, ACP, DSH SDK (`packages/subagent/subagent-*`) | One-shot delegation to another product. | **Composition**, minus attribution: run that CLI with `bash`. |
| `job_*` (`packages/jobs`) | Read, wait, kill background work; completion notice. | **Composition.** `bash background`, `steer_lines`, the command record. |
| `workflow` (`packages/workflow/tool-workflow`) | A JS script with `agent(prompt, {schema})`, `pipeline`, `parallel`, `phase`. Validated structured child results. | **Composition.** A script that calls `agent start`, waits with `agent watch "SELECT state FROM trajectories WHERE name = ?"`, and reads the child's final entry or a JSON file it wrote. Schema validation is the script's own (`jq`, `ajv`). |
| `ralph` (`packages/experimental/tool-ralph`) | Fresh child per round toward one objective with a bounded handoff. | **Composition** (same script, fresh `start` each round). |
| `create_goal` / `update_goal` + `goal-round-driver` (`packages/goal`) | Keep the same session going in rounds while idle, until complete/blocked, with a round cap. Disarmed after resume or fork until a human resumes. | **Composition while the host runs:** a background `agent watch` on the agent's own idle state that `send`s "continue" and counts rounds. **Gap across restarts:** the watcher dies with the host. |
| `schedule_*` (`packages/schedule`) | Durable timed prompts to an existing, reused or new session, seven timing kinds, survives restart. | **Gap.** In-process `sleep` works only while the host lives. Nothing in the record is a time trigger. |
| `plugin_manager`, `plugin_market` (`packages/boot/plugin-manager`) | Install, enable, disable bundles in the live profile (with approval). | **Partial gap.** An agent can write any script, but cannot make it an attributed, discoverable, human-callable operation. |
| `ask_user_question`, `exit_plan_mode`, `todo_write`, `present` | Structured question; plan approval; checklist; deliver a file. | **Composition.** `send` with `request: "human"`; a view with `Choice`; files in the task directory; `open`. |
| `web_search`, `web_fetch`, `lsp`, `read_image`, MCP | Capabilities. | **Composition** through `bash` (an MCP CLI, `curl`); images by an image block in `context.json`. |
| `session_search`, `session_event_*`, `list_session` | Read other sessions. | **Apple Pi is stronger:** one SQL over everything. |

**Strictly, what dsh gives a model that Apple Pi's eleven tools and `agent` cannot express:** (a) a trigger that fires at a time, and any trigger at all after a host restart; (b) making a new capability an attributed, listed operation that others and the human can call; (c) a gate that holds *someone else's* action before it runs (approval, guard). Everything else is a composition.

---

## 3. Extension by agents at runtime

In dsh:

- **Tools/plugins:** `plugin_manager` installs a bundle from a registry or a `link:` path into the profile; with HMR it applies at once, otherwise at restart; every action needs full-access permission or approval; it changes every session in the profile (`docs/tool-catalog.md` `plugin_manager`; `packages/boot/plugin-manager/README.md` lines ~14, 54, 83). The "Creator" path: the model offers an action card, the human clicks Create, a background child writes a plugin and installs it; Undo uninstalls, Restore reinstalls (`packages/extensions/creation-recommendations/README.md`). There is also a process-local dynamic definition registry (`harness.defineTool` in a `node:vm` realm) but "no model tool creates dynamic definitions" and "definitions disappear on restart" (`packages/extensions/cordis-host-runner/README.md` Summary, "What happens to definitions").
- **Skills:** writing `.agents/skills/<name>/SKILL.md` (or `.dsh/skills`) adds a skill; watchers and the file tools invalidate the catalog, so the next request of every agent in the project sees it (`docs/subsystems/skills.md` "Local discovery priority"). This is the cheapest and most used runtime extension: a file.
- **Hooks:** only through installed plugins, or by configuring a Claude Code `hooks.json` bridge (`packages/experimental/hooks-claude-code/README.md`).
- **Schedules:** yes, directly with `schedule_create` (not for delegated children).
- **UI:** through Creator plugins (`sidebar-right`, `page`, `sidebar-left` placements).

Lesson: dsh's heavy path (bundles, pnpm, version exemptions, approval) is safe but slow, and its light path (dynamic defs) is not durable. Its *effective* agent extension is the file-based skill catalog.

**Apple Pi with the least new surface — "an agent adds an operation others and the human can call, attributed and discoverable":**

- An executable file `operations/<name>` in a task directory (participants) or in the state directory (everyone). Its parameters come from a sidecar `operations/<name>.json` (a JSON schema and a description), validated by the same `validate()` as built-in operations (`src/operations.ts`).
- `agent <name> '<JSON>'` runs it with the JSON on stdin, as the caller, with the caller's token and markers, under the load budget. The host records the call in `script_calls` with the caller, the author (who wrote the file revision), and the file revision.
- `agent help` lists it after the built-ins, with author and task. The human calls it from the palette; a view can `propose` it; the result can be linked like any record.
- A failing operation (bad schema, non-zero exit) gives a fact to its author, as failing views do.
- Cost: no model tool, no prompt token (the prompt already says "`agent help` lists the operations"), one folder name, one table column.
- What it does not give: authority. It is a script with a name and a record, exactly as trustworthy as `bash`.

---

## 4. Hooks and pipelines

### The pipeline in dsh

`docs/tool-execution-pipeline.md` and `docs/subsystems/tools.md`:

1. `tool/call` is logged before execution.
2. `tools/pre-execute` waterfall: hooks, permission, sandbox; may deny or ask. Ask goes to `ctx.approval`: one-shot, fail-closed (`allowed-once | rejected | cancelled | unavailable`; a missing answerer is `unavailable`) (`docs/subsystems/approval.md`).
3. Monotonic guards: may only deny; "a later listener cannot undo it" (`docs/subsystems/tools.md` ~lines 543–560).
4. `tools/execute` waterfall around the body: timeout, retry, metrics.
5. Filesystem intents `fs/write-intent`, `fs/edit-intent` below the file tools.
6. `tools/post-execute` waterfall: accept, block, replace, add context.
7. `finalizeContent`, then `tools/result` (frozen, observe-only), then `tool/result` logged.

Turn-level points: `agent/pre-step` (accept, rewrite or reject the claimed input; compaction, plan mode, instructions, time live here), `agent/request-error` (retry policy), `agent/turn-stopping` (serial; a hook can force another turn) (`docs/agent-lifecycle.md`, `docs/event-producer-consumer.md`).

Two rules worth stealing: "Arguments cannot be rewritten because history, audit, UI, and execution must agree" (`docs/subsystems/tools.md` ~line 657), and guards have no allow result, so order does not matter.

Also: `session-checkpoint-policy` makes the log durable before a model request and before a tool body runs; a failed write blocks the body (`packages/session/session-checkpoint-policy/README.md`). Auto review lets the same model judge each pending call, and states that "project files, tool results, and checkpoints cannot authorize actions" (`packages/experimental/auto-review/README.md`).

### Which interception points matter

For the human's trust:
- **Before an effect, a veto that cannot be bypassed** (pre-execute + guard + approval). This is the only point that *prevents*; everything else *reports*.
- **The record is written before the effect** (`tool/call` first; checkpoint policy). Apple Pi already records calls and answers unfinished ones "Interrupted".
- **What changed** (`packages/deliverables/workspace-changes`: per-turn file diffs). Apple Pi has no per-agent file-change record.

For agents building checks on each other ("nothing merges without a verdict link"):
- A **deny-only precondition on an action**, evaluated against the record, attributed to whoever set it.
- A **reaction after the fact** (observe `tools/result`, `session/event`): detection, not prevention.

### Records and `watch` instead of in-process hooks

What `watch` already covers (after-the-fact, no inference): detect a `set_task_status closed` without a verdict link and reopen it or tell the human; detect repeated identical calls (dsh's `repeat-tool-reminder`, `packages/guard/repeat-tool-reminder`) and `send` a quiet note; summarize per-agent spend; enforce conventions socially.

Prevention without in-process hooks, by composition:
- Make the protected act go through something that checks the record. For merging: a bare integration repository whose `pre-receive` Git hook runs `agent workspace_sql` and refuses a push without a `verdict` link to the exact revision. Git enforces it; `--no-verify` does not bypass a server-side hook. This needs no Apple Pi change.

Where records and `watch` are not enough:
1. **Host operations themselves** (`set_task_status`, `send`, `start`, `link`, agent-made operations) cannot be vetoed by anyone before they commit; a watcher can only undo after. Smallest addition: deny-only SQL guards on operations (idea 6) and per-call SQL preconditions (idea 4).
2. **Races.** A watcher reacts after commit; two agents can both claim one task. Per-call preconditions evaluated in the write's transaction fix this (idea 4).
3. **Liveness of a check.** A watcher is a process; after a restart it is gone and nothing says so. Standing commands (idea 5) and registrations-as-records (idea 7) make "is this check running?" a query.
4. **Bash.** No record-based mechanism can veto an arbitrary shell command. Apple Pi's README says plainly that attribution is a record, not a boundary. Do not pretend otherwise.

---

## 5. Scheduling, jobs, goals, unattended work

What dsh has:

- **Schedule** (`packages/schedule/schedule`, `docs/subsystems/schedule.md`): durable Host tasks in a storage domain, one Host timer, seven timing kinds (`after`, `at`, `every`, `daily`, `weekly`, `cron`, `rrule`), targets `session` / `new_once` / `new`. **Survives restart:** tasks are re-armed from storage; after downtime only the latest missed occurrence is delivered ("latest-only catch-up"); "a crash between stores can repeat a delivery" (at-least-once, stated). Per-task 60 s delivery floor. Delivery history (200 records, 30 days). Change notices go to involved sessions without opening a turn. "Source instances" let any observer submit an automation candidate (condition triggers). Shown in `packages/client/ui-schedule`.
- **Jobs** (`packages/jobs`): process-local background work owned by one session; `job/registered` and `job/settled` are logged; a missing settlement "remains incomplete" and no finish time is invented. Do not survive restart. Shown in `ui-jobs`.
- **Goals** (`packages/goal`): durable phase (`active/paused/blocked/complete`) plus *process-local* activation (`armed/disarmed`). After resume or fork, an active goal stays disarmed until a human resumes it (`docs/glossary.md#goal`; `packages/goal/goal-round-driver/README.md`). Shown in `ui-goal`.
- **Session auto-resume** (`packages/experimental/session-auto-resume`): opt-in; resumes interrupted turns after restart; if the previous host died soon after start (a crash loop) it asks the human instead.
- **Webhooks** (`packages/experimental/webhook`, `docs/subsystems/webhook.md`): an authenticated delivery creates a new session; fire-and-forget, no dedupe, no queue.

Apple Pi today: background commands, `steer_lines`, `agent watch`, and a durable record. After a restart, commands of the old host are marked `interrupted` (`src/store.ts` `interruptForeignCommands`), each agent gets an interruption fact that does **not** wake it (`src/checkpoint.ts` `recoverCrashedHosts` and `interruptions`, `addFact` default `wake = false` in `src/store.ts`). So nothing unattended continues after a restart, and nothing fires at a time.

**The smallest primitive Apple Pi lacks: time as a record.** A message with a not-before time: `send` with `at` (an absolute time). The delivery row exists now; the host's one timer wakes the recipient when the time comes; it survives restart because it is a row; overdue rows deliver once at start. Recurrence is a composition: the recipient sends the next one. Repetition after a crash is possible and should be stated, as dsh does.

The second smallest: a **standing command** — a background command the host relaunches on its next start as the same agent, with a fact. It turns every `watch`-based supervisor, collector and goal loop into something that survives restarts. dsh's crash-loop rule is the right guard: if the previous host crashed, list standing commands in Needs You instead of relaunching.

---

## 6. Other strong ideas in the core

- **"Model-visible means logged."** Every request is reconstructable from the log (`docs/architecture.md` "Session log"). Apple Pi already builds each request from the database. Keep it absolute for any new input (time triggers, guard denials, operation results).
- **Change notices instead of prompt rewrites.** dsh appends replacement/retirement notices rather than editing the cached head (`docs/subsystems/system-prompt.md`). Apple Pi's host facts do this already.
- **Disarm on resume or fork** (goals). Automation must not double after a restore or a fork. Apple Pi's restore copies the record to a new host; scheduled messages and standing commands must not fire in both places.
- **Optimistic revisions** on shared state: team tasks (`docs/subsystems/agent-team.md` "Shared task DAG": `revision` compare-and-set, acyclic `blockedBy`, advisory `writeScopes`) and schedule edits (`expectedUpdatedAt`).
- **Honest semantics stated in the description:** "Delivery can repeat after a crash" (`schedule_create`), "a missing settlement remains incomplete" (jobs), fire-and-forget webhooks.
- **Instruction provenance:** only human-sourced text is an instruction; files and tool results are facts (`packages/experimental/auto-review/README.md`). Apple Pi's `From:` / `Host:` framing is the same idea.
- **Generated, verified catalogs** of the model-facing surface (`docs/tool-catalog.md`, `scripts/gen-tool-catalog.ts` referenced there). For Apple Pi, a generated file with the prompt and tool schemas and their token count, reviewed on change, protects the small-prompt bet without a cap.

---

## Ranked: fifteen ideas with the highest leverage for Apple Pi

1. **Agent-made operations.**
   - dsh: `plugin_manager` (`packages/boot/plugin-manager`), dynamic `harness.defineTool` (`packages/extensions/cordis-host-runner`), file-watched skills (`packages/skill/skill-filesystem`, `docs/subsystems/skills.md`).
   - Apple Pi: an executable in `operations/` (task or state directory) with a sidecar schema becomes `agent <name>`. It is listed by `agent help`, callable by the human and by views (`propose`), run as the caller, and recorded with caller, author and file revision.
   - Cost: 0 tools, 0 prompt tokens, 1 folder convention, 1 column.
   - Reason not to: a shared, mutable API surface with no review; one agent can break or silently change an operation many depend on.

2. **Time as a record: `send` with `at`.**
   - dsh: `packages/schedule/schedule`, `tool-schedule`, `docs/subsystems/schedule.md`.
   - Apple Pi: a delivery with a not-before time, woken by one host timer, kept across restarts, delivered once if overdue. Recurrence is the recipient sending the next one.
   - Cost: 1 optional parameter (~15 schema tokens), 1 column, 1 timer.
   - Reason not to: unattended spend. Today nothing wakes on its own after a restart, which is a clean property; this ends it.

3. **Task-bound lifetimes (effects undone when the scope ends).**
   - dsh: `ctx.effect` and fiber disposal (`docs/cordis-tutorial/02-lifecycle-and-effects.md`), scope lifetime (`docs/subsystems/scope.md`).
   - Apple Pi: processes started under a task focus carry a task marker. Closing the task ends them, and also lapses the task's operations, guards and pending timed messages, with one fact naming what ended. Views already behave this way.
   - Cost: 0 tools; 1 marker; 1 rule.
   - Reason not to: closing a task can kill something another task quietly relies on; focus can be wrong when a process starts.

4. **Atomic SQL preconditions on mutating operations (`when`).**
   - dsh: team task `revision` CAS (`docs/subsystems/agent-team.md`), schedule `expectedUpdatedAt`.
   - Apple Pi: an optional `when` query, run in the same transaction as the write; no row means refused, with the query in the refusal. This gives claims without races, "close only with a verdict link", and "send only if still relevant".
   - Cost: 1 optional parameter on mutating operations (~30 schema tokens in total).
   - Reason not to: queries now run in the writer's transaction (today reads run in read-only children), so a slow query stalls all writes.

5. **Standing commands that survive restart.**
   - dsh: durable schedule re-arming; `packages/experimental/session-auto-resume` with crash-loop detection.
   - Apple Pi: `bash` `background` with `standing: true`. On the next start the host relaunches it as the same agent and records a fact. After a crash, the standing commands are listed in Needs You for the human to restart.
   - Cost: 1 boolean parameter (~15 tokens); restart logic.
   - Reason not to: relaunching repeats side effects. It conflicts with "nothing is rerun" unless collectors are idempotent, as the inbox pattern requires.

6. **Deny-only guards as SQL.**
   - dsh: monotonic `ToolGuard` (`docs/subsystems/tools.md` ~543), the `tools/pre-execute` waterfall (`docs/tool-execution-pipeline.md`), and "arguments cannot be rewritten".
   - Apple Pi: `guards/*.sql` in a task or state directory. Before any host operation commits, each guard runs with the pending call bound. A row is a denial carrying the row's reason, attributed to the guard's author. Order does not matter.
   - Cost: 0 tools; 1 folder convention; denial records.
   - Reason not to: it covers host operations only, not `bash`, so it can give false comfort. A broken guard can block everyone, so it needs a human override.

7. **Registrations as records.**
   - dsh: `cordis_inspect` (`packages/extensions/tool-cordis`, `cordis-host-runner` "Host inspect providers").
   - Apple Pi: one `workspace_sql` view lists every agent-made thing (view, operation, guard, timed message, standing command) with owner, task, revision and state (active, failed, lapsed). "Is the check still running?" becomes a query, and the interface can show it.
   - Cost: 1 SQL view; 0 tokens.
   - Reason not to: it mostly duplicates `ls` plus the commands table, so it is worth it only once ideas 1, 2, 5 and 6 exist.

8. **Failure facts to the author for every agent-made thing.**
   - dsh: fiber `FAILED`/`PENDING` (`docs/cordis-tutorial/06-composition-and-hmr.md`).
   - Apple Pi: extend the existing "failures reach the author" rule for views to operations, guards, timed messages and standing commands. One waking fact per revision and error.
   - Cost: none new.
   - Reason not to: with thousands of agents it can become wake noise.

9. **Restored and forked copies start disarmed.**
   - dsh: goal activation `armed`/`disarmed`, not replayed (`docs/glossary.md#goal`, `packages/goal/goal-round-driver/README.md`).
   - Apple Pi: after `restore`, and for a fork, timed messages and standing commands owned by the copy are held until the human releases them, using the existing hold mechanism.
   - Cost: 0 tools; reuses `held`.
   - Reason not to: it adds a step in the one case (restore elsewhere to continue) where the human wants everything to just continue.

10. **Per-command file change records.**
    - dsh: `packages/deliverables/workspace-changes` (Git snapshots per turn, plus a whole-file copy before the first edit).
    - Apple Pi: on command end, the host records the files that changed under the command's directory, linked to the entry, so the agent record shows "changed these files".
    - Cost: 1 table; 0 tokens.
    - Reason not to: concurrent agents in one tree make attribution ambiguous, and scanning large trees costs time.

11. **Revision pinning for operation calls.**
    - dsh: immutable packages with `currentPackageId` (`packages/extensions/cordis-host-runner/README.md` "Design philosophy"); `ToolStep` capture per step.
    - Apple Pi: each call of an agent-made operation records the `sha256` of the file that ran, as views do. A verdict link can then name the exact code that ran.
    - Cost: 1 column.
    - Reason not to: almost none. It only matters if idea 1 is taken.

12. **Agent-side `propose`.**
    - dsh: `ctx.approval` one-shot (`docs/subsystems/approval.md`), action cards (`packages/interaction/action-cards`).
    - Apple Pi: `send` with `request: "human"` and `propose: {operation, params}` puts the exact act in Needs You; the human commits it; the record links `proposed-by` the message. It is already expressible today with a one-file view plus a request.
    - Cost: 1 optional field.
    - Reason not to: it is a second path to something views already do.

13. **External ingress as records.**
    - dsh: `packages/experimental/webhook`, `webhook-github`, `docs/subsystems/webhook.md`.
    - Apple Pi: an authenticated host route that records an external message to a task (sender `external:<source>`), so a push source needs no collector process. Watchers and wakes do the rest.
    - Cost: 1 route; 1 sender kind.
    - Reason not to: it opens the host beyond its own origin on 127.0.0.1. Ideas 5 and 2 already allow a collector that survives restarts.

14. **A generated surface file.**
    - dsh: `docs/tool-catalog.md` with a freshness gate.
    - Apple Pi: a generated file with the system prompt and the eleven schemas and their token count, checked into the repository and reviewed when it changes. It protects the small-prompt bet without a cap.
    - Cost: 1 script, 1 test.
    - Reason not to: a little ceremony for something a reviewer can see in `src/host.ts`.

15. **Task-local operations shadow global ones.**
    - dsh: scoped shadowing (`docs/glossary.md#agent-scope`).
    - Apple Pi: an operation in a task's `operations/` replaces the same-named global one for that task's participants, so a task can carry its own `merge` or `review`.
    - Cost: a resolution rule.
    - Reason not to: the same name meaning different things in different tasks confuses humans and agents reading the record.

---

## What Apple Pi should deliberately NOT take

- **A plugin framework, profiles, bundles, YAML patch layers, HMR of host code.** The leverage is in files and records. The framework's cost is visible in its own repository: silent `PENDING`, ordering rules, generated catalogs to keep the docs true, about 580k lines.
- **A changing model tool list** (presets, scoped tools, on-demand loading, `ToolStep` freezing, retirement notices, `toolOrder`). Keep the eleven tools fixed and let extension live behind `agent help`. Then none of that machinery is needed.
- **Feature tool families** (`schedule_*`, `*_goal`, `job_*`, `team_task_*`, `todo_write`, `exit_plan_mode`, `workflow`, `ralph`). Each adds schema tokens to every request, its own state and its own UI. dsh's standard preset spends about 8–9k tokens per request on tool schemas.
- **Permission presets, sandbox modes and plan mode as policy prose.** Plan mode states that "every tool remains available" (`packages/plan/plan-mode/README.md`). Without a boundary, restrictions are theater, and Apple Pi's README is honest that attribution is a record, not a boundary.
- **Model-judged approvals** (Auto review): the README itself says it "can allow unsafe actions, deny useful work, and spend additional tokens".
- **Behavioural prompt prose** ("do not busy-poll", "ONLY when the user explicitly asks", "blocked after 3 rounds"). It is policy, not fact, and it fights the bitter-lesson bet.
- **Fixed caps chosen without evidence** (the 60 s delivery floor, 200 receipts / 30 days, the 10,080-candidate RRULE limit, `maxTotalAgents`). If one is needed, measure first and let the human decide.

## Things in dsh that look like mistakes to avoid

- **Accretion and historical residue.** The team mailbox remains as "historical" types that are "never delivered" (`docs/subsystems/agent-team.md`). `agent/request` is deprecated but still dispatched (`docs/architecture.md` turn flow; `docs/event-producer-consumer.md` "undeclared"). The process-local dynamic plugin registry is kept beside the Plugin Manager path that replaced it. Coordination exists in at least five overlapping forms: subagent controls, team board, workflow, ralph, goal.
- **Extension that does not survive restart** (dynamic definitions in `cordis-host-runner`). Anything agents make in Apple Pi should be a file or a row.
- **Complexity pushed into every request:** a ~680-token RRULE grammar in `schedule_create` is paid by every turn of every agent, whether or not it schedules.
- **Fire-and-forget ingress with no dedupe** (webhooks), which creates repeated sessions on repeated delivery. If Apple Pi records external input, make it idempotent on the source's id, as the inbox pattern already requires.
- **Very long prose READMEs and generated API dumps** as the main documentation. They are thorough, but hard to hold in mind. Apple Pi's short README is an asset.

## Not proven here

- dsh's assembled default prompt was not observed (the fixtures are placeholders). The prompt text size is inferred from source sections.
- Token counts are character estimates over pretty-printed JSON. They may overstate the wire size by 10–30%.
- No claim is made about dsh's runtime behaviour. Everything above comes from docs and source reading.
