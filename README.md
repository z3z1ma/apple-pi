# Apple Pi V2

Apple Pi is one host process that runs capable model agents on your machine.
It gives each agent a small set of tools, a shell and a durable record, and no prescribed method. The agents invent their own way of working.
It gives the human a web workspace. There you see what actually happened, write to any live agent, point at exact evidence, and stop the work.
Everything the host knows is in one SQLite database. Each provider request is built from that database.
It is built on the Pi SDK (`@earendil-works/pi-*`) and runs locally.

![Apple Pi web workspace showing live agents, their conversations, tool output, requests and an activity score](docs/screenshots/agent-workspace.webp)

*The live agent floor: six scripted agents, tool output and requests, with the workspace rail and activity score.*

## Run it

### Global CLI (Bun or npm)

Install from the Git repository with Node 26 available on PATH:

```sh
bun install -g --trust github:z3z1ma/apple-pi
# or npm:
npm install -g --allow-scripts=apple-pi,esbuild,node-pty,protobufjs https://codeload.github.com/z3z1ma/apple-pi/tar.gz/main
apple-pi --version
cd /path/to/workspace
apple-pi
```

The binary name is `apple-pi`. The installed package defaults to Node for the currently verified SQLite compatibility; Bun >= 1.4.5 is an experimental backend (`APPLE_PI_RUNTIME=bun apple-pi`). Package installation requires lifecycle scripts to build the UI and runtime; if npm asks for script approval, approve the reviewed package and its build dependencies. Bun installation and Bun execution are distinct. The npm archive URL avoids a Git dependency preparation bug observed with npm 11.19. Both installation paths were tested in isolated global prefixes.

### Standalone executable and desktop

From a source checkout with dependencies installed, run `bun run build:native` with Bun >= 1.4.5 to produce `dist/native/apple-pi` (standalone, embedded UI). See [native CLI](docs/native-cli.md) for the smoke test. For macOS Tauri use `npm run build:desktop`; see [desktop build instructions](docs/desktop.md). Both are experimental: the native backend passes startup, active SQLite introspection and PTY tests, but Bun 1.4.5 fails a closed-WAL read-only database regression. No production release is implied.

### Source checkout

You need:

- Node 26. The repository is developed and tested on Node 26.7. The code runs TypeScript directly and uses `node:sqlite`; `package.json` requires Node 26 or newer.
- A usable model configured in Pi. Apple Pi reads `defaultProvider`, `defaultModel` and `defaultThinkingLevel` from `~/.pi/agent/settings.json`, uses Pi's catalog plus custom providers and models from `~/.pi/agent/models.json`, and shares Pi's credentials in `~/.pi/agent/auth.json`. Existing Pi logins work; you can also use provider API keys via the environment. Set `APPLE_PI_MODEL` to override Pi's default model. If neither is configured, the current fallback is `fireworks/accounts/fireworks/models/kimi-k3p1-pro`, which requires Fireworks credentials.

```sh
npm install
npm run start
```

`npm run start` builds the interface into `dist/` and starts the host in the current directory. The host prints its hostname, pid, state directory, model and URL, then opens a sign-in link in your browser. Press Enter in that terminal for another sign-in link. Ctrl-C stops the host and all its work.

The current directory is the agents' working directory. To give agents another directory, build once, then run `node <repo>/src/main.ts` from that directory.

| Variable | Default | Meaning |
|---|---|---|
| `APPLE_PI_MODEL` | Pi's configured default model; Fireworks Kimi K3.1 Pro only as a fallback | Override the startup model with `provider/id` from Pi's built-in or custom model catalog, or a unique model-ID suffix. |
| `APPLE_PI_STATE_DIR` | `.apple-pi` in the current directory | Where all state lives. |
| `PORT` | `4740` | The port. The server listens on 127.0.0.1 only. |
| `APPLE_PI_PUBLIC_ORIGIN` | unset | Explicit HTTPS reverse-proxy origin (e.g. Tailscale Serve); prints a separate remote sign-in link. |

For tailnet access, run `tailscale serve --bg 4740`, then start Apple Pi with `APPLE_PI_PUBLIC_ORIGIN=https://<your-machine>.<tailnet>.ts.net apple-pi`. Use the **Remote sign in** link printed in the terminal (press Enter for another). The local listener and single-use authentication remain unchanged.

### Claude subscription models

