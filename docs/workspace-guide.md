# Apple Pi workspace guide

Detailed installation, operation, vocabulary and reference map for Apple Pi. For the motivation and overview, see the [README](../README.md).

## Run it

### Choose your edition

| If you want to… | Start here |
|---|---|
| Explore the workspace without provider credentials | [Scripted browser demo](#scripted-demo-no-credentials) |
| Work with agents in the browser | [Global CLI](#global-cli-bun-or-npm) (primary product) or [Source checkout](#source-checkout) |
| Package the browser host differently | [Standalone executable and desktop](#standalone-executable-and-desktop) (experimental) |
| Extend your existing Pi terminal session | [Native Pi extension](#native-pi-extension-experimental) (experimental, independent of the browser host) |

For version-specific options and troubleshooting see the [CLI reference](cli-reference.md). For what to learn next, use the [documentation map](#read-more).

### Common prerequisites and trust

- Browser host: Node 26 or newer (tested on macOS with Node 26.7), Bash and a browser. Linux is intended but not verified; Windows is unsupported. Bun installation does not require you to use Bun as the host runtime.
- For real model runs, configure a usable model and credentials in Pi or set the appropriate provider environment key. Apple Pi reads Pi’s configured default provider, model and thinking level; `APPLE_PI_MODEL` can override the configured model. See [configuration and authentication](cli-reference.md) for model resolution, fallback and startup refusals. The scripted demo needs no provider credentials.
- The native Pi extension instead requires Pi 1.8.0, a persistent session and the [profile settings below](#native-pi-extension-experimental).
- **Trusted local code, not a sandbox.** Agents run as your OS user and can read and modify your files, use credentials and launch processes. Use a disposable workspace for exploration; changing directories does not isolate access. Real model runs and subscription overages can cost money. Stop cannot undo external effects. See [Trust and limits](#trust-and-limits).

### Scripted demo (no credentials)

From a source checkout:

```sh runnable
npm install
npm run demo
```

Open the printed sign-in URL in your browser. The demo uses synthetic model responses and isolated temporary state and work directories. Watch agents appear on the floor, then open the scripted task **Choose a board layout** from the task rail to see its description and participants. Open an agent record to follow its messages, commands and evidence. The demo seeds more activity over several minutes; you need not wait for `ready` to explore the first visible records. Press Enter in the demo terminal for a fresh sign-in link; Ctrl-C ends the demo. This verifies the local interface, not a real provider login or inference.

### Global CLI (Bun or npm)

Install from the Git repository with Node 26 available on PATH. Choose **one** installer:

```sh runnable
bun install -g --trust github:z3z1ma/apple-pi
```

Or with npm:

```sh runnable
npm install -g --allow-scripts=apple-pi,esbuild,node-pty,protobufjs https://codeload.github.com/z3z1ma/apple-pi/tar.gz/main
```

Then launch from a fresh working directory (this does not reset your host):

```sh runnable
apple-pi --version
work=$(mktemp -d)
cd "$work"
apple-pi
```

The installed package defaults to Node. Bun >= 1.4.5 is an experimental backend, selected with `APPLE_PI_RUNTIME=bun apple-pi`. Install only reviewed packages and build dependencies; lifecycle scripts build the runtime and UI. See the [CLI reference](cli-reference.md) for installation details and alternate startup options. Once launched, follow [Your first assignment](#your-first-assignment).

### Standalone executable and desktop

From a source checkout with dependencies installed, run `bun run build:native` with Bun >= 1.4.5 to produce `dist/native/apple-pi` (standalone, embedded UI). See [native CLI](native-cli.md) for the smoke test. For macOS Tauri use `npm run build:desktop`; see [desktop build instructions](desktop.md). Both are experimental: the native backend passes startup, active SQLite introspection and PTY tests, but Bun 1.4.5 fails a closed-WAL read-only database regression. No production release is implied.

### Source checkout

From the repository, install dependencies and build:

```sh runnable
npm install
npm run build
repo="$PWD"
work=$(mktemp -d)
cd "$work"
node "$repo/src/main.ts"
```

Alternatively, `npm run start` builds and launches directly in the repository directory. The current directory is suggested for new agents in that view; existing agents keep their own directories. Use a disposable directory for the first assignment.

The host prints its hostname, pid, state directory, model and URL, then opens a sign-in link in your browser. Press Enter in that terminal for another sign-in link. Ctrl-C stops the host and its supervised work. If startup refuses the model, credentials or existing state, see the [CLI reference](cli-reference.md).

### Your first assignment

After launching the global CLI or source host with valid credentials:

1. Open the sign-in link. You should see the workspace floor with the host identity in the top bar. The selected startup model appears in the host terminal.
2. In the composer, type `@`, select **A new agent**, enter this prompt, then press **Start a new agent**: “Create a task called First result. Write a one-paragraph task description in task.md, join the task, and calculate 17 × 23 using a shell command. Record the result in a file inside the task directory, close the task with a summary, and tell me the result and where the file is.”
3. Open the agent record from the floor. Look for the shell command, the final reply containing `391`, and the task record **First result** with its artifact and closed status. These are separate evidence: a final reply alone does not prove a file was written or a task closed. The agent chooses how to do the work; if it asks for clarification, open **Needs You** and respond.
4. Use **Stop all** in the top bar to stop agents, then Ctrl-C in the host terminal to shut down. The record remains in the state directory for a later launch from any folder using this profile.

This is a real model assignment, not a deterministic test. The scripted demo above is the credential-free alternative.

### Claude subscription models

The Node distribution includes [pi-claude-bridge](https://github.com/elidickinson/pi-claude-bridge) (0.13.2). Sign in using `claude auth login`, then restart Apple Pi. When the local Claude Code authentication check succeeds, `claude-bridge/*` models appear alongside the other providers. To start directly with Claude, set `APPLE_PI_MODEL=claude-bridge/claude-opus-5-5`. No separate Pi OAuth login is needed.

The bridge uses Claude Code's existing authentication, and reads its configuration from `~/.pi/agent/claude-bridge.json`. Claude Code may retain session transcripts and run user-level hooks; these are outside Apple Pi's ordinary command record. Subscription usage is subject to plan limits and extra usage billing; the bridge's zero catalog prices are not a guarantee of zero charges. The compiled native and desktop distributions do not yet support this provider. Live inference and cache performance have not yet been validated.

### State and compatibility

By default `~/.apple-pi/` for your OS user holds the durable record (`workspace.db`), agent files, task directories, the model catalog and generated reference files. One live host owns a state directory at a time. Launching in another folder opens a new view on the same host; use `APPLE_PI_STATE_DIR` to select another profile. Known additive schema upgrades preserve records; unknown schemas are refused rather than inferred or downgraded. The [CLI reference](cli-reference.md) covers environment settings, remote access, the state layout, migration authority and exact startup commands.

Other commands:

- `npm run demo`: the [scripted demo](#scripted-demo-no-credentials). To regenerate the README screenshots, run `node scripts/capture-readme-screenshots.ts` (requires Chrome and `cwebp`).
- `npm test`: builds, then runs `node --test --test-timeout=300000 test/*.test.ts`. The browser tests need Google Chrome installed (Playwright uses the `chrome` channel). The `verify` tests skip each engine that is not installed.
- `npm run check`: `tsc`, type check only.
- `npm run quality`: source quality checks (types, lint, formatting, documentation and structural analysis). Run `npm run quality:all` for the complete gate. See [code quality](code-quality.md) for tools and optional pre-commit installation.
- `APPLE_PI_REAL_MODEL=provider/id[,provider/id...] node --test test/real.test.ts`: the opt-in test against real providers. It spends money on your keys. Each later model takes over the same agent, so stacks cross provider formats.
- `scripts/install-engines.sh`: installs TLC, Apalache, Alloy and Lean into `.engines/` for `verify`. It needs Java 17 or later.

## Concepts and lifecycle

**One owning host.** One process owns the database, agent sessions, supervised processes and the web server. Agents run concurrently inside it.

**A few terms.**

| Term | Meaning |
|---|---|
| Agent (trajectory) | A named independent participant with a stable identity and history; it may run many times. |
| Reasoning run | A sequence of inferences and tool calls from a wake to settlement or suspension. A later wake can start another run. |
| Inference | One provider request and response. The workspace records what was supplied, measurements and the outcome. |
| Command or terminal | OS work the host supervises, distinct from a reasoning run; background work may outlast the run that launched it. |
| Workspace | The shared host record and its files. One installation can cover many projects. A task can also have its own execution workspace. |
| Base directory (cwd) | Where an agent runs commands by default. It is not a sandbox. |
| Task | A durable coordination record and artifact directory, independent of an agent's current run. |
| View | A visual presentation of evidence, either a file or a frozen inline block; not the host's own controls. |

**Agents and their records.** The code calls an agent a *trajectory*. History is append-only; entries address stable agent IDs even when names are reused. Live agent names are unique without regard to case; references to names ignore case and a leading `@`. A settled agent may release its provider session; the host rebuilds it from the record when needed. A call interrupted by host restart is not automatically replayed. See [agent identity and owed words](host-reference.md#agent-identity-and-owed-words) for naming and lifecycle details.

**Every request is built from the record.** Before each inference the host materializes the working stack. The interface's “What the model saw” inspector reconstructs the recorded stack and injected context with revision/hash checks; it is not a saved provider wire request.

**The working stack is a file the agent can edit.** `context.json` is the editable working context; the durable history stays intact. `transcript.jsonl` receives each new entry (a fork’s file starts after its cut); the `transcript` SQL view includes the full inherited history. The host validates edits before the next inference, reporting adoption or rejection as a host fact. If a provider rejects the edited stack, the host can roll back to the last known-good version. `model.json` controls model and effort at the next turn, while `models.tsv` lists available models. An agent's `checkpoint` tool records durable memory and optionally replaces older context; this is not a portable host backup. See [context lifecycle](context-lifecycle.md) for file syntax, rejection and recovery.

**Directories on one host.** Opening the host from B does not move agents working in A, even if A and B are worktrees of the same repository. New agents default to the invoking session’s directory; the picker browses the host filesystem, not the browser machine. No repository is required. An agent’s `spawn` inherits its base; `fork` inherits the source base. Explicit relative overrides resolve against the caller. An opt-in task workspace overrides inheritance, not task artifact placement. Changing membership, using `cd` in a command or navigating another tab never changes that recorded base. A new agent terminal starts there; existing terminals keep their own shell state.

If A disappears, pending mail and history remain. Restore A at the recorded path and use **Retry directory**. A later wake can also proceed if the original folder returns. The host keeps the normalized absolute spelling of symlinks and checks the target directory’s device, inode and creation timestamp. If those change, verify the target first: retry accepts the folder now at that path, not a new path. This is a guard against mistakes, not isolation or a guarantee against concurrent filesystem changes. A legacy record without an identity binds on its first successful check.

| Effect | Scope on one running host |
| --- | --- |
| Stop all, Bash capacity and host totals | Across A and B, including shared service pause. Stop all leaves terminals live. Task limits follow task ownership, not directory. |
| History search, shared state, tasks and agent names | Shared across directories. Opening B does not create a separate record or namespace. |
| Codebase search, Git, prompts | Codebase uses the selected tree; Git uses its containing worktree. Project prompts follow the target directory; personal, bundled and state prompts remain available. No prompt runs automatically. |
| Operations and services | One host registry. B can call an eligible operation installed by A. Executables run in the installing home, not B. Eligible services may start without opening A; see [service startup and recovery](host-reference.md) for the human gates after a crash or restore. |
| Generated views | Agent, task and shared homes determine ownership, not the selected tree. File access can span active agent bases and task homes. Opening a trusted view can execute commands. |

**Tiny workspace context.** In each agent's recorded `cwd` (not its parent directories, Git root or host state directory), the optional `AGENTS.md` contains human-authored or human-approved foundational rules, and `INVARIANTS.md` contains collaborative, durable invariants agents can edit directly. The human layer takes precedence over the collaborative one. Each file has a strict 4 KiB (4096 UTF-8 byte) limit. Every inference reads both afresh; changes do not wake agents, and even an edited or forked `context.json` cannot remove these host-injected system sections. Missing files add nothing; oversized, invalid UTF-8, unreadable or non-regular files are excluded in full, with a rejection shown in the request (no truncation or fallback). Use atomic replacement when editing to avoid a partially written revision. These are ordinary shared files, not an authenticated author channel or a security boundary; agents need human approval to change `AGENTS.md`. The host records exactly the accepted bytes as text, byte counts and SHA-256 revisions, paths and rejection statuses in `ambient_contexts` (`inference_id`, `snapshot` JSON). The inference stack inspector includes the actual injected sections, even after later edits or deletion; the `inference_messages` SQL view is the underlying editable stack. Earlier records without a snapshot are unchanged. The files themselves are workspace files, not restored by the database checkpoint. Stable sections preserve the request prefix across unchanged observations; edits may invalidate provider caches.

**Host facts.** Messages beginning `Host:` report events such as tool results, interruptions and context edit decisions. The host line at each inference shows model, tokens, cost, clocks and admission measurements. Earlier readings are historical snapshots, not current measurements. See [context lifecycle](context-lifecycle.md) for durable readings and metrics. The `inference_readings` SQL view gives each inference’s model, effort, tokens, cost and duration; only the most recent host-supplied reading is authoritative for the current inference.

**Forks.** `fork` makes a new named agent that shares another agent's history and stack through one exact entry. The working directory is shared as it is now, not as of that entry, unless the fork names its own `cwd`; `spawn` takes one too. A Bash call with `expect` that ends the other way records its entry as a fork point. To keep the same agent instead, choose **Rewind to here** from a complete message’s menu in its own conversation. The later context is discarded and the agent resumes; the historical record and workspace effects remain.

**Messages, requests and wakes.** `send` records a message. Ordinary agent-to-agent messages queue passively for the recipient’s next inference. `wake: true` (or the legacy `quiet: false`) explicitly wakes an idle recipient; requests, answers and human-originated messages wake by default. `quiet: true` explicitly queues. `select` can wake on matching queued mail. A message can be a request with one responder, an agent or `"human"`; it stays open until that responder answers. Human messages arrive as plain text, or begin `From: human` on a task or a request; peer messages begin `From: <name>`.

**Structured elicitation and consultation.** Agents can ask a typed question rather than relying on prose replies. The question appears in **Needs You** with pick lists, ranked choices and other form controls. Task participants can independently consult on the alternatives, critique one another’s recommendations, and optionally review the human’s eventual decision without interrupting their ongoing work. See [structured elicitation and consultation](elicitation.md).

**Attentiveness.** A trajectory can opt into periodic idle wakes with `attentiveness`; the human can configure any trajectory. The browser host also notices sustained quiescence in ready, staffed tasks and can wake one eligible participant. These are factual reminders, not assignments or automatic task management. Explicit `select` waits, holds and admission controls take precedence. See [task quiescence](task-execution.md#task-quiescence).

**Owed words.** A waking assignment generally owes its sender a handoff. If an agent settles without sending one and has no known wake pending, the host can deliver its final reply to the waker. See [agent identity and owed words](host-reference.md#agent-identity-and-owed-words) for exact fallback conditions; do not rely on a final reply as a verified outcome.

**Run outcomes and waits.** `runs` reads history and a stable cursor. `select` waits on events, including filtered completion outcomes; an idle agent is not necessarily a successful agent. Capture a cursor before dispatching a new assignment to distinguish new results from older ones. See [process substrate](process-substrate.md) for examples, state revisions and advisory claims, including a first delegated task and cursor-filtered handoff.

**Links.** `link` records an attributed assertion between exact references.

**Observations.** `observe` records a finding and optional subject/evidence without waking anyone or creating work. `send` carries communications and requests. `introspect` reads recorded facts; use the [coordination projections](coordination-projections.md) for stable SQL views rather than depending on internal storage tables. References are citations, not access grants.

**Tasks.** A task has a title, description in `task.md`, artifacts, status (draft, ready, blocked or closed), and participants. Membership and focus differ from execution ownership: the owner is fixed when a run is admitted, and its commands retain that owner even after the agent changes focus. Blocking records a reason and optional references without changing execution admission; closing records logical completion and releases task membership and focus with quiet notices, without stopping active work; pausing or cancelling controls exact task-owned execution and does not close it. See [task lifecycle and membership operations](task-execution.md#task-lifecycle-and-membership-operations) for task mutations, [task execution controls](task-execution.md) before coordinating cancellation, [task workspaces](task-workspaces.md) for optional cwd selection, and [task accounting](task-accounting.md) for direct/subtree usage and enforced admission limits.

**Advisory budgets and deadlines.** Agent ancestry budgets (`usd`, `responses`) and absolute deadlines are planning targets, not invoice caps or timeouts. Task usage follows the admitted run owner, not agent ancestry; task concurrency limits can gate admission. See [task accounting](task-accounting.md) and [host reference](host-reference.md) for scope and controls.

**Bash.** `bash` waits for a command; `monitor` starts it asynchronously and can wake on exit, structured events or lines. Commands run in process groups with full output on disk. Commands, terminals and verification share a host-wide load budget. See [host reference](host-reference.md) for timeout, load, expectations, output and cancellation.

**Terminals.** `terminal` opens or interacts with a host-owned PTY. The **+** in Machine opens a human terminal in the directory shown there, taken from the current view. Navigating away does not move it. A shell `cd` affects only that shell, not the agent’s base or later terminals. Only one controller types at a time; while the human holds it, private input and output do not reach the agent or record. The agent can request a human handoff with `send`. See [host reference](host-reference.md) for ownership and cancellation.

**`verify`.** Checks a file with one formal engine: TLC, Apalache, Alloy or Lean. It returns the engine's version, options, verdict, its meaning and evidence as JSON. See the [shared verification reference](host-reference.md#formal-verification-shared-with-the-pi-extension).

**Checkpoints and restore.** The top bar's portable checkpoint captures the database and task directories, not an agent's memory checkpoint. The ordinary worktree is not included unless files are inside captured task directories. It does not carry credentials, live processes or terminals. Restore into an empty destination directory; see the [CLI reference](cli-reference.md) for the exact command and compatibility rules.

**Reference handoffs.** `send` can include an optional `refs` array of exact references, such as `file:/work/report.md@sha256:<hex>#L2-L9`, `entry:Kit/<id>`, or `jira:PROJ-1`. The message body and exact array are stored separately (`messages.body` and `messages.refs`), and the host records parsed `cites` links from the message. Recipients see the references alongside the body. A reference is a citation, not an automatic read or grant of access.

**The host's HTTP API for scripts.** The host supplies `APPLE_PI_URL` and an attributed bearer token (`APPLE_PI_TOKEN`) to local agent scripts. `POST /api/ops/<operation>` calls an eligible operation, subject to caller-specific permission and lifecycle checks. Shell/terminal tools and `checkpoint`, `select`, `yield`, `exit` are model-only; some operations, such as `stop`, `retire`, `budget` and `deadline`, are HTTP-only, with `budget` human-only. Discovery at `GET /api/ops` is a text index, not a parameter schema or grant of permission. See [host reference](host-reference.md) and the generated `<state>/reference/host.md` for exact envelopes, supported callers, discovery, errors and custom operations/services. Script operations and documented projections are integration interfaces; browser UI transport and internal SQLite tables are implementation details.

**Stop.** Stop on an agent aborts its inference, cancels its commands and kills every process that carries its marker, for that agent and every agent it started or forked, in turn. Stop all does this for every agent; its fact names the terminals that are still live. An agent can stop agents it started, directly or indirectly, with the `stop` operation through the HTTP API; the human's Stop is the same operation. A stopped agent stays stopped (`held` in the host state, `held_by` its stopper) until its stopper or the human writes to it or answers its request: messages, facts and command ends wait for its next run, and calls made with its token are refused. The hold survives a restart and a restore. Stopping the host also ends terminals and every process it started.

**Leave or retire?** Leave hides an agent from the working set in this browser without changing its execution or address. Restore from Leave in the rail footer, or write to it to bring it back. Retired agents cannot resume; their read-only records are found under Retired in the same footer or by searching the command palette. Both actions are in the agent menu, regardless of who started or addressed it.

**Retire.** Permanently retire idle agents and the agents they started, directly or indirectly, except lifted branches; the host refuses the operation if the selected set is still active. Their database records remain, their names become reusable and their owned directories are removed. See [host reference](host-reference.md) for authority, preconditions and effects.

## The agent surface

The system prompt follows the preamble of the Freehand harness ([docs/research/freehand.md](research/freehand.md)): the agent's name and host; the host is a minimal loop and nothing else is decided for the agent; its aim is to do what is asked efficiently and accurately; its stack is a file it can edit, which the host never shortens, and good context management keeps it focused; where its transcript and model files are; how messages and host facts look; the `curl` call that reaches the host's HTTP API and where views, operations and services are described; the host line on each request; and that a reply without a tool call ends the run, which a waking message or host fact starts again. The core tool families are:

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
| `task_status` | Set a task to draft, ready, blocked (reason and optional references) or closed (explicit outcome and optional structured result). |
| `task_results` | Read immutable task outcomes and result history. |
| `task_control` | Inspect exact task-owned work, pause admission, cancel or resume. |
| `attentiveness` | Set or disable a persistent trajectory idle-wake interval. |
| `task_usage` | Read task and descendant usage and budget envelopes. |
| `state`, `lock` | Atomic versioned state transactions and snapshots; shared/exclusive advisory claims, sets and leases. |
| `checkpoint` | Save durable memory and commitments; optionally reset older working context. |
| `stats` | Examine recorded coordination and usage metrics. |
| `introspect` | One read-only SQLite query over the workspace's records; `params` bind its `?` placeholders. |
| `verify` | Check a file with TLC, Apalache, Alloy or Lean. |

Former tool names are compatibility aliases, not additional model tools. Historical records and existing SQL names are unchanged. See [tool vocabulary](tool-vocabulary.md) for the complete mapping.

The host-supplied model declarations are authoritative for parameters and defaults; consult the [operation schemas](reference-schemas.md) for the current browser and native schema inventories. See [host reference](host-reference.md) for operation availability and script integration. See [the process substrate](process-substrate.md) for event waiting and coordination examples, [coordination projections](coordination-projections.md) for stable SQL views, and [task workspaces](task-workspaces.md) for optional cwd selection.

## Prompt library

Prompts are reusable instructions you deliberately choose to send, not skills selected automatically by the model. They are ordinary Markdown files, discovered in the bundled library, Pi's two conventional prompt directories and Apple Pi's host state directory:

- Core: shipped with Apple Pi, available in every workspace without setup.

- Personal: `~/.pi/agent/prompts/*.md`.
- Workspace: `.pi/prompts/*.md` in the current view’s directory. An agent page uses the agent’s directory; Codebase and Git use the displayed project. When starting a new agent, its directory selection takes precedence. Relative `@` file suggestions use the same directory and also show the task directory when applicable. Picked files retain their absolute paths.
- State: `<state dir>/prompts/*.md`, normally `~/.apple-pi/prompts/*.md` (uses the actual `APPLE_PI_STATE_DIR` when configured).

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

The [core library](../src/prompts/) shipped with Apple Pi contains reusable Apple Pi workflows for design, review, research, independent reasoning, verification and reflection. Several are inspired by [Matt Pocock’s skills library](https://github.com/mattpocock/skills/tree/9169c92c5e536f285f006f878095963b4afc675e/skills), including test-first vertical slices, deep module design, decision frontiers, and writing for agents; they are standalone prompts adapted to Apple Pi’s primitives. Copy the ones you want to customize into your personal or workspace directory, or ask an agent to distill a successful session into a new prompt. The core library is also exposed as prompt templates when Apple Pi is installed as a Pi package. Core prompts are versioned with Apple Pi; additional prompts live in the filesystem, not the host database or checkpoint. Manage and version those as ordinary source material. State prompts are ignored by Git by default and are not copied by checkpoint or restore; back them up separately and copy them into the destination state directory after restoring.

## Agent-made views

![A task design view showing measurements, decision evidence and side-by-side layout previews](screenshots/task-evidence.webp)

*A task’s Design view combines measured evidence, a decision and side-by-side layout previews.*

An agent shows the human a view with a JSON or HTML file in an `instruments/` folder belonging to a task, agent or shared workspace, or with a fenced `view` block in a reply or message. File views are revisioned; inline views are frozen snapshots. JSON views use host components and may draw live data; HTML pages use a sandboxed frame and the `applePi` kit. The generated `<state>/reference/views.md` is the version-specific authority for components, examples and props.

Start with the [view workflows](view-workflows.md) for a minimal view and service, checker invocation, paths and lifecycle. Then explore the advanced [Activity Factory recipe](../examples/activity/README.md) or [install it in a workspace](activity-factory/install-in-workspace.md): a collector under `Triage/services/` commits a notification, wakes its owner, and hands useful work to Coordinator; a view shows what happened.

Trust:

- Host chrome stays outside the view frame; the info control identifies a view's author, file and revision.
- **Displaying a file view can execute owner-authorized host commands.** JSON `run` sources and HTML `applePi.run` requests can launch ordinary host commands while a view is shown. The HTML iframe sandbox is not a sandbox for those commands. Only open views from trusted authors.
- Human-authorized operation proposals are different from owner-authorized data-source commands: by default the human reviews and commits proposals in the composer. **Act directly** permits proposals from one file revision to execute immediately as the human; a rewrite requires renewed permission. A view button alone does not grant human authority. Choices record immediately but do not themselves wake agents or start work.
- View errors can be reported to their authors; see [view workflows](view-workflows.md) for failure and notification behavior.

## The workspace

![Apple Pi timeline with agent lanes, runs, commands, forks, failures and requests](screenshots/timeline.webp)

*The timeline aligns agent activity and evidence in one record. The workspace screenshots are from the credential-free scripted demo.*

- **Top bar.** Host identity and state, the Bash meter (the human can change the budget), spend, checkpoint, theme, the count waiting for the human, and **Stop all**. The host's own controls are host chrome and keep working when a view breaks.
- **The score.** A strip under the top bar: a lane for each agent that worked and one for the human. When the lanes would be too dense, each top-level agent's lane carries its whole team. Ticks mark waits, failures, forks and checkpoints. `/timeline` is the full view.
- **Needs You.** Requests to the human, structured elicitations, open choices and services that wait to start, oldest first. `n` opens the sheet with the evidence and the host's controls to answer, choose, or start or leave the services. **Dismiss** permanently closes a question or passes on the current view choice without sending an answer or waking an agent. The workspace keeps the record, but it no longer counts as pending. For services, **Leave** keeps them stopped.
- **The rail.** Agents as a tree by origin, each under the agent that started or forked it. A subtree that is all quiet folds to one line. Navigation lists the floor, Time, tasks and workspace views above the agents. It keeps pinned instruments and up to five recent unpinned instruments visible, with a searchable list for the rest; commands and terminals are in Machine below them. Collapsing the rail keeps the same destinations and actions in a scrollable icon strip; hover for labels.
- **Drag an agent** onto the main workspace to open its record in a split. This also works for remote and shared conversations. Drop above or below a sibling on a machine you own to reorder their branches in this browser. Order is separate for each machine; a drag never transfers agents between hosts. Drop a nested agent on the **Agents** heading or beside a top-level agent to lift it. A lift applies across the workspace: it keeps the fork history intact and excludes that branch from retirement of its starter. Use **Nest under…** in the agent menu to reverse it while the parent is still present.
- **Settings.** Open Settings at the bottom of the rail or from the palette. Choose and preview a notification sound (or mute it), enable desktop notifications, or choose Light, Dark or System appearance. Sounds play for final replies from agents you have messaged and non-quiet messages explicitly sent to you. Browser audio needs an initial click or key press. Settings are saved in your browser or, in the [desktop app](desktop.md#desktop-behavior), per workspace.
- **The floor and the bench.** `/` shows active agents as desks, or as rows when they do not fit (`v` toggles). Initial placement is by need, then roster order. In desk view, quiet agents not kept on the floor by a pin or recent activity sit on the bench under it.
- **An agent's record.** `/agent/<name>`: one column of entries. Tool calls are past-tense lines with output on a rail. Each open turn has one readings line summarizing its inferences; an inference's mark expands its own readings. From an entry you can fork, rewind to a complete conversation message, attach it, send it, or open what the model saw.
- **The composer.** One field. `@` addresses agents, tasks, files or a new agent; writing to a new agent starts it. Picked lines and entries travel as exact references. Paste images directly, drop files on the composer, or use **Add attachments**. Images appear in the message and are passed to image-capable models; other files are available to agents as local files. Attachments survive with the draft until sent or removed (up to eight files, 10 MiB each and 20 MiB total). Sent attachments remain downloadable from the record.
- **Split right.** Keep two workspace views open together, or inspect a citation, inference stack, stack comparison or exchange alongside the current view.
- **Codebase.** `/files` is a separate place for exploring, editing and reviewing files alongside agents; the Floor is unchanged. Open folders on demand, click a file to preview it, double-click or edit to keep its tab, or use Find file (`⌘P` / Ctrl+P within Codebase) to reopen a recent file or fuzzy-match a path. The finder uses fzf ranking and highlights the matched characters; type `'term` for an exact term or `!term` to exclude it. Arrow keys select a result, Enter opens it, and wider windows show a read-only preview. The Team strip shows host-recorded activity. Select a teammate to open their conversation beside the editor and address the composer to them. The normal chat opens with its own draft. Use **Attach message to Codebase** on an entry to cite it in the editor draft. Changes opens the full Git workspace without changing who the draft is addressed to.
- **Task pages.** `/task/<id>`: title, status, the description `task.md`, the task's files one folder at a time, links to and from it, participants, messages and the task's views as tabs.
- **Terminals.** `/terminal/<id>`: watch, take control (private while you hold it) and give it back, resize, interrupt, hang up.
- **The palette.** `⌘K` (Ctrl K) goes anywhere or does anything; Tab searches every record. `?` lists every key; each place prints its own key hints.

### Work across machines

Apple Pi runs on its own without a hub. If your host [joins a network](network.md), sign in to that host as usual. You don't need a second sign-in or browser pairing for each machine. The hub connects hosts; each agent still runs on its original machine with that machine’s files, tools and history.

- **Mine** groups your agents by machine. Filter by machine or search the rail. Open an agent for its normal conversation and controls, or choose **Workspace** above the conversation for that machine’s full workspace. **Start an agent** lets you pick a machine before choosing a working directory and model. Use **Workspace** or **+ New** just below a remote machine’s name to open it or start there directly. Fold a directory to hide its agents, including its **Leave** group. Expand **Leave** to restore an agent. If a machine goes offline, its last known roster may remain visible, but work doesn't move to another machine. You can still use your local host.
- **Next unread** (`u`) and **Send and next** in the main conversation include your other connected machines. Snoozed agents and agents on leave are skipped. Press `n` for the oldest **Needs you** item; the form opens on its own machine. Press `f` to filter the rail when no entry is selected, or `⌥↑` / `⌥↓` to switch agents. Shortcuts like `u` stay ordinary text while typing.
- **Right-click**, press `Shift+F10`, or choose **More** on a row for actions. Use `p` for pin, `d` for leave or restore, and Shift-click for a split. Drop files on an owned row to attach them to that agent’s draft, not to send them. A copied link includes the machine and agent ID; it doesn’t grant access.
- **Shared by …** groups other people’s shared agents by owner and machine. **Read only** lets you inspect a conversation. **Read & write** also lets you send a message, which may wake the agent and trigger work. Use **Comment in conversation** to discuss an open question. A comment doesn't answer it or give you the owner's controls.
- **Network sharing** in the agent header (under **Record details** on narrow screens) controls access for everyone else on the network, including their agents. New agents start private; a fork of a shared agent starts shared read-only. Check past messages, tool calls and command output for secrets before sharing. Switching back to **Private** stops future access, but doesn't recall earlier copies or change existing forks.

### Edit files with agents

Codebase starts in the current view’s directory: the agent’s base from its page, or the launching directory from the Floor. Use the directory selector above the file tree to switch between the launching directory and agent bases. Each split pane keeps its own location. The explorer, search and live updates follow that location, but open buffers and pending saves stay bound to the original directory. If the directory disappears or is replaced, saving fails rather than writing to a different checkout. Codebase respects Git ignore rules when browsing and searching and excludes Git/Apple Pi state, dependency directories and symbolic links. The initial editor handles regular UTF-8 text files up to 1 MiB, including line endings and a UTF-8 BOM. It does not create or delete files or expose a language-server or extension runtime.

- **Search text** (`⌘⇧F` / Ctrl+Shift+F within Codebase) runs ripgrep over saved project files. Type literal text or toggle **Use regular expression** (`.*`). The finder shows matching lines and, on wide screens, a read-only preview. Enter opens the selected result at its line and column without replacing any unsaved buffer. This uses an installed `rg` on the host (`PATH` or Pi's managed binary directory); matching respects ignore rules and skips private workspace state, dependency directories and symlinks.
- **Save** (`⌘S` / Ctrl+S in the editor) writes the draft through the host, checking the observed file revision. Dirty buffers and their tabs stay in memory when navigating to another place. Closing a dirty tab requires an explicit discard; unsaved text is not durable across reload, shutdown or a crash.
- A clean open buffer reloads when the host observes a new revision on disk. **Review update** compares the previous revision with the one just loaded; dismissing the notice leaves that comparison available. The notice does not identify an author. If the buffer is dirty, Codebase retains the human draft, displays a conflict and blocks saving until resolved. Compare shows the current disk text against the draft. **Keep draft** uses the newly observed disk revision as the base, without writing; **Use disk** replaces the draft. Save is a separate explicit action. The host rechecks the revision on save; unrelated external processes still do not share an atomic filesystem compare-and-swap lock.
- **Compare** in the buffer shows its current draft against the saved base, or the most recently observed prior revision after a clean update. Git changes remains the place for full repository comparisons and staged/untracked changes. The editor is an experimental Pierre component, not a full IDE.
- **Discuss** attaches the current saved file and puts the cursor in the draft. With a selection, use its line menu or `⌘⇧Enter` / Ctrl+Shift+Enter to attach just those lines. Unsaved text can still be copied, but cannot produce a saved-revision reference. Nothing is sent until you send it. Codebase keeps a separate draft for each selected teammate and one with no recipient; choose a teammate or use **Mention** before sending. The Apple Pi button opens the composer without taking space from the editor when closed. Hover to peek, click or press `/` to write, and press Escape to hide the composer without discarding a draft. Drag the button to move it, or use Alt+arrow keys while focused; Alt+Home restores the bottom-right position.
- Right-click or use `Shift+F10` on an editor line, file tab, or tree row to see actions for that target. Tabs offer keeping a preview, revealing the file in the tree and closing the tab; files and folders offer path actions. **File actions** next to Save can reload the disk revision or copy a saved reference. On narrow workbenches, **Files** switches between the tree and editor instead of putting the tree above the code.
- From a file citation beside the work, **Open live in Codebase** opens the current workspace copy. The original citation stays in its side tab. On a narrow screen, **Return to code** switches back without closing side tabs or losing the draft; the Codebase composer remains available on both screens.

### Compose and inspect

- **Send and next** (Ctrl/⌘+Enter) sends to the current recipient and moves to the next unread agent after success. In Codebase it switches the teammate without leaving the editor workspace. For new agents, **Start and continue** retains a fresh agent's model settings for the next prompt. Ordinary Send remains available.
- **Prompt stash** (Ctrl/⌘+S) parks a draft for later. Restore it as originally addressed or explicitly restore it here. Large text pastes offer a choice between keeping the text inline and attaching it as a text file; the attachment follows the ordinary upload limits. When composing for a new agent, choose additional models to start independent agents with the same prompt. Each accepted launch is recorded; a partial refusal is not an atomic rollback of already-started agents.
- **Usage history** opens from the spend meter. Choose a period and group by agent, task, model or UTC day, and refresh explicitly. The dashboard shows recorded spend, token and cache metrics, daily trends and a grouped comparison. Its detailed table retains responses, dispatches, errors, token and cache counts, and estimated context sizes; coordination counts have their own visual summary. Task attribution uses the directly owning task at dispatch, not current participation. Unknown measurements and bounded-history omissions are identified; recorded spend is not a provider invoice. The live header total and historical sample cover different populations.
- **Git changes** in the rail or palette opens the dedicated repository workspace (`/changes`). Git uses the worktree containing the selected directory, even when you selected a subdirectory. Check the repository path in the footer: changing views does not redirect a pending action, and a missing directory or non-repository produces an error instead of switching to another project. The reference tree groups local branches, remotes and tags; selecting a ref jumps to its commit. Create, switch, rename and safely delete local branches using the branch controls. The colored history graph shows real parent and merge links, the working copy, commit subjects, authors, dates and ref labels. Find commits by message, author, ref or hash. History is bounded to 200 commits per read; choose an older boundary or ref to browse its ancestry. The selected commit shows its message, parents and changed files (choose a parent for a merge, or compare two explicit revisions). Initial commits compare against an empty tree.
- **Working tree** separates unstaged (index to working tree), staged (HEAD to index) and untracked files in collapsible groups, each with a nested folder tree. Expand or collapse directories independently; filtering reveals matching paths and ancestors. Stage or unstage a path or an explicitly listed group; filtering limits group actions to matching paths. Enter a commit subject and optional description to commit the entire staged index, not just selected or filtered files. Changes affect the real shared repository. Mutations check the observed repository, HEAD, branch and index, and refresh the workspace afterward. Staging reads the current file contents, not an earlier captured diff; other agents and external Git commands may still change the shared repository concurrently. No force switch/delete, reset, revert, push or remote mutation is offered.
- **Review diffs** by selecting a working-tree or committed file. The diff replaces the graph and takes the full available height; use the previous/next file buttons, hunk navigation, unified/split views or line wrapping. Expand diff hides the file list; return to History to browse commits again. Refresh captures a new patch and retains the selected path when possible. Patch evidence is an immutable snapshot, separate from the file-list read. Select lines and comment to collect feedback across patches, then Draft change review to put exact references and comments in the editable message composer. Choose a recipient and explicitly send; comments alone do not message agents. The same Git workspace and review tools are available in a split.

- **Ask** from the captured diff’s file controls or by secondary-clicking selected lines. The host automatically recommends one agent using exact recorded authorship assertions, possible edits, other authorship assertions, revision references, path mentions and Git author-name matches, in that order of evidence strength; supporting evidence and recency break ties. With no file match, it can suggest a workspace-local agent with related directory context or recent committed activity. Inspect the reason, ambiguity and limitations: the recommendation is context to ask, not verified authorship, and the fallback is not an author match. Ask a question about the exact capture. The retained answer appears above the patch and can open beside it, be attached, or drafted into a message for explicit delivery. Ask opens an ordinary fork at the latest committed cut (or the selected exact cut) with the same tools and a question-only instruction to explore without edits. The fork's internal name is not displayed as an agent rail item; its ordinary record and entry references remain available. The shared working directory is current, not an isolated historical checkout. An answer is not proof of authorship.

### Work alongside the record

- **Split right** in the rail or command palette opens the regular destination picker. Type to find a page, task, agent, terminal or instrument, then press Enter. You can also Shift-click a rail destination or use **Open in split** from its menu. The right pane runs the ordinary view, including the full agent chat or Git workspace. Links and the command palette within it navigate that tab, while a normal rail click navigates the left pane. Each pane keeps its own drafts. Drag the divider or use **Even split** to resize.
- Use **+** for another tab in the split. Click a citation in the work to inspect it in a tab. Close a tab with its ×, or use **Reopen closed tab** in the tab bar or palette. The URL keeps the open tabs and selected view across navigation and reload.
- **Side-Thread** on selected record prose opens an independent-assessment question alongside the exact quote and committed entry. It uses the normal fork runtime and tools with an opening instruction to freely explore without edits. The fork is shown beside the source rather than as a separate named rail agent; its ordinary answer entry can be attached or explicitly sent as a reference. **Fork beside** still opens an ordinary named fork in the split. Both share the current working directory, not an isolated checkout or an automatic merge.
- **Find in record** (Cmd/Ctrl+F or Find in an agent record) searches indexed entries in that record, including unloaded history. Enter or Down advances, Shift+Enter or Up goes back, and results wrap. Counts are matching entries, not occurrences; the search uses the same phrase and field semantics as the global record search. Selecting a match opens its relevant turn, group or thinking disclosure.
- **Evidence annotations** let you collect comments on selected prose, output lines, file lines and image regions. Secondary-click highlighted evidence (or use its existing selection controls) for contextual actions such as commenting, attaching or copying it. Comments carry exact evidence references into an editable draft; adding a comment does not send a message or wake an agent. Review the combined draft and explicitly send it. Existing diff review comments use the same draft-based approach.
- **Human attention snooze** in an agent context menu temporarily deprioritizes that agent in unread navigation and floor placement, without marking its record read or changing its execution. New urgent requests, choices, failures and interruptions lift the snooze. Needs You and notification sounds remain independent. Snoozing is a local presentation setting, not agent attentiveness or a task hold.
- **F6 / Shift-F6** cycle focus between workspace areas. Dropping files onto an agent in the rail opens an addressed draft using the existing attachment limits; no message is sent until you submit it. Recent leave, unpin, snooze and view-draft discard presentation changes offer a short-lived Undo control. This does not roll back agent work, messages or filesystem effects.

## Trust and limits

- Agents run as the same OS user as the host, with no sandbox. Bash can do whatever you can do.
- An agent can read the database file, `~/.pi/agent/auth.json`, other agents' files and task directories. `ps eww` shows other processes' environments, including other agents' tokens. Attribution of script calls is a record, not a security boundary.
- Stop reaches processes that carry the host's environment markers, even after `setsid` or a double fork. It does not reach a process that clears its environment, a process started by another service (launchd, cron, a Docker daemon, a remote machine), or an effect already outside the machine. Stop on an agent does not hang up a terminal it opened; stopping the host does.
- Sign-in uses a single-use launch code in the URL fragment, exchanged for a bearer token kept in the tab's `sessionStorage`. Valid tokens live only in the host process's memory, so a host restart signs every view out; press Enter in the host's terminal for a new link. The server listens on 127.0.0.1 and accepts its own origin or the explicitly configured HTTPS proxy origin. See [CLI reference](cli-reference.md).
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
| `docs/` | Operator guides, reference, design and research (below). |

## Read more

Use the current implementation and runtime-generated schemas to settle exact behavior; the pages below explain their respective interfaces. Historical specs and research are context, not competing operating instructions.

### Current guides and reference

| Goal | Read |
|---|---|
| Install, configure, restore, diagnose startup | [CLI reference](cli-reference.md); [standalone CLI](native-cli.md), [desktop](desktop.md) for experimental delivery modes |
| Delegate, wait for a new result, hand off evidence | [Process substrate](process-substrate.md) (browser); [native reference](native-reference.md) and [native capabilities](plugin-capabilities.md) (Pi extension) |
| Close, pause, cancel or resume work | [Task execution](task-execution.md) |
| Measure spend or select a task working directory | [Task accounting](task-accounting.md), [task workspaces](task-workspaces.md) |
| Edit, checkpoint and inspect context | [Context lifecycle](context-lifecycle.md) |
| Read evidence and structured SQL | [Coordination projections](coordination-projections.md) (browser); native structured queries in the [native reference](native-reference.md) |
| Write local scripts, discover operation names and aliases | [Host reference](host-reference.md), [operation schemas](reference-schemas.md), [tool vocabulary](tool-vocabulary.md); generated `<state>/reference/host.md` |
| Create a view or automate a service | [View workflows](view-workflows.md), generated `<state>/reference/views.md`, [Activity Factory](activity-factory/install-in-workspace.md) |
| Develop or review Apple Pi | [Code quality](code-quality.md), [architecture map](architecture-governance/map.md), [architecture decisions](architecture-governance/decisions.md), [design rules](design.md) |

### Historical context

- [Composable workspace](composable-workspace.md): rationale for agent-made views and terminals.
- [Original V2 specification](spec.md), [planning record](task.md) and [handoff](handoff.md): dated development contracts and scope, not current references.
- [Pi SDK notes](pi-sdk-notes.md): observations on Pi SDK 1.8.0; some host examples are historical.
- [JSON render research](json-render.md) and [validation experiment](json-render-validation.md): historical experiments behind the view engine.
- [Native specification](plugin-spec.md) and [verification plan](plugin-plan.md): native foundation and historical implementation evidence.
- [Retrospective](retrospective.md): an empty retrospective template.

## Native Pi extension (experimental)

The browser harness is the primary Apple Pi product. This repository also exposes a native Pi package: a lighter expression of the same approach to independent agents, shared tasks, editable working context and composable records. It uses Pi’s own transcript, tools, model providers and terminal UI. It needs no running Apple Pi host, SQLite database or web server.

Use Pi 1.8.0 on Node 26, install this repository's normal dependencies, and load it with `pi -e /absolute/path/to/apple-pi` (or `pi install /absolute/path/to/apple-pi` for a persistent installation). Pi may warn about the root package's standalone SDK dependencies; the native Pi plugin remains a separate entry point from the global web-host CLI.

In the Pi profile's settings, explicitly set `"compaction": {"enabled": false}` and `"cacheWarming": "off"`. Use a persistent session and avoid other extensions that alter request context. `/apple-pi` reports whether the profile requirements are met. The extension does not change your settings. Native Pi session history remains the authoritative record. The web harness and its startup commands remain separate.

Native peers are independent Pi sessions in the same process. Native Pi history is authoritative; tasks, peer records and editable context are separate files. Peers stop with the foreground session on quit, reload or session switch, and are not reactivated on resume. The native edition has its own wait and message semantics, distinct from the browser host. See [native reference](native-reference.md) for commands, profile recovery, session lifecycle and removal; see [capability map](plugin-capabilities.md) for supported behavior and differences.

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
| `task_join`, `task_leave`, `task_status` | Explicit participation, focus and draft/ready/blocked/closed lifecycle. |
| `tasks`, `read_task` | Inspect task metadata and descriptions. |
| `task_results`, `task_control`, `task_budget` | Inspect task outcomes, control native task admission and inspect advisory budgets. |
| `state`, `lock` | Coordinate using versioned state and advisory resource claims. |
| `checkpoint`, `stats` | Record durable context memory and inspect live measurements. |
| `link` | Attribute an assertion between references. |
| `introspect` | Read structured native records, including tasks, entries, delivered messages and links. |
| `verify` | Run a local formal verification engine (TLC, Apalache, Alloy or Lean). |
| `ask_human` | Ask an explicit question using native Pi input or selection (foreground only). |

Task metadata and attributed links are ordinary files; native `introspect` accepts structured queries, not SQL. Task status and participation are explicit; changing them does not itself start or wake an agent. See [native reference](native-reference.md) for exact query format and task commands.

### Try it

With the profile configured, open a normal persistent Pi session in a local workspace (substitute the actual checkout path):

```sh template
pi -e /absolute/path/to/apple-pi
```

Run `/apple-pi` to check the profile before asking for work. For example, ask: “Create a shared task to review the README’s setup instructions. Record the scope in task.md, join the task, and ask a peer to independently check the prerequisites. Compare the findings, link the relevant documentation, and close the task with a summary.” The agents decide how to conduct the review. Success is a task record with findings and an independent peer run, plus a final summary. `/ap-peers` shows their live states and native record locations; `/ap-send Ada Please focus on Node versions` sends human-attributed input to a peer named Ada (use the actual name from the list). `/ap-stop all` stops background agents; use native Escape to interrupt the foreground.

Native `select` waits in an open SDK run, not a durable browser-host continuation; native `runs` supplies a cursor for new outcomes. Native Pi does not offer the web host's process supervisor, PTYs, deferred requests, task-routed messages, browser instruments or custom services. The extension is trusted local coordination, not a sandbox. The [shared verification reference](host-reference.md#formal-verification-shared-with-the-pi-extension) documents the native engine adapter too. For deterministic native testing, run `node --test test/plugin*.test.ts`; those suites use synthetic responses and isolated profiles, not paid model credentials. See [native reference](native-reference.md) and [capability map](plugin-capabilities.md) for details, and the [native specification](plugin-spec.md) and [verification plan](plugin-plan.md) for historical context.
