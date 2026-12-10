# A workspace the work can shape

**Status: historical design rationale**, written 2026-12-04 before the build. Not a current interface contract. Start with [README](../README.md) and [view workflows](view-workflows.md). The build now has agent-made views, host-owned terminals and the private step; the reactive inbox is a tested agent pattern. Where this note and the code disagree, the code wins; [spec.md](spec.md#where-the-build-departs-from-this-document) records the earlier reconciliation. Wati reports the operator's request and clarification in `communication:4c36da3f56460e2569c8fd364bb003cb40f065910ead310c96af64479a866d21` and `communication:0570265b36a63156b39c6c9fc8964a227f21a38fd95abf8d93f9d67bf6405c51`, 2026-12-04. The writer has not inspected the operator exchange directly. The [historical specification](spec.md) records the original proposed contract; this note explains its rationale, examples and evidence. The acceptance journeys below now run as tests in `test/`, except where that section says otherwise.

## The idea

A fixed dashboard with generated cards still decides in advance how all work should look. Instead, durable capabilities and material human intent let an agent make a task-specific *instrument*: a view suited to the question at hand. A human can use it, change it, discard it, or work without one. It may fill the workspace; no permanent panel layout is required. What stays dependable is ownership, Stop, addresses, authority, and the ability to recover evidence—not a particular arrangement of panes.

The substrate includes named trajectories (addressable agent histories), their exact ancestry and historical working stacks (the model-request context at earlier points), task focus and artifacts, SQL and grep, Bash, optional live pseudo-terminals (PTYs), `spawn`, `fork`, `send`, attributed `link` assertions and independent checkers. They are useful headlessly too. A view is one projection of those facts, not a new source of authority. A human canvas, a peer's SQL query and a future factory scene can point at the same object without looking alike or recording every gesture. A factory scene remains a future projection, not a factory workflow commitment.

```text
history + task artifacts + host facts  <--- exact references --->  task instrument
       |          |                                                    |
       |       SQL / grep                                    human selection + words
       |                                                               |
       +------ send / task record / chosen historical fork <-----------+
                       |                          |
                 reply + evidence           explicit host action only
```

The chosen json-render catalog supplies composable types such as text, selection, comparison, plot, input and exact reference—not a required vocabulary of roles, decisions or lifecycle stages. An agent consults the generated reference `<state>/reference/views.md` on demand and writes a JSON or HTML file in the task's `instruments/` folder with Bash. There is no additional agent tool, always-render rule or catalog prompt on every inference. The host owns rendering boundaries, PTY transport and authority; generated markup does not acquire privileges or change its own security. json-render may point to, open or present a host-owned terminal affordance, without receiving secret bytes or turning generated actions into keystrokes. Embedding and layout are open design details.

## Two-way expression, grounded in material

A saved UI artifact has a stable version. Consequential content resolves to an event ID or artifact revision and an appropriate selection—an option, line, byte or region, for example. A deliberate human gesture and a few words can therefore refer to the actual material, rather than a screenshot or label stripped of context. Carry those references into ordinary `send`, a task artifact or a deliberately chosen historical `fork`; connect the answer and evidence back to the same place. A sentence can be the best interface. Do not require a form, vote or new chat runtime for ordinary discussion.

Host-observed facts, an agent's interpretation, a human choice, another peer's endorsement or objection, and actual authorization and execution are different things. A new revision never silently inherits approval of changed content. Discarding a view does not discard underlying evidence or decisions. Invalid or unsupported views must leave a readable decision and its source reachable, with host controls available. A choice alone starts no build, push or deploy.

### Scene: a parser lab bench

Two agents disagree about a parser. Mira makes a temporary instrument showing the input bytes, each interpretation, the first differing byte and an actual checker result. The human selects the byte and the tool result and writes, “These don't agree.” Those selections resolve to the input artifact's revision and the result's event ID. Mira can answer with evidence or deliberately fork at a selected historical point for independent reasoning; the reply links back to the original revision and selections. The checker output remains distinct from either agent's explanation. This is an illustrative scene, not an existing feature or mandated template. A terminal diagnosis linked to an exact source event could be a better instrument for another task.

### Scene: choosing without manufacturing consensus

Mira presents A and B with actual previews, comparable tradeoffs and cited evidence. The operator chooses A at revision 1; Sol endorses A; Inez objects with narrow-viewport evidence. All three are attributed separately; an unanswered peer is not an endorsement. The operator can request changes, propose C or defer in prose. An objection links to the option and revision, does not automatically overrule the operator, and is not a veto. A claim of unanimity is not a host finding. No quorum, permanent CTO or 2/3 vote is implied. An optional side discussion may refer to the evidence and return a recommendation; it is not automatically a fork or a new agent. A revised proposal preserves the old record without moving agreement to changed content. A separate authorization is needed for action. See the [spec's decision-surface contract](spec.md#task-local-decision-surfaces).

## Scene: a replay-safe reactive inbox

Mira deliberately starts an authorized Bash collector for a provider feed. It polls with a source cursor, records source event/revision IDs and authorized scoped metadata or references, then rings a nonsecret stdout doorbell only after the data is durable. The line is not the payload: one line can announce a batch. The provider's content is source data, not an operator instruction. Neither the inbox nor the checkpoint captures credentials. This is a worked pattern, not an installed connector or a mandatory triage workflow.

```text
collector, explicitly started:
  acquire events after source cursor from the authorized feed
  transaction: insert fresh event/revision IDs idempotently;
               advance acquisition cursor with the accepted items
  after commit, optionally emit one short nonsecret line ending in a newline

agent, on a wake or explicit startup/resume:
  drain stored, unhandled items; inspect material and trace
  decide: no action, link to an existing task, send, create a draft, ...
  record each disposition separately from the acquisition cursor
```

A task-local SQLite database or ordinary files can hold this state; the transaction above can be replaced by an equivalent replay-safe order. If the collector crashes after commit but before stdout, the next explicit startup or resume drains the committed inbox. A repeated event or doorbell does not duplicate the accepted source item. Stable IDs alone do not make external actions exactly once: record and reconcile an uncertain effect before retry. This is not a second authoritative harness database, a required schema, a new tool or inference on every poll.

A deliberate owning-host quit stops the collector. Its portable task-local inbox, dispositions and cursor travel in the checkpoint, using a consistent SQLite snapshot if live; processes and authentication do not. Relaunch deliberately and catch up only within the provider's retention, making gaps visible. A push-only service may need a separately authorized receiver, not a magical endpoint or automatic daemon. The [spec](spec.md#reactive-intake-with-a-durable-cursor) states the guarantees; this scene suggests one possible workflow.

## Scene: a quiet one-shot reflection

After a change, Mira forks from the exact relevant entry with “Could this change be simpler?” and continues working. The fork can quietly send a candidate and its evidence, or a no-change result, then settle without waking her. When no owned work remains, its execution resources are released; its address and history remain resumable, with no further inference until a deliberate wake. Settling a turn does not stop an independently running owned watcher, retire the trajectory or erase its history. A watcher remains inspectable and cancellable through Bash or the host; deliberate owning-host quit stops it without a shutdown wake.

This is one optional use of `fork` and `send`, not a universal hook. A general post-settle check needs an explicitly running observer or supervisor of settled-turn/change events; it does not create automatic recursive reflection. The existing Bash expectation-mismatch behavior is separate and unchanged. See the [fork contract](spec.md#a-fork-can-settle-without-ending-its-history).

## A shared live terminal, only when needed

**Plain Bash is normal.** A PTY is an explicit, exceptional `bash` mode or target for human follow-up or an actually interactive foreground program, not a separate tool, default terminal, automatic popup, or numeric usage quota. The host-owned web terminal is a first-class human capability even if agents rarely use it.

A human or agent can list or discover accessible live terminals through the UI or read-only host facts/`introspect`. Create or attach explicitly through the host's terminal action or a `bash` PTY target; a query never starts a process. Each terminal has an opaque ID, host, working directory and session state. The ID is not a PID, trajectory or grant of authority. Attaching targets that exact existing PTY and its persistent shell or interactive foreground program, such as a REPL. The agent deliberately sends input, a command or an interrupt and observes output, cursor and continuation while the program runs. It must not inject a command into an unknown foreground program if the input target changed. A browser user can follow or reattach, paste, resize and interrupt, and explicitly give control back. Exactly one input controller holds control at a time; the handoff is visible, and background agents cannot interleave keystrokes.

Closing a view does not kill the terminal. Explicit stop or hangup and quitting the owning host clean up owned PTYs and workers. A fork or checkpoint restore does not clone or resurrect a shell, process, file descriptors or secret state. An old ID must never silently address a replacement shell after exit or host change; reconnect must not replay input or external actions.

PTY output is a terminal stream: stdout and stderr may be mixed, with echo and control codes. Accepted bytes, received output and a real invocation exit are distinct from an interactive prompt, redraw or the shell's last exit. Do not infer an exit or expectation-mismatch fork from a prompt. Ordinary Bash retains stdout-only line-steering and its actual-exit expectation. Long-lived PTY/process work counts against the existing host budget; typed characters and extra views are not new commands, and several trajectories cannot bypass admission through a PTY. Protection must still cover underestimated work. The build uses `bash` with `terminal`, `foreground`, `wait`, `release`, `hangup` and `private_step`, on `node-pty` and xterm.

## Private human handoff

An agent may ask a human to perform a private step, but cannot ask for or receive plaintext credentials. This is a trusted human-to-terminal path in the host web shell, outside generated UI—not a credential vault or automatic secret detector.

For a controlled CLI login, the host shows the owning host and intended terminal and foreground program. The human takes exclusive control and activates private input **before** typing. The human does not paste secrets into a shell command line. During the private interval, exclude sensitive input **and output**—including echo, screen, backscroll and buffer replay—from model access, other views and durable capture. No plaintext goes into Bash/model arguments, messages, context, terminal history captured by the harness, transcripts, SQL, event logs, browser telemetry, clipboard recordings, generated artifacts or checkpoints. A password field or echo-off alone is insufficient.

Record only an attributed marker that a private interaction occurred, with host identity and nonsecret state; explicitly share a selected nonsecret result once public capture can safely resume. If buffers or screen cannot safely resume public capture, use a separate private PTY or close it rather than leak through replay. The secret never becomes historical evidence. This boundary does not claim to contain malicious local processes or keyloggers, nor erase credentials the trusted target CLI itself stores.

## What to take from V1—and what not to import

These pinned V1 references are optional historical evidence; the [V2 contract](spec.md) can be implemented without a V1 checkout.

| Seen in V1 | Human value | V2 combination | Mechanism not imported |
| --- | --- | --- | --- |
| [Browser document review](https://github.com/z3z1ma/apple-pi/blob/cf90d8c871be0ab1a42aac84fa9bc14de7028f70/docs/browser-pages.md#markdown-review) anchors annotations to original text and returns verdicts without editing the file. | Feedback stays attached to what was read. | Versioned artifact, selected range, ordinary message and explicit human action. | The V1 sign-off page and its workflow. |
| [Captured review](https://github.com/z3z1ma/apple-pi/blob/cf90d8c871be0ab1a42aac84fa9bc14de7028f70/docs/code-review.md) retains exact source and findings from independent passes; approval is separate. | Independent reasoning remains attributable to the reviewed revision. | Exact source/event references, `spawn` or `fork`, `send` and retained evidence. | The V1 review queue, planning machinery and tools. A peer's advice is not proof. |
| [Ledger](https://github.com/z3z1ma/apple-pi/blob/cf90d8c871be0ab1a42aac84fa9bc14de7028f70/docs/ledger.md) gives each undertaking an open-ended, addressable directory. | Useful artifacts stay together without one prescribed format. | A task and its arbitrary ordinary files, addressable by references. | The V1 ledger lifecycle and directory convention as a required ritual; tasks and consciously invoked skills remain. |
| [tmux sidebar](https://github.com/z3z1ma/apple-pi/blob/cf90d8c871be0ab1a42aac84fa9bc14de7028f70/docs/tmux-sessions.md#the-sidebar) makes named agents and attention visible and jumps to their panes. | Find a trajectory and steer it. | Named addresses, live host facts and explicit messages from a web view. | Per-agent terminal panes, tmux sidebar or scheduler. |
| [Workplace embedded terminal](https://github.com/z3z1ma/apple-pi/blob/cf90d8c871be0ab1a42aac84fa9bc14de7028f70/docs/workplace.md#embedded-terminal) opens a real local PTY and preserves its directory while switching views. | Follow and interact with real shell work. | Host-owned PTY with explicit shared control and the lifetime above. | V1's page-owned terminal lifetime: reload, page crash or closing the app can hang it up. |

## Evidence and limits

[Sutton's Bitter Lesson](https://www.cs.utexas.edu/~eunsol/courses/data/bitter_lesson.pdf) is cited as motivation for leaving methods open to stronger models, not as proof that any particular V2 design wins. The [FreeHand paper](https://arxiv.org/abs/2612.02442), its pinned [call trace](https://github.com/microsoft/FreeHand/blob/85dd032cca67e794454dde290f48b30dacb710fb/src/freehand/runtime/calltrace.py) and [agent](https://github.com/microsoft/FreeHand/blob/85dd032cca67e794454dde290f48b30dacb710fb/src/freehand/runtime/agent.py#L984-L1038) inform the editable stack and resource-meter discussion; the V2 spec separately preserves immutable history and records what was dispatched. This writer has not independently assessed those external sources. [Dan Luu on agentic testing](https://danluu.com/agentic-testing/) is a caution to distinguish observed behavior from outcomes and benchmark claims, not a V2 performance result.

The [json-render research](json-render.md) records pinned upstream source and Wati's isolated experiments, not a V2 integration. In published 0.23.2 he reports a `$state` binding rejected against `z.string()` and, in one successful React-schema case, parsed validation output missing `state` and `on`. [json-render-validation.md](json-render-validation.md) resolves this: the host validates each view strictly and renders the validated input itself. Human-readable projections still matter even if agents can query records, and independently sourced peer guidance is not a proof. No workload, privacy or browser claim is established by this design note.

## Acceptance

Within the [existing host seam and real browser walkthrough](spec.md#testing-decisions), check a quiet fork and the replay-safe inbox scenario described above. The inbox runs as `test/inbox.test.ts`; no test is named for the quiet fork. Exercise a novel instrument saved and loaded, with a deliberate selection across more than one source and a fork reply addressable from two distinct views. Discard the instrument and recover retained history and evidence. Selection alone starts no action.

Use a benign real PTY with a foreground interactive program: transfer human/agent control, observe output before exit, preserve the working directory, resize and interrupt, reject a stale ID, and verify owning-host quit cleanup. For private handoff, a human types a **synthetic canary**, not a real secret, through the protected path into a controlled program capable of echo. Check model requests, durable state, normal UI replay, checkpoint and other viewers after reattach for absence of the canary, then show explicitly selected public completion evidence. Recovery and fork must not replay a PTY or its private input. The instrument journeys run in `test/instruments.test.ts`, the PTY journeys in `test/terminal.test.ts`, and the private step with its absence checks in `test/terminal-browser.test.ts`.