The Node distribution includes [pi-claude-bridge](https://github.com/elidickinson/pi-claude-bridge) (0.13.2). Sign in using `claude auth login`, then restart Apple Pi. When the local Claude Code authentication check succeeds, `claude-bridge/*` models appear alongside the other providers. To start directly with Claude, set `APPLE_PI_MODEL=claude-bridge/claude-opus-5-5`. No separate Pi OAuth login is needed.

The bridge uses Claude Code's existing authentication, and reads its configuration from `~/.pi/agent/claude-bridge.json`. Claude Code may retain session transcripts and run user-level hooks; these are outside Apple Pi's ordinary command record. Subscription usage is subject to plan limits and extra usage billing; the bridge's zero catalog prices are not a guarantee of zero charges. The compiled native and desktop distributions do not yet support this provider. Live inference and cache performance have not yet been validated.

The state directory holds `workspace.db` (the record), `trajectories/<id>/` (each agent's `context.json`, `model.json`, `transcript.jsonl`, and `commands/<command id>/` with each of its commands' full output), `tasks/<id>/` (task directories), `models.tsv`, `reference/views.md` with `reference/views/<family>.md` (the generated view reference: an index and one part per component family) and `agent/` (Pi's own files). One live host owns a state directory at a time.

Known additive schema upgrades preserve existing records both on open and when restoring a checkpoint (the source checkpoint is unchanged). The supported record schema IDs are the current build’s `PRAGMA user_version` and three legacy IDs: `-784036270` (before message references), `-726817921` (before budgets and ambient context), and `-496260161` (before observations and deadlines). This is an explicit compatibility list, not general schema inference or downgrade support. Changes to the record schema require reviewing the upgrade path and testing historical records. Data rebuilt from the record (lineage, usage totals, the views) is independently rebuilt when its definition changed. If the schema is unknown and cannot be upgraded, the host refuses the old database: "`workspace.db` was written by a different build of Apple Pi". Move the state directory away, or set `APPLE_PI_STATE_DIR` to a new directory.

Other commands:

- `npm run demo`: a scripted session with no external model provider and no key. It seeds every agent state, some of it live for several minutes, and prints a sign-in URL. Enter prints a new one. To regenerate the README screenshots, run `node scripts/capture-readme-screenshots.ts` (requires Chrome and `cwebp`).
- `npm test`: builds, then runs `node --test --test-timeout=300000 test/*.test.ts`. The browser tests need Google Chrome installed (Playwright uses the `chrome` channel). The `verify` tests skip each engine that is not installed.
- `npm run check`: `tsc`, type check only.
- `npm run quality`: source quality checks (types, lint, formatting, documentation and structural analysis). Run `npm run quality:all` for the complete gate. See [code quality](docs/code-quality.md) for tools and optional pre-commit installation.
- `APPLE_PI_REAL_MODEL=provider/id[,provider/id...] node --test test/real.test.ts`: the opt-in test against real providers. It spends money on your keys. Each later model takes over the same agent, so stacks cross provider formats.
- `scripts/install-engines.sh`: installs TLC, Apalache, Alloy and Lean into `.engines/` for `verify`. It needs Java 17 or later.

## The ideas

**One owning host.** One process owns the database, every agent, every process it starts and the web server. Agents run concurrently inside it.

**Agents and their records.** An agent has a name (the host gives one, such as Mira or Kit) and a history of entries. Names are unique without regard to case among agents that are not retired, and every place that names an agent matches it without regard to case and with a leading `@` ignored; a name means the agent that holds it now, and every record points to an agent by its id. The host gives the first name of `src/names.txt` (809 names) that no agent has held, then the listed name whose last holder was retired longest ago, then names built from syllables of a consonant and a vowel with an optional final n, l or r, two syllables, then three, and so on, no syllable sharing its consonant or vowel with the one before. A settled agent that owns no command, terminal or stream gives its session back, and the host rebuilds it from the record when the agent next runs. The code calls an agent a *trajectory*. History is append-only. A host restart resumes each agent from its record; a call that did not finish is answered "Interrupted" and is not run again.

**Every request is built from the database.** Before each inference the host materializes the agent's working stack, records it with the request, and sends that. "What the model saw" in the interface is this record, not a reconstruction.

**The working stack is a file the agent can edit.** `context.json` is the stack the next request sends. The agent may rewrite it to drop, summarize or reorder. The host checks each edit before the next inference and adopts or rejects it as a host fact. If the provider then refuses the edited stack, the host rolls back to the last known-good version. `transcript.jsonl` is the agent's own history, one entry per line, appended as each entry is recorded; a fork's file starts after its cut, and the `transcript` view holds the whole. Editing the stack never changes it. `model.json` holds the agent's model and effort; edits take effect at the next turn. `models.tsv` lists the models this host has credentials for, with context window and price.

**Tiny workspace context.** In the host's launch directory (not each agent's `cwd` or the state directory), the optional `AGENTS.md` contains human-authored or human-approved foundational rules, and `INVARIANTS.md` contains collaborative, durable invariants agents can edit directly. The human layer takes precedence over the collaborative one. Each file has a strict 4 KiB (4096 UTF-8 byte) limit. Every inference reads both afresh; changes do not wake agents, and even an edited or forked `context.json` cannot remove these host-injected system sections. Missing files add nothing; oversized, invalid UTF-8, unreadable or non-regular files are excluded in full, with a rejection shown in the request (no truncation or fallback). Use atomic replacement when editing to avoid a partially written revision. These are ordinary shared files, not an authenticated author channel or a security boundary; agents need human approval to change `AGENTS.md`. The host records exactly the accepted bytes as text, byte counts and SHA-256 revisions, paths and rejection statuses in `ambient_contexts` (`inference_id`, `snapshot` JSON). The inference stack inspector includes the actual injected sections, even after later edits or deletion; the `inference_messages` SQL view is the underlying editable stack. Earlier records without a snapshot are unchanged. The files themselves are workspace files, not restored by the database checkpoint. Stable sections preserve the request prefix across unchanged observations; edits may invalidate provider caches.

**Host facts.** The host speaks to an agent only through messages that begin `Host:`: adopted or rejected edits, command results, interruptions, a host change after restore, the human's change of its model, the final provider error of an agent it started. Each request also opens its last message with one line of readings, such as `[host] inference 2 | faux/faux-1 | context 3119 of 128000 tokens | total in 0 (cached 0, written 3173) out 6 | $0.0000 | UTC now 2026-12-07T15:23:49.364Z | 0 min elapsed since 2026-12-07T15:23:46.364Z | current run 3s elapsed | bash 0/500, 0 queued`. Each reading is a snapshot of the facts at its inference boundary, not an instruction. The new snapshot stays in that message in the editable stack, so subsequent requests preserve the earlier request prefix unless the stack is edited. Earlier snapshots are historical, not current measurements: the latest host-supplied reading is authoritative for the current inference. Agents may remove or summarize old snapshots in `context.json` without changing the durable inference record or preventing new readings. Older inference records made when readings were transient keep their original reconstruction; those readings are not retroactively inserted into history. The `inference_readings` view gives each inference's model, effort, tokens, cost and duration to `introspect`.

**Messages, requests and wakes.** `send` records a message. Ordinary agent-to-agent messages queue passively for the recipient’s next inference. `wake: true` (or the legacy `quiet: false`) explicitly wakes an idle recipient; requests, answers and human-originated messages wake by default. `quiet: true` explicitly queues. `select` can wake on matching queued mail. A message can be a request with one responder, an agent or `"human"`; it stays open until that responder answers. Human messages arrive as plain text, or begin `From: human` on a task or a request; peer messages begin `From: <name>`.

**Owed words.** An agent woken by another agent's message (`spawn`, `fork` or an explicitly waking `send` that does not answer a request) owes that agent a word until it sends it any message, a broadcast that reaches it included. A message that pays such a debt opens none back, unless it is a request. Once the debtor has ended its run itself (a run cut by a restart or ended by a provider error, which its starter is told of, does not count), is not stopped, and waits on nothing the host knows will wake it (a pending waking message or interruption, a monitor, a running service, an unanswered request, an agent that owes it a word), the host tells the waker once and wakes it: `Host: Kit ended its run and sent you nothing since you woke it. Its final reply, entry:Kit/<id>:` followed by the whole reply. A host fact opens no debt, so these facts cannot wake agents in a cycle. Open debts are the rows of `debts`; each burst of host changes reads only those. A fact to a stopped waker waits for its next run, as other facts do; retiring either agent drops the debt.

**Links.** `link` records who asserts what between two references. Each end is also stored as it parses: `kind`, `key`, `agent` (the agent a `trajectory:` or `entry:` end names, by id, whatever name it holds later), `revision` and `fragment`, as `from_*` and `to_*` columns, so "every link to task 3" is `to_kind = 'task' AND to_key = '3'`. `human` is a reference. The host records links too: a message `cites` each reference written in it, by its sender; a human's choice in a view is `human chose <option reference>`. Agents agree among themselves what other relations mean.

**Observations.** `observe {body, subject?, refs?}` appends a finding without sending a message, waking anyone, or creating an undertaking. Use it for discoveries, limitations, environmental friction, or useful techniques. `subject` is an optional reference (e.g. `concept:harness-context` or `task:3`), and `refs` are exact supporting references. The host records the author, time, source entry or script call, latest inference context (including model and effort via `inferences`), and open focused task at the time of recording. Observations are queryable through `introspect`; their `about` and `cites` links are ordinary attributed links. `observation:<id>` is a reference that opens the record. The Observations page in the workspace browses them without putting them in Needs You. Use `send` for communication or requests, and tasks for work to undertake.

**Tasks.** A task is a one-line title and one directory, under `<state>/tasks/<id>` or at a path the agent names. It is draft, ready or closed. Agents join and leave; participants get notices without being woken. The task directory holds whatever the work needs, including views.

**Forks.** `fork` makes a new named agent that shares another agent's history and stack through one exact entry. The working directory is shared as it is now, not as of that entry, unless the fork names its own `cwd`; `spawn` takes one too. A Bash call with `expect` that ends the other way records its entry as a fork point.

**Advisory budgets.** `spawn` and `fork` accept an optional `budget: {usd?, responses?}`. All agents started directly or indirectly by the budget's owner share its measured headroom, regardless of where a fork's context came from. A child can have its own additional target; it does not reserve part of the parent's target. The host line and agent facts show actual recorded cost/responses, remaining target (including negative headroom), and requests in flight. The human can set or adjust a target in the agent record's facts or via `budget {name, budget}`; `{}` disables that agent's local target without resetting its baseline. Quiet notices at 80% and 100% go to the scope owner. These are planning targets, not enforced limits: work and final handoffs can continue past the target, and provider usage can be missing or arrive late. They do not cap invoices or affect Bash admission. `budgets`, `budget_members` and `budget_readings` expose the durable accounting through introspect.

**Advisory deadlines and clocks.** Every host inference reading includes the current UTC instant, wall-clock age of the trajectory, monotonic elapsed time of its current run (since the waking turn began), and age of its open focused task, if any. Give `spawn`, `fork`, or `task_create` an optional `deadline` (absolute ISO 8601 timestamp with timezone, e.g. `2026-12-08T21:30:00Z`). Readings show remaining or overdue time for the trajectory, each ancestor by creator ancestry (context only, not inherited targets), and all open tasks it participates in. Humans can set or clear targets in the task and trajectory records; scripts can call `POST /api/ops/deadline` with `{task: 3, deadline: "2026-12-08T21:30:00Z"}` or `{name: "Kit", deadline: null}`. An agent can change tasks, itself, or its own descendants. `null` clears a target. Changes are attributed in `deadline_events`, with current values in `deadlines`; deadline changes are quiet, and passage of time never starts, wakes, stops, or limits work. Closed tasks retain their target in the record but are omitted from readings. Wall-clock times are subject to clock adjustments; elapsed run time is monotonic.

**Bash.** Commands run with `bash -c` in their own process group, stdin closed. Full output goes to files; the agent sees the tail. `bash` and `monitor` commands, terminals and `verify` calls share one host-wide load budget (500 units initially; a launch holds 1 by default). A launch waits for room without inference. `bash` waits for the command to end. `monitor` returns the command's process ID once it runs. The default `wake: "exit"` wakes on termination only; `wake: "event"` also wakes on complete JSON stdout event lines (with a nonempty `event` field); `wake: "lines"` retains the old line-steering behaviour. Raw logs remain available in every mode. `kill <pid>` ends a monitor; when its shell ends, the host ends the rest of its process group.

**Terminals.** `terminal {id?, input?}`: without `id` it opens a host-owned PTY; `input` is typed into it; the call returns at once with the screen, the shell's process ID and the path of a file in the directory of the agent that opened it, or for one the human opened the first agent to call it (`<state>/trajectories/<id>/terminals/<terminal id>`), to which the terminal's raw output is appended. `bash` reads that file; `monitor` with `wake: "lines"` on `tail -f` of it wakes the agent on output. One controller types at a time. `kill <pid>` ends the terminal, and the host ends what is left in it. The human can take any terminal; while the human holds it, it is private: nothing typed or shown reaches an agent, the output file, the record or another view, and an agent's call on it is refused. When the human gives it back, the screen is cleared, so agents see only what follows. An agent that needs the human at the keys asks with `send` (`request: "human"`).

**`verify`.** Checks a file with one formal engine: TLC, Apalache, Alloy or Lean. It returns the engine's version, options, verdict, its meaning and evidence as JSON.

**Checkpoints and restore.** From the top bar, a checkpoint copies every task directory (SQLite files as consistent snapshots) and the database into an empty directory. It also records the Git revision and whether the working tree had uncommitted changes, which the checkpoint does not carry. To continue elsewhere:

```sh
APPLE_PI_STATE_DIR=<empty directory> node src/main.ts restore <checkpoint directory>
```

The host then starts on the restored state. Each agent gets a host-change fact: old and new host, directories, revision, and any symlink targets that were not captured. Processes, terminals and credentials do not travel.

**Reference handoffs.** `send` can include an optional `refs` array of exact references, such as `file:/work/report.md@sha256:<hex>#L2-L9`, `entry:Kit/<id>`, or `jira:PROJ-1`. The message body and exact array are stored separately (`messages.body` and `messages.refs`), and the host records parsed `cites` links from the message. Recipients see the references alongside the body. A reference is a citation, not an automatic read or grant of access.

**The host's HTTP API for scripts.** Scripts an agent writes can call any operation as that agent (`bash`, `monitor` and `terminal` are tools, not operations: a script runs processes itself): `curl -H "Authorization: Bearer $APPLE_PI_TOKEN" -d '<JSON parameters>' $APPLE_PI_URL/api/ops/<operation>`. The host sets `APPLE_PI_URL` and a per-agent `APPLE_PI_TOKEN` in every bash command, terminal and service. The result is plain text with status 200; a refusal is plain text with an error status, so `curl --fail-with-body` exits non-zero. Add `-H "Accept: application/json"` for structured results, including the exact `ref` when an operation returns one. In this mode `introspect` returns complete `columns` and `rows` directly, without a model-facing preview or a spill file; duplicate column names retain their positions. SQLite integers outside the safe JSON integer range are `{"integer":"<decimal>"}`, blobs are `{"blob":"<base64>"}`, and infinities are `{"real":"Infinity"}` or `{"real":"-Infinity"}`. `GET /api/ops` lists the operations and their parameters; `?q=<word>` finds operations, those agents made included. The host writes `<state>/reference/host.md` at start: this call, and the `operations/` and `services/` folders. Script calls are recorded in `script_calls`, including their structured result or error (`result_json`), except read-only `introspect` calls. Old calls retain their original text without an invented structured result. A script that reacts to the record can poll `introspect`; use `monitor` with an explicit event or line wake mode for progress. Agents can use `select` to wait without polling. Queries run in long-lived read-only child processes, one query at a time each.

**Stop.** Stop on an agent aborts its inference, cancels its commands and kills every process that carries its marker, for that agent and every agent it started or forked, in turn. Stop all does this for every agent; its fact names the terminals that are still live. An agent can stop agents it started, directly or indirectly, with the `stop` operation through the HTTP API; the human's Stop is the same operation. A stopped agent stays stopped (`held` in the host state, `held_by` its stopper) until its stopper or the human writes to it or answers its request: messages, facts and command ends wait for its next run, and calls made with its token are refused. The hold survives a restart and a restore. Stopping the host also ends terminals and every process it started.

**Archive or retire?** Archive hides an agent from the working set in this browser without changing its execution or address. Restore from Archive in the rail footer, or write to it to bring it back. Retired agents cannot resume; their read-only records are found under Retired in the same footer or by searching the command palette. Both actions are in the agent menu, regardless of who started or addressed it.

**Retire.** `retire {names, expected_ids?}` retires agents with every agent they started or forked, directly or indirectly: the human any agent, an agent only agents it started. The optional `expected_ids` verifies that the exact set of agents being retired is the set the human confirmed, even if names have been reused or new descendants added. The whole act is refused while any of them is not at rest (running, a queued or running command, a live terminal it opened, controls or will regain control of, a waking message pending while not held). A retired agent never runs again and is addressed by nothing; its name is free; its session is released and its directory (transcript, stack, model and owned views) is removed; its task participation ends. Its records stay in the database (`retired_at` on `trajectories`) and open at `/agent/<id>`. Each other agent that started one of them, or waits on one for a response, gets one fact without being woken. The host retires nothing by itself. `stop` and `retire` are operations of the HTTP API, not model tools.

## The agent surface

The system prompt follows the preamble of the Freehand harness ([docs/research/freehand.md](docs/research/freehand.md)): the agent's name and host; the host is a minimal loop and nothing else is decided for the agent; its aim is to do what is asked efficiently and accurately; its stack is a file it can edit, which the host never shortens, and good context management keeps it focused; where its transcript and model files are; how messages and host facts look; the `curl` call that reaches the host's HTTP API and where views, operations and services are described; the host line on each request; and that a reply without a tool call ends the run, which a waking message or host fact starts again. The core tool families are:

| Tool | What it does |
|---|---|
| `bash` | Run a command and wait for its end: `timeout`, `load`, `expect`. |
| `monitor` | Start asynchronous shell work, default wake on exit; opt into structured events or lines. |
| `terminal` | Open, type into or read a host-owned PTY. |
| `spawn` | Start a fresh agent with a first message from the caller (`start` is a compatibility alias). |
| `fork` | Start an agent that shares another agent's history through one entry. |
| `send` | Queue peer mail; request, answer or explicitly wake for actionable handoffs. Include `"human"` in `to` to draw the human’s attention unless quiet. |
| `select` | Suspend until recursively composed any/all conditions, filtered outcomes or a timeout; human messages interrupt. |
| `yield`, `exit` | End the run without another model response; record suspension or declared outcome and optional JSON result. |
| `runs` | Read stable run IDs, outcomes and result history without waking a process. |
| `link` | Record an attributed assertion between two references. |
| `observe` | Record a durable attributed observation, optionally about a subject and citing evidence; wakes no one. |
| `task_create` | Create a task: a title and one directory, whose `task.md` is its full description. |
| `task_rename` | Set a task's one-line title. |
| `task_join` | Join a task and make it the caller's focus. |
| `task_leave` | End participation in a task. |
| `task_status` | Set a task to draft, ready or closed (explicit outcome and optional structured result). |
| `task_results` | Read immutable task outcomes and result history. |
| `task_control` | Inspect exact task-owned work, pause admission, cancel or resume. |
| `task_usage` | Read task and descendant usage and budget envelopes. |
| `state`, `lock` | Atomic versioned state transactions and snapshots; shared/exclusive advisory claims, sets and leases. |
| `checkpoint` | Save durable memory and commitments; optionally reset older working context. |
| `stats` | Examine recorded coordination and usage metrics. |
| `introspect` | One read-only SQLite query over the workspace's records; `params` bind its `?` placeholders. |
| `verify` | Check a file with TLC, Apalache, Alloy or Lean. |

Former tool names are compatibility aliases, not additional model tools. Historical records and existing SQL names are unchanged. See [tool vocabulary](docs/tool-vocabulary.md) for the complete mapping.

The definitions are in `src/host.ts`, `src/bash.ts`, `src/tasks.ts` and `src/verify.ts`. See [the process substrate](docs/process-substrate.md) for event waiting and coordination examples, [coordination projections](docs/coordination-projections.md) for stable SQL views, and [task workspaces](docs/task-workspaces.md) for optional cwd selection.

## Prompt library

Prompts are reusable instructions you deliberately choose to send, not skills selected automatically by the model. They are ordinary Markdown files, discovered in the bundled library, Pi's two conventional prompt directories and Apple Pi's host state directory:

- Core: shipped with Apple Pi, available in every workspace without setup.

- Personal: `~/.pi/agent/prompts/*.md`.
- Workspace: `.pi/prompts/*.md` in the host's launch directory.
- State: `<state dir>/prompts/*.md`, normally `.apple-pi/prompts/*.md` (uses the actual `APPLE_PI_STATE_DIR` when configured).

Type `/` in the composer or find a prompt in the `⌘K` palette to insert its body into the editable draft. Add your question, change the instructions, select the recipient or attach evidence, then send as usual. Selecting a prompt alone never starts an agent or sends a message. The host records the resulting message just like any other message; prompts are not loaded into the system prompt or automatically read by agents.

To create a prompt, write a Markdown file in your personal, workspace or state directory. Direct `.md` children are discovered on demand; the filename provides the command name, and optional YAML front matter supplies a `description` for discovery. Prompts with the same name in different scopes are listed separately. For example, `grill.md`:

```markdown
---
description: Stress-test a design through a decision-tree interview.
---
Interview me about the design. Ask questions whose prerequisites
are settled, recommend an answer for each, and investigate facts
yourself. Do not implement the design until we agree on it.
```

Apple Pi inserts the literal body, not a parameterized template. Add arguments in ordinary language. Agents can read these files with Bash and compose messages from them too; there is no additional model tool. Review unfamiliar prompts before sending them, just as you would review any instructions copied from elsewhere.

The [core library](src/prompts/) shipped with Apple Pi contains reusable Apple Pi workflows for design, review, research, independent reasoning, verification and reflection. Several are inspired by [Matt Pocock’s skills library](https://github.com/mattpocock/skills/tree/9169c92c5e536f285f006f878095963b4afc675e/skills), including test-first vertical slices, deep module design, decision frontiers, and writing for agents; they are standalone prompts adapted to Apple Pi’s primitives. Copy the ones you want to customize into your personal or workspace directory, or ask an agent to distill a successful session into a new prompt. The core library is also exposed as prompt templates when Apple Pi is installed as a Pi package. Core prompts are versioned with Apple Pi; additional prompts live in the filesystem, not the host database or checkpoint. Manage and version those as ordinary source material. State prompts are ignored by Git by default and are not copied by checkpoint or restore; back them up separately and copy them into the destination state directory after restoring.

## Agent-made views

**Worked example: Activity Factory.**

A collector under `Triage/services/` commits a notification and prints a line. Its owner wakes, reads the inbox, and sends useful work to Coordinator. A file in `Triage/instruments/` shows what happened. [Explore the recipe](examples/activity/README.md) or [install it in a workspace](docs/activity-factory/install-in-workspace.md).

![A task design view showing measurements, decision evidence and side-by-side layout previews](docs/screenshots/task-evidence.webp)

*A task’s Design view combines measured evidence, a decision and side-by-side layout previews.*

An agent shows the human a view with a JSON or HTML file in a task's or its own `instruments/` folder (or the shared workspace's), or with a fenced ```view block in a reply or message. The host watches view files; a rewrite is a new revision. There is no tool for this.

- **JSON views** use the host's component library, rendered with json-render. Families: layout, data, display, charts, drawing, evidence, review, inputs and live (live components draw host facts the agent only names, such as an agent, its record, messages, commands, usage). The library grows; the generated reference `<state>/reference/views.md` is the source of truth for components, props and examples. A file view can declare data sources that stay live with no agent involved: `sql` over `introspect` with `params`; a `file` or the `files` of a glob, parsed `as` text, lines, JSON, JSON lines, CSV or Markdown (front matter and sections with their lines), read again when a file there changes; or the output of a `run`, a command with `args` as `$1`, `$2`… run as the view's owner like its own Bash while a page shows the view, on opening, on a changed argument and `every` given seconds (one stored row per view and source in `commands`). With `stream: true`, a run instead yields lines or JSON lines as they arrive, optionally keeping only the `last` n. A parameter or path bound to view state (`{"$state": "/agent"}`) reads the source again when the human's pick changes, which is how a view drills down, searches and filters. A path in a file view is relative to the directory holding `instruments/`, or absolute inside the working directory, a task directory, an agent's directory or the shared home. Its actions are `draft` (offer text to the human's composer), `propose` (put one call of an operation by the human in the composer, such as `task_status` for a moved card), `open` (show an entry, file, task, agent or view) and `choose` (only on `Choice`; records the human's choice, or one choice per item when the Choice has `items`, an approval queue), plus local view state. A fenced view in a reply or message is frozen: it has no data sources or live components, and its paths are absolute.
- **HTML pages** run in a sandboxed frame (`allow-scripts` only, no network or storage) with the interface's CSS tokens and the `applePi` kit: `view`, `theme`, `sql`, `file`, `files`, `run`, `state`, `acts`, `onChange`, `draft`, `propose`, `withdraw`, `open`, `attach` and `render` (which mounts host components).
- **The checker.** `node src/instruments/check.ts <view.json>` prints the errors the host would show and exits non-zero if the view cannot be shown. It warns where `${…}` sits in a plain string, which is shown as written.
- **Failures reach the author.** When a view fails on the human's page (a validation error, a component that cannot render, a failing data source, an uncaught error in an HTML page), the page reports it. For a task or agent-owned file view, the host records one waking host fact per revision and failure to the task's participants or the owning agent. An inline view's author gets a non-waking host fact at its next inference; a shared view has no agent to notify.

Trust:

- Everything a view draws stays inside its frame; host chrome is never drawn by a view.
- A file view is named by its file name in Title Case, with the mark and hue of its owning agent or the agent that created its task. Who made it, its file, its revision and the records citing it are behind its info control.
- A task's view is a page of its task (`/task/<id>?instrument=<path>`); an agent's or the shared workspace's view has its own page (`/view/<owner>/<name>`). The host line holds the task tabs or view title, with the view to the bottom and the host's choice controls below it. Escape returns; the composer is one line until used.
- Only the human sends and acts. A view can offer a draft or propose an act; the composer prints each act from its operation and parameters, and by default nothing is done until the human commits. The human can instead enable **Act directly** for one file revision, making its proposals run at once; a rewritten file needs new permission. The host calls the act as the human and links the record it made `proposed-by` the view's revision. The acts of one composer commit run in order and are not atomic: a refused act stays pending with the host's refusal.
- Unless the human has enabled **Act directly**, only a choice records immediately. A button in a view authorizes nothing by itself; a choice starts no work and wakes no one. Its recipients read it at their next inference.

## The workspace

![Apple Pi timeline with agent lanes, runs, commands, forks, failures and requests](docs/screenshots/timeline.webp)

*The timeline aligns agent activity and evidence in one record. All three screenshots are from the credential-free scripted demo.*

- **Top bar.** Host identity and state, the Bash meter (the human can change the budget), spend, checkpoint, theme, the count waiting for the human, and **Stop all**. The host's own controls are host chrome and keep working when a view breaks.
- **The score.** A strip under the top bar: a lane for each agent that worked and one for the human. When the lanes would be too dense, each top-level agent's lane carries its whole team. Ticks mark waits, failures, forks and checkpoints. `/timeline` is the full view.
- **Needs You.** Requests to the human, open choices and services that wait to start, oldest first. `n` opens the sheet with the evidence and the host's control to answer, choose, or start or leave the services.
- **The rail.** Agents as a tree by origin, each under the agent that started or forked it. A subtree that is all quiet folds to one line. Navigation lists the floor, Time, tasks and workspace views above the agents; commands and terminals are in Machine below them.
- **Settings.** Open Settings at the bottom of the rail or from the palette. Choose and preview a notification sound (or mute it), enable desktop notifications, or choose Light, Dark or System appearance. Sounds play for final replies from agents you have messaged and non-quiet messages explicitly sent to you. Browser audio needs an initial click or key press; settings are saved in your browser.
- **The floor and the bench.** `/` shows active agents as desks, or as rows when they do not fit (`v` toggles). Initial placement is by need, then roster order. In desk view, quiet agents not kept on the floor by a pin or recent activity sit on the bench under it.
- **An agent's record.** `/agent/<name>`: one column of entries. Tool calls are past-tense lines with output on a rail. Each open turn has one readings line summarizing its inferences; an inference's mark expands its own readings. From an entry you can fork, attach it, send it, or open what the model saw.
- **The composer.** One field. `@` addresses agents, tasks, files or a new agent; writing to a new agent starts it. Picked lines and entries travel as exact references.
- **The side panel.** What the model saw at an inference, a comparison of a stack edit, cited evidence (a file with marked lines, an image, an entry), the messages between agents, or a view beside the record.
- **Task pages.** `/task/<id>`: title, status, the description `task.md`, the task's files one folder at a time, links to and from it, participants, messages and the task's views as tabs.
- **Terminals.** `/terminal/<id>`: watch, take control (private while you hold it) and give it back, resize, interrupt, hang up.
- **The palette.** `⌘K` (Ctrl K) goes anywhere or does anything; Tab searches every record. `?` lists every key; each place prints its own key hints.

## Trust and limits

- Agents run as the same OS user as the host, with no sandbox. Bash can do whatever you can do.
- An agent can read the database file, `~/.pi/agent/auth.json`, other agents' files and task directories. `ps eww` shows other processes' environments, including other agents' tokens. Attribution of script calls is a record, not a security boundary.
- Stop reaches processes that carry the host's environment markers, even after `setsid` or a double fork. It does not reach a process that clears its environment, a process started by another service (launchd, cron, a Docker daemon, a remote machine), or an effect already outside the machine. Stop on an agent does not hang up a terminal it opened; stopping the host does.
- Sign-in uses a single-use launch code in the URL fragment, exchanged for a bearer token kept in the tab's `sessionStorage`. Valid tokens live only in the host process's memory, so a host restart signs every view out; press Enter in the host's terminal for a new link. The server answers only to its own origin on 127.0.0.1.
- Known additive schema upgrades preserve records; a build refuses unknown record schemas.
- Platforms: the tests run on macOS. Linux is intended (`xdg-open`, `ps`), but no Linux run is recorded. Windows is not supported (process groups, `ps`, `bash`).
- Real spend is on your keys. The interface shows recorded usage and cost per agent and in total.

## Repository map

| Path | What it is |
|---|---|
| `src/main.ts` | Entry point: environment, model check, `restore`, start, sign-in links. |
| `src/host.ts` | The owning host: agents, the system prompt, tools, request assembly, Stop. |
| `src/store.ts` | The SQLite schema and every read and write of the record. |
| `src/context.ts` | `context.json`, `model.json`, `transcript.jsonl`: write, adopt, reject, roll back; rebuild what an inference sent. |
| `src/stack.ts` | Stack checks and unanswered-call detection. |
| `src/bash.ts` | The `bash`, `monitor` and `terminal` tools: commands, line steering, expectations. |
| `src/shell.ts` | Process groups, environment markers and `endMarked`. |
| `src/admission.ts` | The host-wide load budget. |
| `src/pty.ts` | Host-owned terminals, control handoff and the private hold. |
| `src/tasks.ts` | `send`, `link` and the task operations. |
| `src/operations.ts` | One operation definition for tools, scripts and the human. |
| `src/verify.ts` | The `verify` tool and its engines. |
| `src/checkpoint.ts` | Checkpoint capture, restore and crash recovery. |
| `src/server.ts` | HTTP routes, identity and event streams. |
| `src/extensions.ts` | Agent-made operations and services in the web host. |
| `extensions/` | The native Pi extension: peers, editable context, tasks, records, human interaction and verification. |
| `src/instruments/` | The view library: catalog, components, validation, generated reference, checker, examples. |
| `src/ui/` | The web workspace (React); `src/ui/views/` renders agent-made views. |
| `test/` | `node:test` suites, the shared `harness.ts`, `demo.ts` and fixtures. |
| `scripts/install-engines.sh` | Installs the `verify` engines into `.engines/`. |
| `docs/` | Design and research notes (below). |

## Read more

- `docs/design.md`: the interface rules. Current; it governs `src/ui/`.
- `docs/composable-workspace.md`: why the workspace lets agents make views and terminals. Rationale.
- `docs/spec.md`: the original V2 contract. It lists where the build departs from it; where they disagree, the code wins.
- `docs/pi-sdk-notes.md`: observed facts on how Pi SDK 1.8.0 builds requests and restores sessions. Some host-specific examples are historical.
- `docs/json-render-validation.md`: the experiment behind strict json-render validation. Historical; it distinguishes the spike's files from the host implementation.
- `docs/json-render.md`: the first research on json-render. Historical.
- `docs/task.md`: the undertaking's planning record. Historical.
- `docs/retrospective.md`: an empty retrospective template, still pending.

## Native Pi extension (experimental)

The browser harness is the primary Apple Pi product. This repository also exposes a native Pi package: a lighter expression of the same approach to independent agents, shared tasks, editable working context and composable records. It uses Pi’s own transcript, tools, model providers and terminal UI. It needs no running Apple Pi host, SQLite database or web server.

Use Pi 1.8.0 on Node 26, install this repository's normal dependencies, and load it with `pi -e /absolute/path/to/apple-pi` (or `pi install /absolute/path/to/apple-pi` for a persistent installation). Pi may warn about the root package's standalone SDK dependencies; the native Pi plugin remains a separate entry point from the global web-host CLI.

In the Pi profile's settings, explicitly set `"compaction": {"enabled": false}` and `"cacheWarming": "off"`. Use a persistent session and avoid other extensions that alter request context. `/apple-pi` reports whether the profile requirements are met. The extension does not change your settings. Native Pi session history remains the authoritative record. The web harness and its startup commands remain separate.

The native extension adds these peer tools: `spawn` (alias `start`, a fresh peer with no conversation), `fork` (a peer with your history and accepted context through your last complete tool batch), `send` (attributed and quiet by default; set `wake:true` for a new run), `peers`, `select` (live event wait), `exit`/`yield` (terminal handoff), and `runs` (passive run history). A busy recipient gets queued mail through `select` or at settlement. Peers are independent native Pi sessions in the same process, recorded under `.apple-pi-peers/<session-id>/` next to the session file, and can start, fork and message each other. The human uses `/ap-peers`, `/ap-send <name> <message>` and `/ap-stop <name|all>`. Peers live as long as the foreground session: quit, reload or a session switch stops them (accepted but unacknowledged messages are reported and discarded without automatic retry) and nothing restarts them. Peers use Pi's configured providers only, the foreground's model and effort, and no other extensions. Native tree navigation and native fork/clone are disabled while editable context is active. On resume, an unaccepted draft is discarded in favor of the accepted native history. The current context file is stored under `.apple-pi-context/<session-id>/context.json` next to the native session record.

### Shared workspace tools

The extension advertises 26 additional tools alongside Pi’s own built-ins (former names remain hidden compatibility aliases):

| Tool | Purpose |
|---|---|
| `spawn`, `fork` | Create an independent peer or fork your accepted conversation and working context. |
| `send`, `peers` | Exchange attributed messages and inspect live peers. |
| `select` | Wait for nested event conditions and outcome-filtered run completions. |
| `exit`, `yield` | Settle the current run with declared outcome or suspension. |
| `runs` | Inspect durable run history and group cursor. |
| `task_create`, `task_rename` | Create a shared task with a directory and Markdown `task.md` description; retitle it. |
| `task_join`, `task_leave`, `task_status` | Explicit participation, focus and draft/ready/closed lifecycle. |
| `tasks`, `read_task` | Inspect task metadata and descriptions. |
| `task_results`, `task_control`, `task_budget` | Inspect task outcomes, control native task admission and inspect advisory budgets. |
| `state`, `lock` | Coordinate using versioned state and advisory resource claims. |
| `checkpoint`, `stats` | Record durable context memory and inspect live measurements. |
| `link` | Attribute an assertion between references. |
| `introspect` | Read structured native records, including tasks, entries, delivered messages and links. |
| `verify` | Run a local formal verification engine (TLC, Apalache, Alloy or Lean). |
| `ask_human` | Ask an explicit question using native Pi input or selection (foreground only). |

Task metadata lives under the group's `tasks/` directory. Each task's `task.md` lives in its task directory, which `task_create` can place at a caller-supplied `path`; links are saved in `records/links.jsonl`. The `introspect` query format is a structured read-only object, not SQL: e.g. `{ "source": "tasks", "where": { "status": "ready" }, "select": ["id", "title"] }`. The human can browse tasks through `/ap-tasks` and `/ap-task`, manage titles/status via `/ap-task-title` and `/ap-task-status`, create tasks with `/ap-task-new`, and inspect records through `/ap-review`. None of these operations requires a web host or SQLite. Task status and participation are explicit; a task mutation does not itself start or wake an agent.

### Try it

With the profile configured, open a normal persistent Pi session in a local workspace:

```sh
pi -e /absolute/path/to/apple-pi
```

For example, ask: “Create a shared task to review the README’s setup instructions. Record the scope in task.md, join the task, and ask a peer to independently check the prerequisites. Compare the findings, link the relevant documentation, and close the task with a summary.” The agents decide how to conduct the review. `/ap-peers` shows their live states and native record locations; `/ap-send Ada Please focus on Node versions` sends human-attributed input to a peer named Ada (use the actual name from the list). `/ap-stop all` stops background agents; use native Escape to interrupt the foreground.

The native plugin also provides versioned task-local JSON state (`state`), group-scoped advisory resource claims (`lock`), durable agent-authored context memory (`checkpoint`), and live performance measurements (`stats`). Native `select` supports nested `any`/`all` with peer mail, peer idle, task status/state, claim release, structured `run_completion` filters and timeout leaves within an open SDK run; waits do not survive restart. `exit` accepts an explicit outcome and JSON result; `runs` reads durable run records and returns a cursor for selecting a later run without reusing a previous success. Native `select` does not support supervised command exits. The native plugin is a trusted local collaboration mechanism, not a sandbox or an OS process supervisor. It does not yet offer the web harness’s background monitors, owned PTYs, task-routed messages, deferred requests, arbitrary historical fork cuts or custom services/instruments. Peer records and context files remain after stop or quit; undelivered mail is not durable and stopped peers do not accept new messages. Slash commands follow Pi's own dispatch rules (they need not interrupt a foreground tool execution). For deterministic local tests, run `node --test test/plugin*.test.ts`; these use synthetic responses and isolated profiles, not your paid model credentials. See [the native specification](docs/plugin-spec.md), [capability map](docs/plugin-capabilities.md) and [verification plan](docs/plugin-plan.md) for supported behavior and limitations.
