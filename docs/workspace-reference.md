# Workspace reference

For installation and a first session, see the [workspace guide](workspace-guide.md). For startup flags, model selection and recovery, see the [CLI reference](cli-reference.md).

| Question | Reference |
|---|---|
| What does the host keep? | [State and compatibility](#state-and-compatibility), [concepts and lifecycle](#concepts-and-lifecycle), [directories](#directories-on-one-host), [workspace rules](#workspace-rules) |
| What can an agent do? | [Agent tools](#agent-tools), [history and messages](#history-and-messages), [tasks and execution](#tasks-and-execution) |
| Where are the controls? | [The workspace](#the-workspace), [machines](#work-across-machines), [editor](#edit-files-with-agents), [composer](#compose-and-inspect), [Git](#git-changes-and-review), [splits and evidence](#work-alongside-the-record) |
| How can I reuse a workflow? | [Spellbook](#spellbook), [agent-made views](#agent-made-views) |
| What can I stop? | [Stop, leave and retire](#stop-leave-and-retire), [trust and limits](#trust-and-limits) |
| Where is this implemented? | [Repository map](#repository-map), [further reading](#read-more) |

## State and compatibility

By default `~/.apple-pi/` for your OS user holds the durable record (`workspace.db`), agent files, task directories, the model catalog and generated reference files. One live host owns a state directory at a time. Launching in another folder opens a new view on the same host; use `APPLE_PI_STATE_DIR` to select another profile. Known additive schema upgrades preserve records; unknown schemas are refused rather than inferred or downgraded. The [CLI reference](cli-reference.md) covers environment settings, remote access, the state layout, migration authority and exact startup commands.

### Development commands

- `npm test`: builds, then runs `node --test --test-timeout=300000 test/*.test.ts`. The browser tests need Google Chrome installed (Playwright uses the `chrome` channel). The `verify` tests skip each engine that is not installed.
- `npm run check`: `tsc`, type check only.
- `npm run quality`: source quality checks (types, lint, formatting, documentation and structural analysis). Run `npm run quality:all` for the complete gate. See [code quality](code-quality.md) for tools and optional pre-commit installation.
- `APPLE_PI_REAL_MODEL=provider/id[,provider/id...] node --test test/real.test.ts`: the opt-in test against real providers. It spends money on your keys. Each later model takes over the same agent, so stacks cross provider formats.
- `scripts/install-engines.sh`: installs TLC, Apalache, Alloy and Lean into `.engines/` for `verify`. It needs Java 17 or later.

## Concepts and lifecycle

**One owning host.** One process owns the database, agent sessions, supervised processes and the web server. Agents run concurrently inside it.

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

**Working context.** `context.json` is the editable working context; the durable history stays intact. The `transcript` tool and SQL view include inherited history through each fork cut. Use `introspect` for [full-text search](context-lifecycle.md#search-history). The host validates edits before the next inference, reporting adoption or rejection as a host fact. If a provider rejects the edited stack, the host can roll back to the last known-good version. `model.json` controls model and effort at the next turn, while `models.tsv` lists available models. An agent's `checkpoint` tool records durable memory and optionally replaces older context. See [context lifecycle](context-lifecycle.md) for file syntax, rejection and recovery.

### Directories on one host

Opening the host from B does not move agents working in A, even if A and B are worktrees of the same repository. New agents default to the invoking session’s directory; the picker browses the host filesystem, not the browser machine. No repository is required. An agent’s `spawn` inherits its base; `fork` inherits the source base. Explicit relative overrides resolve against the caller. An opt-in task workspace overrides inheritance, not task artifact placement. Changing membership, using `cd` in a command or navigating another tab never changes that recorded base. A new agent terminal starts there; existing terminals keep their own shell state.

If A disappears, pending mail and history remain. Restore A at the recorded path and use **Retry directory**. A later wake can also proceed if the original folder returns. The host keeps the normalized absolute spelling of symlinks and checks the target directory’s device, inode and creation timestamp. If those change, verify the target first: retry accepts the folder now at that path, not a new path. This is a guard against mistakes, not isolation or a guarantee against concurrent filesystem changes. A legacy record without an identity binds on its first successful check.

| Effect | Scope on one running host |
| --- | --- |
| Stop all, Bash capacity and host totals | Across A and B, including shared service pause. Stop all leaves terminals live. Task limits follow task ownership, not directory. |
| History search, shared state, tasks and agent names | Shared across directories. Opening B does not create a separate record or namespace. |
| Codebase search, Git, prompts | Codebase uses the selected tree; Git uses its containing worktree. Project prompts follow the target directory; personal, bundled and state prompts remain available. No prompt runs automatically. |
| Operations and services | One host registry. B can call an eligible operation installed by A. Executables run in the installing home, not B. Eligible services may start without opening A; see [service startup and recovery](host-reference.md) for the human gates after a crash. |
| Generated views | Agent, task and shared homes determine ownership, not the selected tree. File access can span active agent bases and task homes. Opening a trusted view can execute commands. |

### Workspace rules

In each agent's recorded `cwd` (not its parent directories, Git root or host state directory), the optional `AGENTS.md` contains human-authored or human-approved foundational rules, and `INVARIANTS.md` contains collaborative, durable invariants agents can edit directly. The human layer takes precedence over the collaborative one. Each file has a strict 4 KiB (4096 UTF-8 byte) limit. Every inference reads both afresh; changes do not wake agents, and even an edited or forked `context.json` cannot remove these host-injected system sections. Missing files add nothing; oversized, invalid UTF-8, unreadable or non-regular files are excluded in full, with a rejection shown in the request (no truncation or fallback). Use atomic replacement when editing to avoid a partially written revision. These are ordinary shared files, not an authenticated author channel or a security boundary; agents need human approval to change `AGENTS.md`. The host records exactly the accepted bytes as text, byte counts and SHA-256 revisions, paths and rejection statuses in `ambient_contexts` (`inference_id`, `snapshot` JSON). The inference stack inspector includes the actual injected sections, even after later edits or deletion; the `inference_messages` SQL view is the underlying editable stack. Earlier records without a snapshot are unchanged. Stable sections preserve the request prefix across unchanged observations; edits may invalidate provider caches.

### History and messages

**Host facts.** Messages beginning `Host:` report events such as tool results, interruptions and context edit decisions. The host line at each inference shows model, tokens, cost, clocks and admission measurements. Earlier readings are historical snapshots, not current measurements. See [context lifecycle](context-lifecycle.md) for durable readings and metrics. The `inference_readings` SQL view gives each inference’s model, effort, tokens, cost and duration; only the most recent host-supplied reading is authoritative for the current inference.

**Forks.** `fork` makes a new named agent that shares another agent's history and stack through one exact entry. The working directory is shared as it is now, not as of that entry, unless the fork names its own `cwd`; `spawn` takes one too. A Bash call with `expect` that ends the other way records its entry as a fork point. To keep the same agent instead, choose **Rewind to here** from a complete message’s menu in its own conversation. The later context is discarded and the agent resumes; the historical record and workspace effects remain.

**Messages, requests and wakes.** `send` records a message. Ordinary agent-to-agent messages queue passively for the recipient’s next inference. `wake: true` (or the legacy `quiet: false`) explicitly wakes an idle recipient; requests, answers, human-originated messages and direct messages from Supervisor wake by default. `quiet: true` explicitly queues. `select` can wake on matching queued mail. An agent can request a reply from one peer with `send`; only that peer can answer. Signed-in human messages start with `From: person:<id> (name)`. Legacy messages can arrive as plain text or begin `From: human`; peer messages begin `From: <name>`.

**Decisions.** Agents use [elicit](elicitation.md#ask-a-question) to contact people. A `title` asks for a free-text answer in **Needs you**; `options` or `fields` structure the answer. A `notice` is a one-way update and never adds a pending question. Decide directly or invite people and agents to weigh in. Compare their evidence, replies and proposed answers on the revision they reviewed. [Interactive presentations](decision-visuals.md) can suggest answers, never submit them.

**Attentiveness.** A trajectory can opt into periodic idle wakes with `attentiveness`; the human can configure any trajectory. The browser host also notices sustained quiescence in ready, staffed tasks and can wake one eligible participant. These are factual reminders, not assignments or automatic task management. Explicit `select` waits, holds and admission controls take precedence. See [task quiescence](task-execution.md#task-quiescence).

**Owed words.** A waking assignment generally owes its sender a handoff. If an agent settles without sending one and has no known wake pending, the host can deliver its final reply to the waker. See [agent identity and owed words](host-reference.md#agent-identity-and-owed-words) for exact fallback conditions; do not rely on a final reply as a verified outcome.

**Run outcomes and waits.** `runs` reads history and a stable cursor. `select` waits on events, including filtered completion outcomes; an idle agent is not necessarily a successful agent. Capture a cursor before dispatching a new assignment to distinguish new results from older ones. See [process substrate](process-substrate.md) for examples, state revisions and advisory claims, including a first delegated task and cursor-filtered handoff.

**Links.** `link` records an attributed assertion between exact references.

**Observations.** `observe` records a finding and optional subject/evidence without waking anyone or creating work. `send` carries communications and requests. `introspect` reads recorded facts; use the [coordination projections](coordination-projections.md) for stable SQL views rather than depending on internal storage tables. References are citations, not access grants.

### Tasks and execution

**Tasks.** A task has a title, description in `task.md`, artifacts, status (draft, ready, blocked or closed), and participants. Membership and focus differ from execution ownership: the owner is fixed when a run is admitted, and its commands retain that owner even after the agent changes focus. Blocking records a reason and optional references without changing execution admission; closing records logical completion and releases task membership and focus with quiet notices, without stopping active work; pausing or cancelling controls exact task-owned execution and does not close it. See [task lifecycle and membership operations](task-execution.md#task-lifecycle-and-membership-operations) for task mutations, [task execution controls](task-execution.md) before coordinating cancellation, [task workspaces](task-workspaces.md) for optional cwd selection, and [task accounting](task-accounting.md) for direct/subtree usage and enforced admission limits.

**Advisory budgets and deadlines.** Agent ancestry budgets (`usd`, `responses`) and absolute deadlines are planning targets, not invoice caps or timeouts. Task usage follows the admitted run owner, not agent ancestry; task concurrency limits can gate admission. See [task accounting](task-accounting.md) and [host reference](host-reference.md) for scope and controls.

**Bash.** `bash` waits for a command; `monitor` starts it asynchronously and can wake on exit, structured events or lines. Commands run in process groups with full output on disk. Commands, terminals and verification share a host-wide load budget. See [host reference](host-reference.md) for timeout, load, expectations, output and cancellation.

**Browser.** On Desktop, watch agent-created tabs from Machine or use [Give control…](desktop.md#share-the-current-tab) for one agent on your current page. Tabs share sign-ins. In the web client, choose **Machine → + → Open browser** for a [persistent Chrome tab](browser-tabs.md). Agents use [apple-pi-browser in Bash](browser-agent.md). Taking control does not hide the page or its signed-in sessions from other owners or agents.

**Terminals.** `terminal` opens or interacts with a host-owned PTY. **Machine → + → Open terminal** and **New terminal** in the split picker start in the host user’s home directory, shown next to Machine. This stays the same across projects and conversations. Agent terminals still start in the agent’s working directory. Navigating away does not move it. A shell `cd` affects only that shell, not the agent’s base or later terminals. Only one controller types at a time; while the human holds it, private input and output do not reach the agent or record. The agent can request a human handoff with `elicit`. See [host reference](host-reference.md) for ownership and cancellation.

**`verify`.** Checks a file with one formal engine: TLC, Apalache, Alloy or Lean. It returns the engine's version, options, verdict, its meaning and evidence as JSON. See the [shared verification reference](host-reference.md#formal-verification-shared-with-the-pi-extension).

**Reference handoffs.** `send` can include an optional `refs` array of exact references, such as `file:/work/report.md@sha256:<hex>#L2-L9`, `entry:Kit/<id>`, or `jira:PROJ-1`. The message body and exact array are stored separately (`messages.body` and `messages.refs`), and the host records parsed `cites` links from the message. Recipients see the references alongside the body. A reference is a citation, not an automatic read or grant of access.

**The host's HTTP API for scripts.** The host supplies `APPLE_PI_URL` and an attributed bearer token (`APPLE_PI_TOKEN`) to local agent scripts. Use `POST /api/tools/<name>` for HTTP-callable model tools and `POST /api/ops/<name>` for HTTP-only controls and custom operations. Shell/terminal tools and `checkpoint`, `yield`, `exit` are model-only; `select` supports non-consuming waits from trajectory scripts; some operations, such as `stop`, `retire`, `budget` and `deadline`, are HTTP-only, with `budget` human-only. Discover each group at `GET /api/tools` or `GET /api/ops` respectively; `Accept: application/json` includes built-in parameter schemas, not permission to call them. See [host reference](host-reference.md) and the generated `<state>/reference/host.md` for exact envelopes, supported callers, discovery, errors and custom operations/services. Script operations and documented projections are integration interfaces; browser UI transport and internal SQLite tables are implementation details.

### Stop, leave and retire

**Stop.** Stop on an agent aborts its inference, cancels its commands and kills every process that carries its marker, for that agent and every agent it started or forked, in turn, except detached branches. Stop all does this for every agent; its fact names the terminals that are still live. An agent can stop agents it started, directly or indirectly, with the `stop` operation through the HTTP API; the human's Stop is the same operation. A stopped agent stays stopped (`held` in the host state, `held_by` its stopper) until its stopper or the human writes to it or answers its request: messages, facts and command ends wait for its next run, and calls made with its token are refused. The hold survives a restart. Stopping the host also ends its terminals. See [trust and limits](#trust-and-limits) for processes that can escape supervision.

**Leave or retire?** Leave hides an agent from the working set in this browser without changing its execution or address. Restore from Leave in the rail footer, or write to it to bring it back. Retired agents cannot resume; their read-only records are found under Retired in the same footer or by searching the command palette. Both actions are in the agent menu, regardless of who started or addressed it.

**Automatic Leave.** An idle agent started by another agent and never addressed by a human normally goes on Leave after one hour. Other agents get four hours, or eight with unread output. Time starts at the last entry or creation, whichever is later. Pins, snoozes, live work, pending questions and unsuccessful runs can keep agents visible. Restoring an agent exempts it from automatic Leave until you put it on Leave again.

**Retire.** Permanently retire idle agents and the agents they started, directly or indirectly, except detached branches; the host refuses the operation if the selected set is still active. Their database records remain, their names become reusable and their owned directories are removed. See [host reference](host-reference.md) for authority, preconditions and effects.

**Keep the lead.** Open an agent’s Team on the floor, or right-click the expander under its name in the rail (keyboard: Shift+F10). **Put descendants on leave** moves eligible team members together, with one Undo. Protected members stay visible. **Retire descendants** reviews the full team, including named forks and agents on leave, not just the visible rows. Neither action targets the lead, detached branches or hidden side threads. If the team changes, retirement is refused rather than silently changing the selection.

**Clean up inactive agents.** Owners can open **Leave → Clean up inactive agents**, choose hours or days and review a one-time retirement. The threshold is inactivity, not time on leave: it starts at the latest of creation, the last entry, run completion or becoming idle. Cleanup considers all of Leave, even unread records and agents outside the search results. Stopped and interrupted agents on Leave can qualify without being resumed. Retirement cancels event waits and periodic wakes. Queued messages do not protect stopped agents. Retirement quietly notifies surviving local agent senders of undelivered direct messages; system notifications need no reply. A waking message to a runnable agent still blocks retirement. Cleanup also skips pinned or snoozed agents, owners of extensions, agents with live work or open questions, and any parent whose retirement would include an ineligible agent. Expand a reason under **Skipped** to see names. The preview counts each skipped agent once; the host rechecks eligibility before retirement.

**Automatic retirement** is off by default. Older rules still skip stopped, interrupted and waiting agents until you confirm **Update automatic retirement**. Enabling it confirms the same rule for current and future matches without further prompts. This browser checks once a minute while connected; it is not a background job on the host. The setting is local to this browser, owner and workspace, not synced between devices or desktop launches. Use **Turn off** in the same panel to stop it. Restore an agent to exempt it in this browser, or pin it for the workspace. Retirement itself is permanent for everyone.

## Agent tools

The system prompt follows the preamble of the Freehand harness ([docs/research/freehand.md](research/freehand.md)): the agent's name and host; the host is a minimal loop and nothing else is decided for the agent; its aim is to do what is asked efficiently and accurately; its stack is a file it can edit, which the host never shortens, and good context management keeps it focused; how to query history and where its model file is; how messages and host facts look; the `curl` call that reaches the host's HTTP API and where views, operations and services are described; the host line on each request; and that a reply without a tool call ends the run, which a waking message or host fact starts again. The core tool families are:

| Tool | What it does |
|---|---|
| `bash` | Run a command and wait for its end: `timeout`, `load`, `expect`. |
| `monitor` | Start asynchronous shell work, default wake on exit; opt into structured events or lines. |
| `terminal` | Open, type into or read a host-owned PTY. |
| `peers`, `transcript` | Find visible agents and hosts; read permitted history or one exact reference. |
| `spawn` | Start a fresh agent with a first message from the caller. |
| `fork` | Start an agent that shares another agent's history through one entry. |
| `send` | Queue peer mail; request, answer or explicitly wake for actionable handoffs. |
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
| `decision_update` | Append an [evidence-linked update](decision-updates.md) to a resolved decision. |
| `elicit`, `elicitation_get`, `elicitation_cancel` | Send a one-way notice, ask or revise a [decision](elicitation.md), read the record or withdraw the question. Use `send` to publish advice to `decision:<id>`. |
| `attentiveness` | Set or disable a persistent trajectory idle-wake interval. |
| `task_usage` | Read task and descendant usage and budget envelopes. |
| `state`, `lock` | Atomic versioned state transactions and snapshots; shared/exclusive advisory claims, sets and leases. |
| `checkpoint` | Save durable memory and commitments; optionally reset older working context. |
| `stats` | Examine recorded coordination and usage metrics. |
| `introspect` | One read-only SQLite query over the workspace's records; `params` bind its `?` placeholders. |
| `verify` | Check a file with TLC, Apalache, Alloy or Lean. |

Use the [current tool vocabulary](tool-vocabulary.md) in scripts and views. Historical records and existing SQL names are unchanged.

The host-supplied model declarations are authoritative for parameters and defaults; consult the [operation schemas](reference-schemas.md) for the current browser and native schema inventories. See [host reference](host-reference.md) for operation availability and script integration. See [the process substrate](process-substrate.md) for event waiting and coordination examples, [coordination projections](coordination-projections.md) for stable SQL views, and [task workspaces](task-workspaces.md) for optional cwd selection.

## Understanding

**Read a reply.** Click an agent in Nucleus. A working agent opens on **Turn**; otherwise you start on **Results**. A yellow dot beside Turn means the agent is working. Switch tabs with `[` and `]`. In Results, use → for older answers and ← for newer ones, or swipe. Press Shift+← to jump to the latest reply or report. Page 1 is newest. A `+` means there’s more history to load. A new answer won’t take over the page you’re reading. **Open conversation** goes to the displayed answer. Reading in Nucleus doesn’t mark replies read in Catch up.

**See the input.** Results shows the request above the answer, plus the latest human follow-up the agent received before that reply. **Show all** expands long text and intervening messages in order (first and latest 11 for long exchanges). **Collapse** hides the text for that reply. A message delivered in a new turn won’t appear on the previous answer. For additional wake messages, including what resumed a wait, choose **Input** beside the timestamp. Turn previews what started the run. The wake viewer shows up to 12 messages per batch.

**Inspect pictures.** Pictures in inline views start compact. **Larger image** and **Compact image** change the preview size across a set of tabs. Click a picture or choose **Expand image** to inspect it in a full-window viewer. Use `f`, `1` or `2` to fit or zoom to 100% or 200%. **Esc** returns to your place. Drag on the inline picture to mark a region for a comment.

**Write while reading.** The draft and map controls start folded. Choose **Show composer** or press `/` to resume writing. **Hide composer** folds them away without losing your draft. **Esc** closes the reader and restores the map. You can scroll with the wheel over the surrounding map or tabs as well as over the reply.

**Watch a turn.** **Turn** follows the current or latest run. Sending a message to the focused agent in Nucleus opens Turn automatically. **Send and next** keeps moving to the next conversation instead. If you’re watching Turn when the agent finishes with a new reply, **Results** opens that reply automatically. Counts and elapsed time start over on a new run, including a resume after a wait. Hover over the chart or focus it and use the arrow keys to inspect the last 96 steps. **Recent tools** shows a short gray hint such as the command or recipient beside the tool name. Select a tool result to open its place in the conversation. Traffic counts local deliveries per recipient, so a single send to three agents counts as three. Inbox shows recent arrivals and marks pending messages separately. Choose **Results** to return to your reading place.

**Inspect an agent.** **Details** shows the focused task and team alongside the agent’s own lifetime runs, model steps, token usage, cost and most used tools. Context shows the latest request against the model window. Cache hits are the share of all input tokens read from cache, including uncached input and cache writes in the denominator. The charts show up to 64 recent requests or steps, newest on the right. Hover a bar for its value.

**Read a report.** Local owners can choose **Supervisor** in the agent reader for investigations of that agent. The tab dot is yellow if the last completed turn has no report and green once Supervisor has reported on that turn. It tracks review, not whether you’ve read the report. The crystal at the lower right of the map opens workspace reports, regardless of which agent is in the center. A yellow dot beside it means you haven’t opened the latest workspace report here. Reading it on the map or in Supervisor clears the dot. Use ← and → to move between reports. Supervisor’s final answer is the report. The host keeps the scope and history; nothing needs to be tagged or published. Earlier publications remain available as historical records. Reports aren’t requests. Use **Needs you** for questions and decisions that require action.

**Watch Supervisor.** Open **Supervisor** in the rail or at `/supervisor`. Start with the latest workspace report or select an investigation from history. Search and filters cover the full archive, including older reports and steering messages. History loads summaries 100 at a time; **Load older reviews** adds the next page of matches. Open a review for its full text and activity. Inspect what triggered it, how long it took, usage and steering messages to workers. Delivery isn’t proof the worker acted on the message. A review’s subject tells you what Supervisor was asked to investigate, not every agent it examined. Choose **New review** to request a workspace or agent investigation. To browse the separate observation log, search for **Observations** in the command palette or visit `/observations`.

**Who reviews the work?** Each installation (machine and OS user) has one persistent background agent, Supervisor, shared across working directories. Each review asks it to look broadly before choosing where to dig deeper. Workspace reviews connect recent human requests and decisions with activity across working directories, including quiet or stalled work. Agent reviews reconstruct the goal independently, look for related work beyond that agent and test what was delivered against the goal. These are investigation instructions, not a guarantee of coverage. It can read transcripts, check artifacts and delegate work. Supervisor and its descendants don’t appear in the agent list or peer discovery and can’t receive direct mail from humans or outside agents. Workers explain decisions in their own transcripts; no separate handoff is needed.

**When reviews run.**

- When a worker finishes a run addressing human input, the host queues a review of that agent. Waiting or interruption doesn’t count as finishing. The queue preserves the triggering run and reply, when there is one, even if another agent finishes or the same worker replies again while Supervisor is busy.
- **16,000 output tokens combined** across workers trigger a workspace review. A separate ten-minute clock checks active work, including a worker inside a synchronous Bash call. If Supervisor is busy, repeated ticks count as one outstanding check while workers remain active. The clock stops when workers are idle. A `select` wait, an open terminal or a detached monitor alone doesn’t keep it running. Supervisor and its descendants don’t count toward these triggers.
- Reviews run one at a time. Manual requests take priority. When both kinds of automatic review are due, agent and workspace checks take turns. A wait for a delegate is part of the investigation. An interruption or a run ending without a final answer can leave a record without a report.

**How this can change the work.** Supervisor’s direct `send` wakes an idle worker by default, even after a final reply. This can start a billable run. It does not override holds, admission controls or an unmatched `select`. Explicit `quiet: true` or `wake: false` still queues mail. Task broadcasts and messages from Supervisor’s helpers retain ordinary peer defaults. Steering is peer advice, not human authorization. Supervisor is asked to revisit interventions, learn from corrections and report what changed. It can also delegate or ask you for a decision. To unblock work, it can use Bash to terminate a stuck process and check that the worker resumed. The timer itself never kills anything.

**Access and cost.** Supervisor runs automatically, even when the browser is closed. It starts with the host’s default model. It has ordinary tools, including **unsandboxed Bash as your OS user**. Conversations, files and command output can reach the model provider. One investigation can involve many billable calls. **Stop all** pauses automatic reviews across restarts until an owner chooses **Resume Supervisor** on the Supervisor page. It doesn’t retract mail or reports.

The reports and review controls are for local owners, not members or network peers. This is not a privacy boundary for agents: `introspect` can read `supervisor_reviews`, transcripts and legacy `supervisor_publications` in `workspace.db`.

<!-- markdownlint-disable-next-line MD033 -->
<a id="prompt-library"></a>

## Spellbook

A spell is reusable language you choose to put in a message. Open **Spells** in the composer to browse by situation. **Preview** shows the incantation and its other names without touching the draft. Choose the spell itself to insert its current text. You can also type `/` in the composer or use the `⌘K` palette. Add your question, change the words, choose the recipient or attach evidence, then send as usual. Insertion alone never sends a message or starts an agent.

In **Settings → Spellbook language**, choose **Verbs** (default), **Conversation**, **Concepts** or **Magic**. This changes the displayed names of bundled spells. All four names and the original filename stem remain searchable. For example, `/consult`, `/fresh-eyes`, `/independent-judgment`, `/summon` and the original `/second-opinion` find the same incantation. Custom spells keep their filenames. If names coincide, check the source beside each result.

The browser inserts the literal Markdown body, not a parameterized template. The host records the message you send, not an invocation. It doesn’t put the book in the system prompt, interpret slash names in messages, or run spells automatically. An agent can read accessible files like any other text. Review unfamiliar instructions before sending them.

Spells are discovered on demand from direct `.md` children of four directories:

- Core: shipped with Apple Pi, available in every workspace without setup.
- Personal: `~/.pi/agent/prompts/*.md`.
- Workspace: `.pi/prompts/*.md` in the current view’s directory. An agent page uses the agent’s directory; Codebase and Git use the displayed project. When starting a new agent, its directory selection takes precedence. Relative `@` file suggestions use the same directory and also show the task directory when applicable. Picked files retain their absolute paths.
- State: `<state dir>/prompts/*.md`, normally `~/.apple-pi/prompts/*.md` (uses the actual `APPLE_PI_STATE_DIR` when configured).

To add a spell, save a file such as `ordinary-day.md` in a personal, workspace or state directory. The name comes from the file; the optional YAML `description` helps people find it.

```markdown
---
description: Find the small friction that adds up over a working day.
---
Where am I doing the same small thing a hundred times because
it was too easy to do once to be worth fixing?
```

See [The Spellbook](spellbook.md) for ways to combine and write spells. The [bundled collection](../src/prompts/) ships with Apple Pi; copy one into a custom directory to make it your own. The browser’s [names and shelves](../src/core/spellbook.ts) are separate from those files. Pi’s native terminal UI discovers the same Markdown files as prompt templates under their original filenames, not the browser aliases. Existing Pi directories, `/api/prompts` and file IDs are unchanged.

Some of the original entries drew on [Matt Pocock’s skills library](https://github.com/mattpocock/skills/tree/9169c92c5e536f285f006f878095963b4afc675e/skills). The distinction between handing off an investigation and passing on only a result owes much to Paradigm’s [Swarm Scaling Laws](https://www.paradigm.xyz/writing/swarm-scaling-laws).

## Agent-made views

An agent shows the human a view with a JSON or HTML file in an `instruments/` folder belonging to a task, agent or shared workspace, or with a fenced `view` block in a reply or message. File views are revisioned; inline views are frozen snapshots. JSON views use host components and may draw live data; HTML pages use a sandboxed frame and the `applePi` kit. The generated `<state>/reference/views.md` is the version-specific authority for components, examples and props.

Start with the [view workflows](view-workflows.md) for a minimal view and service, checker invocation, paths and lifecycle. Then explore the advanced [Activity Factory recipe](../examples/activity/README.md) or [install it in a workspace](activity-factory/install-in-workspace.md): a collector under `Triage/services/` commits a notification, wakes its owner, and hands useful work to Coordinator; a view shows what happened.

Trust:

- Host chrome stays outside the view frame; the info control identifies a view's author, file and revision.
- **Displaying a file view can execute owner-authorized host commands.** JSON `run` sources and HTML `applePi.run` requests can launch ordinary host commands while a view is shown. The HTML iframe sandbox is not a sandbox for those commands. Only open views from trusted authors.
- Human-authorized operation proposals are different from owner-authorized data-source commands: by default the human reviews and commits proposals in the composer. **Act directly** permits proposals from one file revision to execute immediately as the human; a rewrite requires renewed permission. A view button alone does not grant human authority. Choices record immediately but do not themselves wake agents or start work.
- View errors can be reported to their authors; see [view workflows](view-workflows.md) for failure and notification behavior.

## The workspace

- **Top bar.** Host identity and state, the Bash meter (the human can change the budget), spend, theme, the count waiting for the human, and **Stop all**. The host's own controls are host chrome and keep working when a view breaks.
- **The score.** A strip under the top bar: a lane for each agent that worked and one for the human. When the lanes would be too dense, each top-level agent's lane carries its whole team. Ticks mark waits, failures, forks and checkpoints. `/timeline` is the full view.
- **Needs you.** Free-text and structured questions and services that wait to start, oldest first. `n` opens the sheet with the evidence and the host's controls to answer a question or manage a service. **Dismiss** permanently closes a question without sending an answer or waking an agent. The workspace keeps the record, but it no longer counts as pending. For services, **Leave** keeps them stopped. Choices in a view stay in that view; they don’t add an item here or trigger a notification.
- **The rail.** Agents as a tree by origin, each under the agent that started or forked it. A subtree that is all quiet folds to one line. Navigation lists Nucleus, Time, tasks and workspace views above the agents. It keeps pinned instruments and up to five recent unpinned instruments visible, with a searchable list for the rest; commands, terminals and browser tabs are in Machine below them. Collapsing the rail keeps the same destinations and actions in a scrollable icon strip; hover for labels.
- **Drag an agent** onto the main workspace to open its record in a split. This also works for remote and shared conversations. Drop above or below a sibling on a machine you own to reorder their branches in this browser. Order is separate for each machine; a drag never transfers agents between hosts. To detach an agent, choose **Detach** from its menu or drop it on the **Agents** heading or beside a top-level agent. Detachment is permanent across the workspace. The agent appears like any other top-level agent and stays independent when its starter is stopped or retired. Its transcript is preserved.
- **Settings.** Open Settings at the bottom of the rail or from the palette. Choose a color palette from the previews, then select Light, Dark or System. The top-bar switch changes mode without losing your palette. You can also search for a theme by name in the command palette. Settings also lets you preview or mute notification sounds and enable desktop notifications. Sounds play for final replies from agents you have messaged and non-quiet messages explicitly sent to you. Browser audio needs an initial click or key press. Settings are saved in your browser or, in the [desktop app](desktop.md#desktop-behavior), per workspace.
- **The floor and the bench.** `/floor` shows active agents as desks, or as rows when they do not fit (`v` toggles). Initial placement is by need, then roster order. In desk view, quiet agents not kept on the floor by a pin or recent activity sit on the bench under it.
- **An agent's record.** `/agent/<name>`: one column of entries. Tool calls are past-tense lines with output on a rail. Each open turn has one readings line summarizing its inferences; an inference's mark expands its own readings. From an entry you can fork, rewind to a complete conversation message, attach it, send it, or open what the model saw.
- **Choosing an agent.** Agent pickers show conversations you’ve messaged, with top-level agents first. Within each group, the current project and your recent messages take priority. Search by name (including skipped letters) or purpose. For someone you haven’t messaged, type the full name or at least its first four characters. Side-Threads stay with their source. Use ↑/↓ and Enter to choose, or Escape to leave the current choice unchanged.
- **The composer.** One field. `@` addresses agents, tasks, files or a new agent; writing to a new agent starts it. Picked lines and entries travel as exact references. Paste images directly, drop files on the composer, or use **Add attachments**. Images appear in the message and are passed to image-capable models; other files are available to agents as local files. Attachments survive with the draft until sent or removed (up to eight files, 10 MiB each and 20 MiB total). Sent attachments remain downloadable from the record.
- **Split right.** Keep two workspace views open together, or inspect a citation, inference stack, stack comparison or exchange alongside the current view.
- **Collect across conversations.** Click the agent beside **To** to anchor that draft in this pane. Or right-click an agent in the sidebar and choose **Anchor composer** without leaving what you’re reading. Open other chats, select an entry and press `A` or right-click **Attach**. The references go into the anchored draft, not the chat you’re reading. **↗** returns to the recipient. Sending keeps the anchor; click **Anchored** to resume following the open chat. Each chat keeps its own unsent draft. Explicitly choosing **Write to** or reopening another draft releases the anchor, as does reloading. Anchors do not cross machines or split panes.
- **Find context** in an anchored composer starts with each agent’s latest reply. Search conversations and task messages, use ↑/↓ and Enter to select, then keep searching. The selection count shows your picks in order. **Cancel** or Escape discards the selection; **Attach to draft** adds references to the whole entries or messages, not just the snippets. Nothing is sent yet.
- **Review** shows the recipient, send order, exact references and previews. Move references up or down or remove them; changes apply immediately to the draft. Numbered checkmarks beside attached entries follow that order. File previews read the current file on request, not an archived copy.

- **Codebase.** `/files` is a separate place for exploring, editing and reviewing files alongside agents; the Floor is unchanged. Open folders on demand, click a file to preview it, double-click or edit to keep its tab, or use Find file (`⌘P` / Ctrl+P within Codebase) to reopen a recent file or fuzzy-match a path. The finder uses fzf ranking and highlights the matched characters; type `'term` for an exact term or `!term` to exclude it. Arrow keys select a result, Enter opens it, and wider windows show a read-only preview. Use **Chat** to select a teammate to open their conversation beside the editor and address the composer to them. Each conversation has its own draft. **Chat → New agent** opens a separate draft in this project. Send to start the agent and open its chat beside the editor. Use **Attach message to Codebase** on an entry to cite it in the editor draft. Changes opens the full Git workspace without changing who the draft is addressed to.
- **Task pages.** `/task/<id>`: title, status, the description `task.md`, the task's files one folder at a time, links to and from it, participants, messages and the task's views as tabs.
- **Browser tabs.** `/browser/<id>`: watch the page, take or release control, hide the pane or close the shared tab.
- **Terminals.** `/terminal/<id>`: watch, take control (private while you hold it) and give it back, resize, interrupt, hang up.
- **The palette.** `⌘K` (Ctrl K) goes anywhere or does anything; Tab searches every record. `?` lists every key; each place prints its own key hints.

### Nucleus

Open **Nucleus** in the rail or at `/nucleus`. It is also the starting view at `/`. Local owners can open [Supervisor reports](#understanding) here. Light mode shows a glass moon on a white, ink-lined astronomical chart. Dark mode shows a luminous lattice against a star field. Nucleus follows your light or dark setting, including system changes when you choose **System**. Changing the workspace palette doesn’t change the scene.

To see the desks, search for **Floor** in the palette or **Split right**, or visit `/floor`.

Double-click an agent in the rail to center it in **Nucleus**, or choose **Open in Nucleus** from its menu. A single click opens the agent’s record. The address `/nucleus` remembers your last center and lens for this workspace. If that agent is gone, it chooses a new group. `/nucleus/<agent>` always requests that agent. Use the name at the upper left to search by agent, task or purpose. Untouched children stay on the canvas but out of the initial picker. Type a full name or a four-character prefix to find one. The figure in the middle warms as it works. Small lights represent running or queued commands, and a gold ring marks a request for you.

- **Orbit** shows who’s involved with the center, up to 12 agents at a time. Named waits in either direction come first (a wait can have alternatives), then current delegates, shared tasks in focus, active branches and recent direct mail. Completed delegates and forks stay in their parent’s Orbit until Leave, with the newest results taking the remaining seats first. A direct message alone links agents for ten minutes. Hover or inspect to see why someone is here. When there are two rings, the stronger ties sit inside. An agent can be alone even in a busy workspace. Readers of a [shared agent](network.md#shared-orbit) can open its Orbit and see each other’s focus and pointers.
- **Gravity** maps your workspace as several orbits. Agents with their own crews anchor a system; links between systems show delegation, shared tasks, recent messages and waits. A dashed arrow points from a waiting agent to a possible dependency. With alternative wake conditions, not every target has to finish. Inspect the agent to see wait targets outside the picture.
- **Constellation** adds agents from online machines, including other owners’ readable agents. Each machine has its own region and label. Family links show readable branches. A mail link between machines means your workspace saw a message between those agents in the last ten minutes. Dotted proximity lines just connect nearby orbits; they do not imply communication. Select a network agent to open its Orbit. If you have no local agents yet, choose **Explore Constellation**. **Live** opens recent signals for the visible group. Message and tool events are collected while Nucleus is open.

All three lenses hide local agents on Leave from the map unless you center one. You can still look them up in **Find agent**. Click a miniature constellation or use **Agent groups** to expand a crew, a group of forks or the remaining agents. The group button now lists all members, including those beyond the visible limit. Click the group name above the orbit to collapse it.

Hover for a preview. Drag and release a satellite to send it swinging back into orbit. Select an agent to [read their reply](#understanding) and address the composer to them. Choose **Details** to inspect the agent. The inspector keeps questions in **Needs you** actionable and shows the focused task, blocker, lifetime usage and direct teammates. Select a teammate without moving the center. Expand **Commands** or **Original instructions** for the raw details, or choose **Open conversation** for the full record. Double-click an agent or choose **Center** in its inspector to move it to the middle. Use the up arrow beside the name to zoom out to the parent, or the ellipsis to jump to an earlier ancestor. Press `l` for labels, Space to pause motion without pausing work, or `/` to write. Escape closes the inspector, collapses the expanded group or leaves immersive mode.

Press `i` for immersive mode. After a few seconds of inactivity the controls, labels and pointer disappear. Move the pointer, tap or press a key to bring them back. The speaker button enables quiet tones for births, returns, messages and requests while Nucleus is open. Sound starts off and is separate from workspace notifications.

**Replay activity** reconstructs up to the last hour for the visible group from sampled entries, inferences, commands and failures. Scrub or play the recording, which shortens quiet gaps. It does not reconstruct past wait conditions or message traffic. Close replay to return to live activity.

### Catch up

Click the bell to see **Needs you**, unread replies and recent history without leaving your work. Choose a question to answer it. Choose a reply to read it, including its charts and interactive choices, right in the popover. Type a reply there (Enter to send, Shift+Enter for a new line), **Expand** for a wider view, or **Open chat** to see the surrounding conversation. An unsent quick reply stays with that notification until you reload or close the workspace.

![A notification with a comparison chart, a follow-up choice and a reply field](screenshots/notification-reader.png)

Press `b` outside an editor or choose **Catch up** to read the full replies together. Pending requests come first. Answer local questions inline; a request from another machine opens on its owner. Deferred questions come last in that queue.

![A pending question with inline answer controls and a conversation index](screenshots/catch-up.png)

Each conversation shows its latest reply per task, with older replies folded underneath. On wide screens, **In this feed** jumps between conversations. Reply directly below an answer, or Shift-click **Open chat** to see the conversation beside the feed. New arrivals wait behind **↑ New replies** so they don't interrupt your reading.

![The reading feed with a chart, earlier updates and a follow-up field](screenshots/catch-feed.png)

The bell and rail count unread replies, not outstanding decisions. A reply counts as read when you open it in the bell or pause on it in the focused feed or chat. Folded replies stay unread. Read replies stay in place on this visit. **Mark all as read** in the bell covers older pages too, without answering a question or waking anyone. Read status is stored per person in the workspace.

Replies are for your messages on this host. An agent pausing to wait doesn't notify you; the answer when it resumes can. Internal agent messages, side threads and routine host status changes stay out. A failure on your request can still appear.

**Details** holds timings, costs, command outcomes, references and structured results. **Follow work** opens the trail for the triggering message. To share several replies, use **Select replies** and attach them to a draft. Choices use the original reply; views from `exit`, `yield` or retired agents are read-only. Safe mode shows source instead. In the expanded reader the composer addresses the original agent if still active.

![An expanded reply in Catch up with a comparison chart and a follow-up choice, using example measurements](screenshots/catch-up-view.png)

### Work across machines

Apple Pi runs on its own without a hub. If your host [joins a network](network.md), sign in to that host as usual. You don't need a second sign-in or browser pairing for each machine. The hub connects hosts; each agent still runs on its original machine with that machine’s files, tools and history.

- **Mine** groups your agents by machine. Filter by machine or search the rail. Open an agent for its normal conversation and controls, or choose **Workspace** above the conversation for that machine’s full workspace. **Start an agent** lets you pick a machine before choosing a working directory and model. Use **Workspace** or **+ New** just below a remote machine’s name to open it or start there directly. Fold a directory to hide its agents, including its **Leave** group. Expand **Leave** to restore an agent. If a machine goes offline, its last known roster may remain visible, but work doesn't move to another machine. You can still use your local host.
- **Next unread** (`u`) and **Send and next** in the main conversation include your other connected machines. Snoozed agents and agents on leave are skipped. Press `n` for the oldest **Needs you** item; the form opens on its own machine. Press `f` to filter the rail when no entry is selected, or `⌥↑` / `⌥↓` to switch agents. Shortcuts like `u` stay ordinary text while typing.
- **Right-click**, press `Shift+F10`, or choose **More** on a row for actions. Use `p` for pin, `d` for leave or restore, and Shift-click for a split. Drop files on an owned row to attach them to that agent’s draft, not to send them. A copied link includes the machine and agent ID; it doesn’t grant access.
- **Shared by …** groups other people’s shared agents by owner and machine. **Read only** lets you inspect a conversation. **Read & write** also lets you send a message, which may wake the agent and trigger work. Use **Comment in conversation** to discuss an open question. A comment doesn't answer it or give you the owner's controls.
- **Network sharing** in the agent header (under **Record details** on narrow screens) controls access for everyone else on the network, including their agents. New agents start private; a fork of a shared agent starts shared read-only. Check past messages, tool calls and command output for secrets before sharing. Switching back to **Private** stops future access, but doesn't recall earlier copies or change existing forks.

### Edit files with agents

![The Codebase view with a file tree and editor](screenshots/live-codebase.png)

Codebase starts in the current view’s directory: the selected agent’s base from Nucleus or its agent page, or the launching directory from the Floor. Click the folder name in the header of **Codebase** or **Git changes** to browse the host computer. Jump to Home, the launch folder, recent projects or an agent’s directory. Click a folder to enter it, use the breadcrumbs to go back up, or filter by name. **Hidden** includes dot folders. Only **Open folder** changes the project. This updates both tools together, including split tabs on that host. The rail and palette remember the choice in this browser tab. Back restores the previous location. Existing agents keep their working directories, and switching folders never shares the new folder with an existing code session.

The explorer, search and live updates follow that location, but open buffers and pending saves stay bound to the original directory. Return to that folder in the same pane to recover an unsaved buffer before reloading. If the directory disappears or is replaced, saving fails rather than writing to a different checkout. Codebase respects Git ignore rules when browsing and searching and excludes Git/Apple Pi state, dependency directories and symbolic links. The initial editor handles regular UTF-8 text files up to 1 MiB, including line endings and a UTF-8 BOM. It does not create or delete files or expose a language-server or extension runtime.

- **Search text** (`⌘⇧F` / Ctrl+Shift+F within Codebase) runs ripgrep over saved project files. Type literal text or toggle **Use regular expression** (`.*`). The finder shows matching lines and, on wide screens, a read-only preview. Enter opens the selected result at its line and column without replacing any unsaved buffer. This uses an installed `rg` on the host (`PATH` or Pi's managed binary directory); matching respects ignore rules and skips private workspace state, dependency directories and symlinks.
- **Save** (`⌘S` / Ctrl+S in the editor) writes the draft through the host, checking the observed file revision. Dirty buffers and their tabs stay in memory when navigating to another place. Closing a dirty tab requires an explicit discard; unsaved text is not durable across reload, shutdown or a crash.
- A clean open buffer reloads when the host observes a new revision on disk. **Review update** compares the previous revision with the one just loaded; dismissing the notice leaves that comparison available. The notice does not identify an author. If the buffer is dirty, Codebase retains the human draft, displays a conflict and blocks saving until resolved. Compare shows the current disk text against the draft. **Keep draft** uses the newly observed disk revision as the base, without writing; **Use disk** replaces the draft. Save is a separate explicit action. The host rechecks the revision on save; unrelated external processes still do not share an atomic filesystem compare-and-swap lock.
- **Compare** in the buffer shows its current draft against the saved base, or the most recently observed prior revision after a clean update. Git changes remains the place for full repository comparisons and staged/untracked changes. The editor is a Pierre component, not a full IDE.
- **Ask** starts a separate Side-Thread with an existing agent’s context, or choose **New agent** to start a fresh conversation in this project. Click **?** on a file or folder, use **Ask** in the buffer, or select saved lines and choose **Ask about Lines** from their menu. Check the scope and agent, then submit. The fork is asked not to edit; the original agent isn’t interrupted. Folder questions share a path, not a snapshot. File questions cite the saved revision. The tree counts questions beneath each folder, and **Ask** shows earlier threads. A line preview opens its thread beside the editor and only appears on the matching saved revision.
- **Discuss** attaches the current saved file and puts the cursor in the draft. With a selection, use its line menu or `⌘⇧Enter` / Ctrl+Shift+Enter to attach just those lines. Unsaved text can still be copied, but cannot produce a saved-revision reference. Nothing is sent until you send it. Codebase keeps a separate draft for each selected teammate and one with no recipient; choose a teammate or use **Mention** before sending. The Apple Pi button opens the composer without taking space from the editor when closed. Hover to peek, click or press `/` to write, and press Escape to hide the composer without discarding a draft. Drag the button to move it, or use Alt+arrow keys while focused; Alt+Home restores the bottom-right position.
- Right-click or use `Shift+F10` on an editor line, file tab, or tree row to see actions for that target. Tabs offer keeping a preview, revealing the file in the tree and closing the tab; files and folders offer path actions. **File actions** next to Save can reload the disk revision or copy a saved reference. On narrow workbenches, **Files** switches between the tree and editor instead of putting the tree above the code.
- From a file citation beside the work, **Open live in Codebase** opens the current workspace copy. The original citation stays in its side tab. On a narrow screen, **Return to code** switches back without closing side tabs or losing the draft; the Codebase composer remains available on both screens.

On a network, use **Sessions** to [edit a shared draft with other people and their agents](network.md#edit-together-in-codebase). Invite several machines at once or open a session to everyone on the network. Share the **Current file** or choose **Entire repository** for on-demand access to tracked files under the displayed root, even without an open tab. Use **Browse repository** in the live editor. Your local explorer, search and chat stay local.

### Compose and inspect

- **Send and next** (Ctrl/⌘+Enter) sends to the current recipient and moves to the next unread agent after success. In Codebase it switches the teammate without leaving the editor workspace. For new agents, **Start and continue** retains a fresh agent's model settings for the next prompt. Ordinary Send remains available.
- **Prompt stash** (Ctrl/⌘+S) parks a draft for later. Restore it as originally addressed or explicitly restore it here. Large text pastes offer a choice between keeping the text inline and attaching it as a text file; the attachment follows the ordinary upload limits. When composing for a new agent, choose additional models to start independent agents with the same prompt. Each accepted launch is recorded; a partial refusal is not an atomic rollback of already-started agents.
- **Usage history** opens from the spend meter. Choose a period and group by agent, task, model or UTC day, and refresh explicitly. The dashboard shows recorded spend, token and cache metrics, daily trends and a grouped comparison. Its detailed table retains responses, dispatches, errors, token and cache counts, and estimated context sizes; coordination counts have their own visual summary. Task attribution uses the directly owning task at dispatch, not current participation. Unknown measurements and bounded-history omissions are identified; recorded spend is not a provider invoice. The live header total and historical sample cover different populations.
- **Host performance** inside Usage history is available to owners. Expand it during a slowdown and choose **Update performance** for a fresh sample. The current and previous minute show event-loop delay beyond a 20 ms sampling interval, garbage collection where supported, and completed HTTP response times by category. Compare those with model stream gaps and database queues: a gap between SDK events alone does not establish network trouble. These measurements stay in memory, reset at restart and are independent of the selected usage period.

#### Host performance diagnostics

The bundled inspector reads `GET /api/diagnostics/performance` with an owner browser session. Members and agent tokens cannot read this internal endpoint. It does not return model text, error strings, identifiers or request paths. No background UI refresh is needed to record a failure.

- `current` and `previous` are the current and last finished minute windows. Loop, GC and HTTP timings report `count`, `p95Ms`, `p99Ms` and `maxMs`; GC also has `supported` and `totalMs`. HTTP groups count completed responses, including errors; aborted requests are counted separately and dedicated streams excluded. `memory`, `events`, `streams`, `reports` and `writer` describe current resource use and cumulative activity.
- `incidents` keeps at most 16 SDK assistant errors, newest first. `kind` is `disconnect` for a recognized premature stream closure, otherwise `error`. `at` is Unix milliseconds, `gapMs` is the time since the preceding SDK event when known, and `reports` and `writer` are running and queued job counts at failure. User stops do not count as provider errors.
- Each incident compares the preceding interval (`previous`, absent as `null` at startup) to the one containing the error (`during`). Intervals target five seconds; `elapsedMs` is actual duration and `offsetMs` locates the error within `during`. If `complete` is false, update again after five seconds to include later observations. `loopMaxMs` is peak delay beyond a 50 ms sampling interval, `gcMs` is observed GC time, and unavailable measurements are `null`. Reader and writer deltas count completed and failed jobs, queue wait time at dispatch, and worker run or batch commit time at completion. Concurrent work can sum to more than elapsed time. These are host-wide correlations, not proof of what caused a failure.

### Git changes and review

- **Git changes** in the rail or palette opens the dedicated repository workspace (`/changes`). Git uses the worktree containing the selected directory. For a subdirectory, **Whole repo** identifies the repository: Git can show and stage changes outside the selected subtree, and a commit includes the whole staged index. Check the repository path in the footer: changing views does not redirect a pending action, and a missing directory or non-repository produces an error instead of switching to another project. The reference tree groups local branches, remotes and tags; selecting a ref jumps to its commit. Create, switch, rename and safely delete local branches using the branch controls. The colored history graph shows real parent and merge links, the working copy, commit subjects, authors, dates and ref labels. Find commits by message, author, ref or hash. History is bounded to 200 commits per read; choose an older boundary or ref to browse its ancestry. The selected commit shows its message, parents and changed files (choose a parent for a merge, or compare two explicit revisions). Initial commits compare against an empty tree.
- **Working tree** separates unstaged (index to working tree), staged (HEAD to index) and untracked files in collapsible groups, each with a nested folder tree. Expand or collapse directories independently; filtering reveals matching paths and ancestors. Stage or unstage a path or an explicitly listed group; filtering limits group actions to matching paths. Enter a commit subject and optional description to commit the entire staged index, not just selected or filtered files. Changes affect the real shared repository. Mutations check the observed repository, HEAD, branch and index, and refresh the workspace afterward. Staging reads the current file contents, not an earlier captured diff; other agents and external Git commands may still change the shared repository concurrently. No force switch/delete, reset, revert, push or remote mutation is offered.
- **Review diffs** by selecting a working-tree or committed file. The diff replaces the graph and takes the full available height; use the previous/next file buttons, hunk navigation, unified/split views or line wrapping. Expand diff hides the file list; return to History to browse commits again. Refresh captures a new patch and retains the selected path when possible. Patch evidence is an immutable snapshot, separate from the file-list read. Select lines and comment to collect feedback across patches, then Draft change review to put exact references and comments in the editable message composer. Choose a recipient and explicitly send; comments alone do not message agents. The same Git workspace and review tools are available in a split.
- **Ask** from the captured diff’s file controls or by secondary-clicking selected lines. The host automatically recommends one agent using exact recorded authorship assertions, possible edits, other authorship assertions, revision references, path mentions and Git author-name matches, in that order of evidence strength; supporting evidence and recency break ties. With no file match, it can suggest a workspace-local agent with related directory context or recent committed activity. Inspect the reason, ambiguity and limitations: the recommendation is context to ask, not verified authorship, and the fallback is not an author match. Ask a question about the exact capture. The retained answer appears above the patch and can open beside it, be attached, or drafted into a message for explicit delivery. Ask opens an ordinary fork at the latest committed cut (or the selected exact cut) with the same tools and a question-only instruction to explore without edits. The fork's internal name is not displayed as an agent rail item; its ordinary record and entry references remain available. The shared working directory is current, not an isolated historical checkout. An answer is not proof of authorship.

### Work alongside the record

- **Split right** in the rail or command palette opens the regular destination picker. Type to find a page, task, agent, terminal or instrument, then press Enter. You can also Shift-click a rail destination or use **Open in split** from its menu. The right pane runs the ordinary view, including the full agent chat or Git workspace. Links and the command palette within it navigate that tab, while a normal rail click navigates the left pane. Each pane keeps its own drafts. Drag the divider or use **Even split** to resize.
- Use **+** for another tab in the split. Click a citation in the work to inspect it in a tab. Close a tab with its ×, or use **Reopen closed tab** in the tab bar or palette. The URL keeps the open tabs and selected view across navigation and reload.
- **Side-Thread** on selected record prose opens an independent-assessment question alongside the exact quote and committed entry. It uses the normal fork runtime and tools with an opening instruction to freely explore without edits. The fork is shown beside the source rather than as a separate named rail agent; its ordinary answer entry can be attached or explicitly sent as a reference. **Fork beside** still opens an ordinary named fork in the split. Both share the current working directory, not an isolated checkout or an automatic merge.
- **Follow work** beside a delivered human message or in its entry menu opens a refreshable snapshot for this host. Select an agent to inspect the delivery or record, the operation to inspect its receipt, or a reply to open its result. A wake message was eligible at dispatch; another message may have arrived mid-run. A local spawn or fork receipt leads to the new agent’s first recorded run, which may have started later for another reason. Run outcomes and usage belong to the entire run. The trail follows structured tool receipts, not prose, inferred intent, or inherited history. It shows at most 24 steps, examines up to 256 tool results (skipping those over 64 KiB), and lists up to 12 direct links separately as assertions. Missing receipts, scripts and remote work can leave gaps.
- **Find in record** (Cmd/Ctrl+F or Find in an agent record) searches indexed entries in that record, including unloaded history. Enter or Down advances, Shift+Enter or Up goes back, and results wrap. Counts are matching entries, not occurrences; the search uses the same phrase and field semantics as the global record search. Selecting a match opens its relevant turn, group or thinking disclosure.
- **Evidence annotations** let you collect comments on selected prose, output lines, file lines and image regions. Secondary-click highlighted evidence (or use its existing selection controls) for contextual actions such as commenting, attaching or copying it. Comments carry exact evidence references into an editable draft; adding a comment does not send a message or wake an agent. Review the combined draft and explicitly send it. Existing diff review comments use the same draft-based approach.
- **Human attention snooze** in an agent context menu temporarily deprioritizes that agent in unread navigation and floor placement, without marking its record read or changing its execution. New urgent requests, failures and interruptions lift the snooze. Needs you and notification sounds remain independent. Snoozing is a local presentation setting, not agent attentiveness or a task hold.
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
| `src/main.ts` | Entry point: environment, model check, start, sign-in links. |
| `src/host.ts` | The owning host: agents, the system prompt, tools, request assembly, Stop. |
| `src/store.ts` | SQLite schema, migrations and record storage. |
| `src/context.ts` | `context.json`, `model.json`: write, adopt, reject, roll back; rebuild what an inference sent. |
| `src/stack.ts` | Stack checks and unanswered-call detection. |
| `src/bash.ts` | The `bash`, `monitor` and `terminal` tools: commands, line steering, expectations. |
| `src/shell.ts` | Process groups, environment markers and `endMarked`. |
| `src/admission.ts` | The host-wide load budget. |
| `src/pty.ts` | Host-owned terminals, control handoff and the private hold. |
| `src/tasks.ts` | `send`, `link` and the task operations. |
| `src/operations.ts` | One operation definition for tools, scripts and the human. |
| `src/verify.ts` | The `verify` tool and its engines. |
| `src/server.ts` | HTTP routes, identity and event streams. |
| `src/extensions.ts` | Agent-made operations and services in the web host. |
| `extensions/` | The native Pi extension: peers, editable context, tasks, records, human interaction and verification. |
| `src/instruments/` | The view library: catalog, components, validation, generated reference, checker, examples. |
| `src/ui/` | The web workspace (React); `src/ui/views/` renders agent-made views. |
| `test/` | `node:test` suites, the shared `harness.ts`, `demo.ts` and fixtures. |
| `scripts/install-engines.sh` | Installs the `verify` engines into `.engines/`. |
| `docs/` | Operator guides, reference, design and research. |

## Read more

Continue in the [field guide](README.md) or see the [native Pi extension reference](native-reference.md) for the separate terminal edition.

---

[Field guide](README.md) · [First session](workspace-guide.md)
