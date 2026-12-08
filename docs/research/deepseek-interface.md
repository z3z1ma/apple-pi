# dsh (DeepSeek Harness) through the lens of the human interface, for Apple Pi V2

Method: I read the clone's docs and READMEs, then the source where the docs were vague. Paths are relative to the clone root `research/deepseek/repo`. I ran nothing and copied no code. I read the clone's agent instruction files only as subject matter.

Three of my own spot checks against source:

- `MAX_MOUNTED_ROWS = 160` (`apps/web/tests/trajectory-virtualization.e2e.ts:38`)
- `MAIN_THREAD_DELAY_BUDGET_MS = 250` (`apps/web/stress-tests/reasoning-chunks.stress.ts:21`)
- `SESSION_WATERMARK_BASE = 5`, `SESSION_WATERMARK_AUTO_MAX = 50` (`packages/client/ui-workspace/src/client/rows/WorkspaceBrowser.tsx:57-59`)

Not verified: the exact precedence numbers between approval, question and plan review. The registry says larger values win (`packages/client/ui-session/src/client/index.ts:395`).

Images I looked at:

- `docs/assets/ui-design-review/*.png`: real before/after crops of an inline link, a peer card and a dialog.
- `docs/user/guide/providers-models-page.png`: the settings modal. Rounded cards, a dashed "Add model provider", and an orange warning line.

Shape of the product in one paragraph:

- dsh is a single-agent-per-Session coding harness.
- Its main view is a chat transcript with a composer.
- Around the transcript: a left sidebar of Workspaces and Sessions, and a right dock (files, preview, terminal, browser, plan, review).
- Everything is a Cordis plugin that injects React components into typed slots.

Its strongest ideas are mechanisms at the edges:

- the queue and steer modes for input while the agent works;
- a summary of a turn's process;
- head and tail caps on output;
- changed-files snapshots;
- the turn outline rail;
- streaming discipline;
- one stress test with a real budget.

Its weakest choices:

- unsandboxed plugin UI;
- many display settings in place of derived answers;
- deliverables that are not versioned.

---

## 1. What the human sees and does

### Surfaces

**The conversation shell** (`packages/client/ui-conversation/README.md`)

- A header with breadcrumbs and view tabs: Chat, Trajectory, and plugin views.
- A transcript column with a draggable width. The default is about 64% of the body, between 680 and 880px.
- A sticky composer. Its docks show Todo, Goal and Queue, a stats row, and a ring for context occupancy.

**The sidebar**

- Workspaces hold Sessions.
- The human can group them as sections, as a tree of nested paths, or as one flat list.
- The human can sort by last updated or in a manual drag order. Pinned Sessions come first.
- Archive replaces delete (`packages/client/ui-workspace/README.md`).

**The right dock** (`packages/client/ui-sidebar-right/README.md`)

- Tabbed resources: file preview, changes review, terminal, browser, plan, compaction summary, and child Sessions.

**The Trajectory tab** (`packages/client/ui-trajectory/README.md`)

- A virtualized ledger of records with an inspector: tokens, timing, input and output.
- A timing overview the human can filter by dragging and zoom with the wheel.

### How each thing is shown

**A turn's work** (`packages/client/ui-chat/src/client/conversation-nodes/README.md`)

- Reasoning, tool calls and context injections fold under one header per turn. The replies stay visible.
- A running header names the live activity in words ("Running commands", "Waiting for your action") with a shimmer.
- A closed header names up to three categories ("Read files and searched code").
- A running title stays at least 150ms, so it does not flicker.
- There are four "Work details" modes (Compact, Standard, Detailed, Verbose) and two more settings for when and how to fold.

**Tool calls** (`packages/client/ui-tool/README.md`)

- There is one node per call id. It moves through three phases:
  - *preparing*: the row streams its description, path and size;
  - *start*;
  - *result*.
- A running row shimmers. A settled row is still. A failure shows "Failed", an interrupt shows "Stopped", and a non-zero exit gets a red capsule with the code.
- Owning packages register a renderer per tool name. Unknown tools fall back to a generic IN/OUT card.
- An **Inspect** action jumps to the same call in the Trajectory ledger.

**A program call (`run_code`)**

- It is one row titled by its subcalls' activity ("Read file ×2").
- It shows 20 subcalls first, then doubles the count on each "Show more" (`packages/client/ui-tool/src/client/tool/ToolCallTree.tsx`).

**Diffs**

- Edit and patch rows show +/− counts. An expanded card shows 9 rows.
- Each changed file of a patch is a link.
- A Markdown `diff` fence renders as unified rows (`packages/client/ui-chat/README.md#reference-previews`).
- Diffs are read-only. There is no per-hunk accept or reject and no revert.

**Terminals**

- A shell call renders as a terminal card in the chat.
- Real PTYs live in the dock (`packages/client/ui-sidebar-terminal/README.md`). A terminal the agent opens gets an **Agent** badge.
- The human's first keystroke, paste or click takes it over and removes the badge.
- A terminal survives a page reload. Closing its tab kills the process.

**Sub-agents** (`packages/client/ui-subagent/README.md`)

- A tree in the Session panel. Running children come first.
- Each row has a state dot, a token total and a live duration. A hover card appears after 500ms. The list folds after 5 rows.
- A child's breadcrumb is a sibling switcher.
- A child opens as the main view or in the dock.
- Sub-agent Sessions are hidden from the sidebar. A parent row shows a loader while its children run (`packages/client/ui-workspace/README.md`).

**Background jobs** (`packages/client/ui-jobs/README.md`)

- Live rows show the command, a ticking duration and a stop control. Finished rows fold under "Finished {n}" with Clear.
- Expanding a row streams its output into an embedded terminal. Collapsing it stops the stream.

**Plans** (`packages/client/ui-plan/README.md`, `packages/plan/plan-mode/README.md`)

- A "Plan" chip sits in the composer.
- When the agent asks to leave plan mode, the plan opens in the dock. A compact review card offers Approve and Request changes.
- A plan card stays in the turn afterward.

**Goals** (`packages/client/ui-goal/README.md`)

- A strip in the composer dock with inline edit, clear, and pause/resume.
- Writes are compare-and-set. A rejected write shows inline.

**Approvals** (`packages/client/ui-approval/src/client/ApprovalCard.tsx`, `index.ts`)

- The approval card takes over the composer seat. It is not a modal, and the composer stays mounted under it.
- For shell calls the card shows the command text.
- Enter allows once and Escape rejects. Both ignore IME composition, key repeat and modifier keys.
- A single pending lock stops a withdrawn or replaced request from taking a stale answer.
- Scopes are allow-once and reject only (`packages/interaction/user-approval/README.md`, Known Limitations). "Always allow" exists only where a caller supplies it, and Enter still grants the narrow scope.

**One pending interaction per Session** (`packages/client/ui-session/src/client/index.ts`)

- Approval, question and plan review compete by a numeric precedence. One wins the seat.
- The others wait with no visible backlog count.

**Questions** (`packages/client/ui-user-questions/README.md`, `packages/interaction/tool-ask-user/README.md`)

- A paged card replaces the composer.
- A "(Recommended)" option is preselected. A single-choice click advances to the next question.
- Timed mode runs a countdown. Focus pauses it; editing makes the wait indefinite.
- At zero the agent continues, but the question stays answerable. A late answer arrives as steering at the agent's next step.
- Drafts persist in browser storage.

**Attachments** (`packages/client/ui-attachment/README.md`, `packages/client/ui-file-drag/README.md`)

- One ordered draft rail: 64px image squares, and 240px file cards with progress, retry and remove.
- A full-viewport drop overlay.
- Upload starts at once in a FIFO queue with 2 concurrent uploads. Send waits for the receipts.
- Images dragged out of the chat go into the composer or into other apps.

**References** (`packages/client/ui-reference/README.md`, `packages/client/ui-input-trigger/README.md`)

- `@` lists files first, then Sessions. Enter picks a folder; Tab drills into it.
- A sent `@path` becomes a chip only after the host confirms that the path exists.
- A slash command is one atomic leading chip. The first Backspace selects it; the second removes it.

**Secrets** (`packages/client/ui-secret-mask/README.md`)

- Credentials in the human's sent text are drawn masked, keeping the first 8 characters, with a reveal toggle.
- The model input and copied text keep the original.

**Status in the list** (`packages/client/ui-session-status/README.md`, `packages/client/ui-workspace/src/client/rows/Rows.tsx`)

- The end of a turn marks the Session unread: green dot, or red on failure.
- A pending interaction shows an amber dot and a word: "Approval", "Plan review" or "Answer".
- The human can mark read or unread. The state is shared across clients.

### How the human steers

**Stop**

- The Stop button, or Escape twice within 500ms while the chat or composer has focus (`packages/client/ui-conversation/src/client/stop-sequence.ts`).
- An open menu, approval, modal, terminal, IME composition or key repeat breaks the sequence.
- Stopping keeps queued messages.
- Stopping a job takes two presses within 3s ("Stop task" → "Confirm stop"), and the agent is told (`packages/client/ui-jobs/README.md`).

**Queue or steer** (`packages/client/ui-conversation/README.md`, `.../queue/QueueDock.tsx`)

- One host setting decides what Enter does while the agent is busy. Cmd/Ctrl+Enter does the other one, and the Send button relabels ("Queue message" / "Steer message").
- Queued messages sit in a dock showing "{n} queued messages". Each row can be edited inline (text only), removed, or **steered**, which moves it into the running turn.
- With an empty draft, Cmd/Ctrl+Enter steers the whole queue.
- Steering is taken at the agent's next step boundary. Until then it shows as a "pending steering" echo, and a durable row replaces it later.
- Send makes the composer read-only until the host accepts. Then the draft clears atomically; on refusal the draft is kept.

**Branch and recall**

- "Branch into a new conversation" works only from the last message of a completed turn.
- The fork shows a foldable "Inherited history above" divider (`packages/client/ui-chat/README.md#inherited-history-divider`).
- There is no edit of earlier messages and no rewind.
- Up and Down on an empty draft recall earlier prompts. Each step is undoable.
- After specific failures, an empty idle composer offers a play button: "continue generation".

**Feedback** (`packages/client/ui-message-feedback/README.md`)

- Like and dislike on the closing message, with categories and details. The result goes to the session log only.

### Better than Apple Pi, in mechanism terms

1. **An undelivered message is visible state the human can change.**
   - dsh: a queued message is a row the human can edit, remove or promote until the agent takes it.
   - Apple Pi: a message to a working agent waits for its next inference, which can be minutes away behind a long Bash command. Nothing shows that it is still waiting or lets the human take it back.
2. **The live activity is a phrase, and the closed activity is a summary.**
   - In dsh the live phrase stays at least 150ms and the closed one names up to three categories.
   - Apple Pi's record prints every tool call as a line, which is correct but long at month scale.
3. **The output cap keeps head and tail.**
   - dsh keeps ceil(n/2) head lines and the rest tail (`packages/client/ui-primitives/src/client/head-tail-cap.ts`, via `TerminalBlock.tsx`, `DiffBlock.tsx`). Failures usually live in the tail and the command's echo in the head.
4. **The answer controls are guarded.**
   - Enter takes the narrowest scope. IME composition and key repeat are ignored.
   - A request that was withdrawn while the human answers refuses the stale answer.
   - Esc-Esc stops, and context breaks the sequence.
5. **Every turn has a mark in an outline rail.**
   - Marks sit at a fixed pitch and are merged from a host outline, so turns not yet loaded still have marks.
   - Hover previews a turn. A click pages back to it (`packages/client/ui-chat/src/client/chat/TurnNavigator.tsx`).
   - The Apple Pi record has no outline of itself. The score is per time, not per entry.
6. **Changed files appear at the end of each turn** (section 5).
7. **A path in prose becomes a link.**
   - This happens only on an exact path, an exact recorded argument, or a unique basename. Ambiguous names stay plain (`packages/client/ui-deliverables/README.md`).

---

## 2. Extension of the UI by plugins or by the agent

**How a plugin declares UI**

- A bundle's `package.json` carries `dsh.client` plus a built `./client` export (`packages/client/modules/README.md`, `packages/util/package-manifest/README.md`).
- The plugin calls `ctx.slots.register(...)` into typed slots. There are five kinds: single, list, keyed, chain and hoc (`packages/client/ui-slots/README.md`, `docs/subsystems/slots.md`).
- The full slot catalog is `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts`.

**What a plugin can add**

| What | Where it is declared | Source |
|---|---|---|
| Main pages and sidebar entries | `sidebar.panellist` and the `main` panel | `packages/client/ui-plugin-manager/README.md` |
| Dock tabs | `ctx.sidebarRightTabs.register` plus the keyed `sidebar.right.pane.tab` | `packages/client/ui-sidebar-right/README.md` |
| Previewers per file type | `ctx.documentPreviews.register` | `packages/client/ui-sidebar-documentpreview/README.md` |
| View tabs beside Chat | `conversation.view` | `docs/subsystems/slots.md` |
| A renderer per tool | keyed `tool.call.toolview`, by wire tool name | `packages/client/ui-tool/README.md`, `.../contract/slots.ts` |
| Message blocks | `conversation.chat.markdown.fence` (keyed by fence language), `conversation.chat.node` (keyed by node type), turn-tail and message-action seats | `docs/subsystems/slots.md` |
| Commands | `ctx.commandUi` for slash commands and popups, `ctx.shortcuts` for keys | `packages/client/ui-commands/README.md`, `packages/client/shortcuts/README.md` |
| Settings pages | `settings.section`, `plugins.bundle.config`, `plugins.row.config`, and detail-page seats | `packages/client/ui-settings/README.md` |
| Composer seats | `conversation.input.left/right/overlay/...` and `conversation.composer.dock` | `docs/subsystems/slots.md` |
| Header actions and panel sections | `conversation.session.header.actions`, `conversation.session.panel.section` | `docs/subsystems/slots.md` |

- A tool renderer receives the call id, the phase, the block, the cwd, an authorized image loader, and `openFile` and `inspect`.
- A plugin cannot register a subcall activity phrase; that list is hard-coded (`packages/client/ui-tool/README.md`).

**Isolation: effectively none**

- Plugins run in the page's main realm and share React (`packages/client/modules/README.md`).
- An unstable switch, `__unstable_enable_client_isolation`, runs a plugin in a same-origin iframe or scopes its CSS with `@scope`. Three READMEs say this is "not a security boundary" (`packages/client/script-realm/README.md`, `packages/client/script-realm-iframe/README.md`, `packages/client/ui-renderer/README.md`).
- Trust is decided at install time (`packages/boot/plugin-manager/README.md`, `docs/user/guide/plugin-market.md`), through:
  - a trust box;
  - approval of build scripts;
  - a market confirmation.
- Failure is contained per slot entry by an error boundary (`packages/client/ui-renderer/src/client/scoped-slots.tsx`).
  - In a single or keyed slot, a crashed entry "abdicates" and the next registrant renders.
  - The crash is reported on a supervision channel.

**How settings are declared**

- A Schemastery `Config` schema. Fields marked `.volatile()` can be edited live, and secret fields are redacted. Writes are guarded by a revision (`packages/settings/settings/README.md`).
- The `autoGenerate` form flag exists, but no shipped client uses it. Every page draws its own form (`packages/client/ui-settings/README.md`).

**How the agent makes UI**

A. **A full plugin, written by a Creator sub-agent**

- Trigger: an `action-card` fenced JSON block at the end of an answer. The host admits the first valid block per turn. The client hides the fence and shows a card after the turn ends.
- Nothing runs until the human clicks. The choice is reported at the next request (`packages/interaction/action-cards/README.md`, `packages/client/ui-action-cards/README.md`).
- The card `create_personalized_page` asks where to put the page: right sidebar, Session tab, global page, or free text.
- A Creator sub-agent writes a package. The host checks its identity and an insert-only config patch, copies it, and installs it.
- Undo uninstalls the package and keeps the files (`packages/extensions/creation-recommendations/README.md`).
- The result is an ordinary, unsandboxed plugin.
- The agent learns the slots and props from a live `cordis_inspect` tool that queries the human's connected page (`packages/extensions/tool-cordis/README.md`).

B. **Agent HTML in the preview dock**

- With Coding Tools on: a Blob iframe with exactly `sandbox="allow-scripts"`. Relative assets are packed beforehand: at most 4 MiB each, 32 MiB in total, 64 files.
- There is no runtime data bridge (`packages/client/ui-sidebar-documentpreview/src/client/html/HtmlBody.tsx`).
- With Coding Tools off: DOMPurify sanitizes the page, and a CSP blocks scripts.

C. **Loopback dev servers in a Browser tab**

- The default sandbox includes `allow-same-origin`. The human can switch the sandbox off per tab (`packages/client/ui-sidebar-browser/README.md`).

D. **A written rule**

- Acts that grant authority (approving, answering, loosening policy) stay user-only and are never agent tools (`packages/preset/agent-preset/skills/dsh-doc/references/user-actions.md`).

**The equivalent in Apple Pi, and what dsh offers that Apple Pi does not**

Apple Pi's agent-made views are already stronger on the axes that matter:

- There is no install step: a file in a task folder is a page.
- They are sandboxed: JSON is validated, and HTML runs with `allow-scripts` only.
- They have live data: `sql`, `file`/`files`, and `run` sources that re-read on change.
- The human authorizes acts through `propose`, printed by the composer from the operation, never from the view's words.
- Failure reaches the agent as a waking host fact.

dsh's agent-made HTML has none of the live data or the act path.

What dsh has that Apple Pi lacks:

1. **Seats other than pages.** A plugin can render into a tool's output, a fence language, a composer dock, a view tab beside the conversation, or a header action. An Apple Pi view is always a page or a task tab (or the side panel beside a record).
2. **A renderer keyed to a kind of record, with fallback.** `tool.call.toolview` means every call of a tool is drawn by the plugin, everywhere it appears. An unknown tool falls back to the generic card, and a crashing renderer gives way to the next one.
3. **Choosing a placement before the work starts.** The action card asks the human where the page should live before the Creator writes it.
4. **Previewers per file type** for finished files (section 5).
5. **Live introspection of the UI** by the agent (`cordis_inspect`). Apple Pi's generated `views.md` is the static equivalent and is enough.

---

## 3. Scale and long use

**The Session list** (`packages/client/ui-workspace/README.md`, `.../WorkspaceBrowser.tsx`)

- Each Workspace shows its first 5 Sessions.
- The count rises by itself to cover any running, waiting, unread or open Session within the first 50.
- "Show more" adds 5; "Show less" resets. The count is not persisted.
- Pinned Sessions come first. Archive is the only removal:
  - no confirmation for a quiet Session;
  - a stop-and-archive dialog that lists the turn, sub-agents, jobs and reminders for a Session with live work;
  - an undo toast.
- The filter is Hide archived (default), All, or Archived only.
- The list is not virtualized. `AnimatedRows` keeps every row mounted and animates only intersecting rows (`packages/client/ui-primitives/README.md`).

**Search** (`packages/api/session-controller/src/list.ts`, `src/types.ts`, `packages/session-query/README.md`)

- Title, Workspace and id match instantly on the client.
- After 250ms the host adds ranked content matches with snippets from an FTS5 index in a separate derived database. Each new query aborts the last.
- Results are a flat list capped at 20. Snippets are 240 code points; queries at most 500 units.
- The host search loop stops after 100 provider calls. A cursor is tied to an index generation.
- Limitation: a result opens the Session, not the matching event.

**Virtualization**

- TanStack Virtual 3, only in the Trajectory ledger, and only above 100 rows.
  - Overscan is 12 rows. Heights are estimated per row kind, then measured.
  - Semantic keys survive prepends (`packages/client/ui-trajectory/src/client/TrajectoryTable.tsx`).
- The turn rail is virtualized at a fixed 10px pitch (`TurnNavigator.tsx`).
- **The chat transcript is not virtualized.** It stays fully mounted, with hand-rolled scroll anchoring (`packages/client/ui-chat/README.md`):
  - semantic anchors restored across prepends;
  - `overflow-anchor` disabled only while following the tail;
  - prefetch within two viewport heights;
  - one waiting page at most.
- A turn's process group has its own capped scrollport, `min(400px, 50vh)`, which follows its own bottom.

**History paging** (`packages/api/session-controller/src/client/sessions/session.ts`)

- A page is at least 50 messages and 2 turns, and at most 500 messages. A jump to a turn loads at least 200.

**Streaming**

- Deltas publish once per animation frame, and store subscribers are batched per frame (`packages/client/store/src/client/index.ts`, `docs/subsystems/conversation.md`).
- Markdown freezes all but its last 2 blocks.
- Code reconciles in groups of 32 lines. Lines over 1,000 characters skip highlighting (`packages/client/ui-primitives/src/client/markdown/incremental.ts`, `highlight.ts`).

**Caps on huge outputs**

- Terminal and read blocks cap at 16 lines, diffs at 16. In chat: read 8, diff 9, search 8. All use head and tail.
- Expanding a terminal shows everything.
- The diff edit search is bounded; past the bound the diff becomes a whole-fragment replacement (`DiffBlock.tsx`). The review tab highlights at most 5,000 lines.
- `JsonBlock` truncates at 20,000 characters.
- The host spills large results to a file with an "Omitted N bytes… stored at" notice. The UI recognizes the notice (`packages/spill/spill-policy/README.md`, `.../terminal-card-model.ts`).
- At most 1,000 raw tool results are kept per Session, oldest evicted first (`packages/client/ui-trajectory/README.md`).
- Recent views: 10 Sessions kept loaded. Running, waiting or unread Sessions are always kept and do not count toward the limit.

**Tests and budgets**

| File | What it does | What it asserts |
|---|---|---|
| `apps/web/stress-tests/reasoning-chunks.stress.ts` | Real host, gateway and Chromium. 100,000 reasoning deltas in batches of 128 every 16ms. A 50ms in-page interval records the worst lateness. An event scheduled at +1s records its handling delay. | All chunks arrived. The final marker is visible. **Main-thread delay < 250ms. Interaction delay < 250ms.** Zero page errors and zero console warnings. |
| `apps/web/tests/complex-history.perf.ts` | 1,000 sidebar Sessions. A 500-turn Session with 500 tool calls; the Trajectory has 2,100 rows. Live streams. A 100-turn soak with heap, DOM-node and listener checkpoints. A paint-latency probe. | Structure only. It reports CDP metrics as `WEB_PERF_RESULT` and holds **no timing budget**. |
| `packages/client/ui-conversation/tests/history-transport.perf.client.ts` | 416,756 logical items. Raw against compacted transport: bytes, heap, fold times. | The two folds give an identical digest. Compact is smaller than raw. |
| `packages/experimental/client-ui-stats/tests/ptc-dispatch-fold.perf.client.ts` | One program call with 1,000, 3,000 and 10,000 subcalls. | Structure only, threshold-free. |
| `apps/web/tests/trajectory-virtualization.e2e.ts` | 88 turns. **Runs in CI.** | Mounted rows ≤ 160 and fewer than the full count. A mid-range scroll stays between 25% and 75%. **At most 5 tail-scroll writes during streaming.** Row identity and selection survive a prepend. |
| `apps/web/tests/chat-scroll-contract.e2e.ts` (2,002 lines), `chat-long-interactions.e2e.ts` | Scroll contracts written to stay true if chat is virtualized later. | — |

The stress and perf lanes are manual and opt-in. They run in no default inventory (`vitest.web-stress.config.ts`, `vitest.web.perf.config.ts`).

**Many agents**

- Sub-agent Sessions are hidden from the list and roll up into the parent's loader.
- Known gap: a pending interaction inside a collapsed group does not show on the group header (`packages/client/ui-workspace/README.md`, Known Limitations).

---

## 4. The UI design review cases

`docs/ui-design-review-cases.md` (445 lines) and `docs/cookbook/reviewing-ui-design.md` put relationships first:

- alignment and spatial grouping, then density, hierarchy, states, component choice, icon optics and geometry;
- the review judges the whole page or modal;
- legal tokens are no excuse for a broken relationship;
- a finding is written as a violated relationship ("the title-to-action gap is smaller than the gaps inside the cluster, so the title joins the first action").

The cases and the mistakes they caught in dsh itself:

| Case | Mistake caught in dsh |
|---|---|
| A1 | One leading-slot width forced on every sidebar role moved titles and distorted the account row. |
| A2 | Header actions and row actions were sized and spaced alike although their roles differ. |
| A3 | Each control in a preview header was centered on its own, but the assembled header had unrelated insets. |
| A4 | An empty state had a fixed top padding, so it was stranded near the top of a tall window. |
| A5 | Attach and Send had different base diameters plus an extra vertical shift. |
| A6 | A trigger's label and its menu rows started on different axes because the icon sizes differed. |
| A7 | The close control's edge was ambiguous: the icon box against the button edge. |
| G1 | The gap between a title and its actions was smaller than the gaps between the actions. |
| G2 | The gap from the last member card to the next heading was no larger than the gaps inside the section. |
| G3 | One vertical gap at every level flattened intro, search and subsections into one sequence. |
| G4 | The primary action, the global navigation and the project list were spaced as one group. |
| Composed whitespace | Body and paragraph margins accumulated in a dialog and detached its text from the heading (`modal-grouping-comparison.png`). |
| Inline metrics | Link icons sat on the line box instead of the text metrics (`inline-metrics-comparison.png`). |
| Peer cards | A short description was vertically centered against a taller neighbor (`peer-content-comparison.png`). |
| C1 | In one search field the icon was darker and in another the text was; a muted value had a darker chevron. |
| S1 | A hovered row looked more selected than the selected one, or hover erased the selection. |
| O1, O2 | Mixed file icons were optically unbalanced. A shared chevron was enlarged for one consumer and broke the other. |
| R1–R3 | Radius jumps between roles, checkbox silhouettes, and filter chips against search fields. |

**Rules from these cases that Apple Pi's interface may break today, one line each.** Each line marks what I checked in Apple Pi source and what still needs a rendered check.

1. Hover effects belong under `@media (hover: hover)`, and every hover-revealed action needs a non-hover path. Apple Pi reveals the pin and the row menu on hover only: `src/ui/rail.css:49,55`, `src/ui/floor.css:60`, and no `(hover: hover)` query anywhere.
2. The gap between a title and its action cluster is larger than the gaps inside the cluster. Check: desk headers (name, pin, menu), the panel header, task rows.
3. An icon and its label share one foreground role. Check: rail section headers with `.add`, mention hints, the palette's `.what` against `.hint`.
4. A selected row stays legible beside a hovered neighbor and under its own hover. Check: `rail.css:26` `.row:hover` paints `--bg-3` over the selected faint grey of `base.css:25`.
5. Peer controls in one bar share a base size and a center. Check: the composer's 44px Send (`composer.css:54`) against its neighbors.
6. An empty state is one group placed in the remaining region, not padded down from the top. Check: the empty floor, the empty Tasks page, an empty view.
7. A heading sits closer to its own content than to the section before it. Check: the Tasks groups (in work, ready, draft), the rail's sections.
8. Dialog and sheet text sits closer to its heading than to the actions, and no margins accumulate. Check: the Needs You sheet, the checkpoint dialog.
9. A trigger's text and its menu's text start on one axis. Check: the composer field against the `@` typeahead, the palette field against its lines.
10. An inline mark (a reference chip, an agent square) aligns to the adjacent text metrics, not the line box. Check: references inside words in the record.
11. A container query is verified in the assembled app on both sides of its breakpoint. Applies to view components at 30rem and 56rem, and to `floor.css:164-165`.
12. In a narrow frame, whole groups reflow before labels are truncated. Check: `floor.css:156` truncates purpose at 40%, `palette.css:16` truncates at 60%.
13. A short item in a row of peers starts under its heading and is not centered against a taller neighbor. Desk text is bottom-anchored by design (`docs/design.md`), so only desk *headers* must share an axis.
14. Revealing row actions must not move the title start. Apple Pi passes: it uses opacity, which keeps layout.

The radius, superellipse and hairline cases (R1–R3, 0.5px) do not apply. Apple Pi corners are square and its edges are 1px by rule.

---

## 5. Deliverables, documents, artifacts

**Three different things**

- **Deliverable**: Session events read only by clients (`packages/deliverables/README.md`). There are two kinds:
  - explicit: the `present` tool declares up to 8 existing files per call, with absolute paths and optional descriptions (`packages/deliverables/tool-present/README.md`);
  - observed: `workspace-changes` lists the files a top-level turn changed (`packages/deliverables/workspace-changes/README.md`).
- **Document**: Office and PDF rendering and conversion on the host through LibreOffice Kit and Poppler (`packages/document/README.md`).
- **Shared-texture**: GPU frame transport for Desktop. It has nothing to do with deliverables (`packages/shared-texture/README.md`).

**How changes are observed**

- The host takes git snapshots at the start and end of each turn through a private index and a temporary object directory, so the user's repository is never touched.
- Every file a file tool edits is also copied whole before its first edit and at the end of the turn.
- Limits: 3s, 500 files, 2 MiB per file, 100ms per diff before falling back to a whole-file replacement.
- Shell edits outside git are missed, and sub-agent turns are not recorded.

**What the human sees at the end of a turn** (`packages/client/ui-deliverables/README.md`, `.../Deliverables.tsx`)

- A changed-files card between the closing message and its footer.
  - One file: "Edited name +a −b".
  - Several files: a total, and a hover that swaps the counts for "Preview in sidebar".
  - Each row opens a review tab: side-by-side by default, synced columns, one column when a diff only adds or only deletes, a wrap toggle, open the whole file, open in the native app.
- Delivery cards. One card fills the row; several form a two-column grid that folds after 4.
  - Each card shows the basename, description and type, plus a split control: preview in the dock, or open in the default app, another app, or the folder.
- Code tokens in the closing prose become links (section 1).

**Opening and previewing** (`packages/client/ui-sidebar-documentpreview/README.md`)

- Paged text for Markdown and code.
- PDF and images.
- HTML in a sandboxed iframe.
- Word and PowerPoint converted to PDF.
- xlsx, xls and csv in an in-browser sheet with a read-only formula bar, up to 16 MiB and 250k cells.
- Zoom from 25% to 400%.
- Reload by hand or on file change, keeping the scroll position.

**Opening in apps** (`packages/client/ui-open-in-app/README.md`, `packages/client/ui-file-actions/README.md`, `packages/client/ui-sidebar-browser/README.md`)

- Open in an app through the host, with a "(default)" mark.
- Download keeps the bytes. Images copy as PNG.
- A Browser tab shows a loopback server.

**Versioning and sharing**

- Deliverables have **no versioning**. Declarations point at the live file, so a later edit changes what opens, and a moved file breaks the card.
- Change summaries live only as long as the host process ("deferred", `packages/deliverables/tool-present/README.md`).
- Export is a ZIP of the session log or Copy as Markdown (`packages/session-query/README.md`, session-log-export). There is no link sharing.

**What Apple Pi should learn for results that are not chat**

- **A patch set is a host fact the human reviews in place.**
  - Snapshot the working tree through a private git index around an agent's run, then show the files with counts and a side-by-side review in the side panel.
  - This is observed, not declared, so it needs no new tool and no agent discipline.
  - Concurrent agents in one directory make "Mira changed X" untrue. Show it as "changed while Mira ran". That is a fact; authorship would be a guess.
- **A finished result is a file opened in the right viewer, one step from the record.**
  - Markdown, HTML, PDF, CSV and images in the side panel, reloading on change and keeping the scroll.
  - A built site served on loopback, shown in a frame.
- **Freeze what was delivered.**
  - dsh's live-file pointers mean the report the human approved can change under the approval.
  - Apple Pi already records view revisions. It should do the same for files a closed task's outcome cites: a copy-on-close or a content hash, so that "what was delivered" is a recorded fact.
- **Do not add a `present` tool.**
  - Apple Pi already has the matching record: a closed task requires an outcome, and a message cites references.
  - Draw cited files in an outcome as file cards. The agents then need no new verb.

---

## 6. Small craft

**Keys** (`packages/client/shortcuts/README.md`)

- One registry. Defaults are declared per profile: desktop or web, crossed with macOS, Windows or Linux.
- Bindings use physical key codes. Overlapping defaults are rejected.
- The human can override bindings per device.
- `aria-keyshortcuts` and tooltips print the effective binding.
- Fixed keys: Enter sends, Shift+Enter is a newline, Mod+Enter is the other mode, `/` opens commands, `@` opens references, Esc-Esc stops; in an approval, Enter allows and Esc rejects.
- A searchable shortcut reference opens on Mod+/. Its search is a subsequence match over label, alias or key (`packages/client/ui-shortcuts/README.md`).
- Web adds Alt or Shift to many bindings to avoid the browser's own keys (Mod+K on Desktop is Mod+Alt+K on Web). The same action therefore has two bindings, which is confusing.

**Palette**

- There is none. Mod+K searches Sessions.
- The `/` menu merges host commands, client actions and popups such as `/model` (`packages/client/ui-commands/README.md`).
- Ranking: prefix, then substring, then fuzzy subsequence. It matches name and label only; descriptions are deliberately excluded, so a description-only match cannot take Enter from a name match (`packages/client/ui-commands/src/client/service.ts`, `packages/util/text-search/src/index.ts`).

**Notifications**

- A toast at top center, holding 3s (`packages/client/ui-primitives/src/client/Toast.tsx`).
- No OS notification when a turn ends. Desktop uses a native notification only for a mandatory update (`apps/desktop/src/update-attention.ts`).
- Closing the Desktop window hides it and the work continues. Quitting asks only when work is live (`apps/desktop/README.md`).

**Empty and error states**

- An absent result draws nothing. There is no placeholder card.
- The file tree has specific inline lines for an empty level, an all-hidden level, a truncated level, and each error code (`packages/client/ui-sidebar-files/README.md`).
- The rule in the review document: an empty page needs a centered group, not list padding.

**Streaming** (`packages/client/ui-primitives/README.md`)

- Frozen blocks, line-grouped code, and TeX typeset only after the reply settles.
- A running title stays at least 150ms.
- A shimmer runs only on running rows.

**Motion**

- Three durations: 0.1, 0.2 and 0.3s (`packages/client/ui-theme/src/styles/base.css`).
- `AnimatedRows` animates only after the human's own input.
- About 60 `prefers-reduced-motion` rules.
- The whale mascot animates while the agent runs (`packages/client/ui-chat/src/client/assets/running-whale@2x.png`).

**Density and geometry**

- Navigation rows 32px, compact controls 28px, row actions 24px.
- Sidebar 264–420px with a 56px rail.
- Radius by role: R4 to R28, superellipse corners.
- 0.5px hairlines. An elevated surface has a shadow and no border (`docs/ui-radius.md`, `docs/web-styling.md`).
- Spec tests reject literal colors, off-scale radii, and a border paired with an elevation shadow.

**Theming** (`packages/client/ui-theme/README.md`, `src/theme-settings.ts`)

- Light, dark or system, applied before first paint so there is no flash. Colors use `light-dark()`.
- Three user font families (text, code, terminal) with sizes.
- Desktop: Mod+= and Mod+− change all three sizes together.

**Accessibility**

- The focus ring hides after pointer input through `data-input-modality`.
- Modals trap focus. The narrow drawer restores focus on close.
- About 169 live regions.
- Forced-colors mode falls back to native controls.
- Inputs are 16px on coarse pointers, so iOS does not zoom.

**Narrow layouts** (`packages/client/ui-layout/README.md`)

- Below 768px the sidebar is a modal drawer. Below 1024px it collapses by itself.
- Foldables in landscape split in half.
- Layout follows width queries. User-agent sniffing is used only for keyboard and autofocus decisions.

**i18n** (`packages/client/locale/README.md`)

- 8 locales. zh and en are required at compile time.
- Placeholders and commands stay verbatim in translation.

**Website** (`website/AGENTS.md`)

- Every doc page has a raw `.md` twin and an `llms.txt`.
- Tables of 10 or more rows get a filter.

---

## Ranked: the fifteen ideas with the highest leverage for Apple Pi

**1. An undelivered message is visible and the human can withdraw or edit it**

- dsh: QueueDock (`packages/client/ui-conversation/src/client/queue/QueueDock.tsx`) and the queue/steer modes (`packages/client/ui-conversation/README.md`).
- In Apple Pi: a message to an agent that is inside a long command or inference sits hatched (pending) at the foot of its record and on its desk, with the fact of what it waits for ("waits for command #812, 3m"). Until the next inference takes it, the human can edit or withdraw it. Delivery turns it into a recorded mark.
- Reason not to: it needs a new host state (a withdrawn message) in an append-only record. For an agent between quick inferences the window is seconds and the control is mostly noise.

**2. A summary line for each stretch of tool work, built from facts**

- dsh: turn-process folding and group titles, with a 150ms minimum dwell (`packages/client/ui-chat/src/client/conversation-nodes/README.md`).
- In Apple Pi: consecutive tool calls between two pieces of words fold into one past-tense fact line ("ran 14 commands · 3 files written · 1 failed"). While it runs, the line names the current command. Failures and anything the human picked stay unfolded. The fold count sits on the rail, as for output.
- Reason not to: folding hides exactly the facts the one rule promotes. A wrong summary is worse than a long list.

**3. An outline rail for the record**

- dsh: TurnNavigator, with fixed-pitch marks merged from a host outline, hover preview, and page-back on click (`packages/client/ui-chat/src/client/chat/TurnNavigator.tsx`).
- In Apple Pi: a thin column beside a record with one mark per human message, request, failure or fork, drawn from host facts even for entries not loaded. It reuses the score's devices (saffron, red, ink). Hover previews the entry; a click loads and lands on it.
- Reason not to: the score already navigates by time, so this adds a second navigation device for the same history.

**4. Head-and-tail output folds**

- dsh: `headTailCap`, with the head at ceil(n/2) (`TerminalBlock.tsx`, `DiffBlock.tsx`, `ReadBlock.tsx` in `packages/client/ui-primitives`, and `packages/client/ui-tool`).
- In Apple Pi: long output on the rail shows its first and last lines with the fold count between them, so an error at the end and the command's echo at the start are both on the face. Expanding still happens in place.
- Reason not to: for tables and structured output, a head and tail split cuts a record in half. Some outputs read better as tail only, which is what the agent itself sees.

**5. Changed files as an observed host fact, reviewed in the side panel**

- dsh: `workspace-changes` uses a private git index plus pre-edit copies (`packages/deliverables/workspace-changes/README.md`), shown as a changed-files card and a review tab (`packages/client/ui-deliverables/README.md`).
- In Apple Pi: the host snapshots the working directory around each agent run without touching the user's index. The record gets a line "changed while Mira ran: 4 files +120 −8"; a click opens a side-by-side review in the side panel. A task gets the union across its participants.
- Reason not to: Apple Pi agents share one working directory concurrently, so attribution is only a time window. Snapshots at thousands of agents cost disk and I/O. Measure first.

**6. Paths in agent words become references**

- dsh: inline-code links, made only on an exact path, an exact recorded argument, or a unique basename (`packages/client/ui-deliverables/README.md`).
- In Apple Pi: in an agent's words, a code span that resolves exactly to a file in its working or task directory, or to an argument of one of its recorded commands, is drawn as a reference with a hover preview. Ambiguous spans stay words. Resolution is recorded when the entry is written, not when it is read.
- Reason not to: words are what an agent wrote. Turning them into host references blurs the one rule unless the link is clearly a host addition.

**7. Viewers for finished work in the side panel**

- dsh: the document preview (`packages/client/ui-sidebar-documentpreview/README.md`) and the browser tab (`packages/client/ui-sidebar-browser/README.md`).
- In Apple Pi: a file reference opens in the side panel by its kind. That means rendered Markdown, HTML in the existing view sandbox, PDF, CSV as a table, and images. Each reloads on change and keeps its scroll. A loopback server an agent runs opens as a framed page.
- Reason not to: every format is code to maintain. Office conversion would bring a heavy dependency, so leave it out.

**8. Freeze what a closed task delivered**

- dsh *lacks* this: `present` points at live files, and versions are "deferred" (`packages/deliverables/tool-present/README.md`).
- In Apple Pi: when a task closes, the files its outcome cites are recorded by content hash, with a copy where small. The outcome shows them as file cards that open the delivered revision, with "changed since" when the live file differs.
- Reason not to: copies grow with history. Hash-only records show drift but cannot show the old content.

**9. A view as the renderer for a kind of record**

- dsh: the keyed `tool.call.toolview` slot with a generic fallback and an error boundary that abdicates (`packages/client/ui-tool/README.md`, `packages/client/ui-renderer/src/client/scoped-slots.tsx`).
- In Apple Pi: a task view can declare that it renders command entries that match a pattern (for example a test runner's JSON report), with the entry as its data source. On the rail it is drawn inside the view frame with the maker's mark, and the raw output is one step away. If it fails, the raw output shows and the agent gets the usual failure fact.
- Reason not to: it puts agent drawing inside the record, the place where facts must be unmistakable. It needs a very clear frame.

**10. Stress lanes with real budgets**

- dsh: `apps/web/stress-tests/reasoning-chunks.stress.ts` holds main-thread and interaction delay under 250ms, with zero warnings, while 100k deltas stream.
- In Apple Pi: a browser test with many desks streaming at once and a month-sized fixture (thousands of agents, a record of tens of thousands of entries). It measures worst main-thread lateness and input delay, and asserts structural bounds: face lists bounded, mounted entries bounded.
- Per the owner's rule, the budget numbers come from a measured baseline and the owner's decision, not from dsh.
- Reason not to: timing tests are slow and flaky. dsh keeps them out of CI for that reason.

**11. A contract on the record's mounted DOM**

- dsh: `apps/web/tests/trajectory-virtualization.e2e.ts` asserts mounted rows ≤ 160, a stable middle scroll, at most 5 tail-scroll writes while streaming, and identity across prepends.
- In Apple Pi: assert that a record's DOM is bounded whatever its length, that "seen" and selection survive loading older pages, and that streaming does not write scroll on every frame. `content-visibility` (`src/ui/record.css:200`) skips painting but keeps nodes, so the node count still grows.
- Reason not to: true virtualization breaks find-in-page and exact anchor jumps. Do it only after the stress lane proves a bottleneck.

**12. One answer path, guarded and keyboard-first**

- dsh: `ApprovalCard.tsx` (Enter takes the narrowest scope; ignores IME, repeat and modifiers; refuses a stale answer) and `stop-sequence.ts` (Esc-Esc with breaks).
- In Apple Pi: in the Needs You sheet, Enter takes the narrowest option, and an answer to a request that closed meanwhile is refused visibly, not recorded. Esc-Esc on a focused record or desk stops that agent. An open menu, a terminal or IME composition breaks the sequence.
- Reason not to: Esc already means "return" across Apple Pi (a view page, the sheet). A double meaning on one key risks an unwanted Stop.

**13. Hybrid search that lands on the exact entry**

- dsh: an instant client match plus a debounced FTS search with snippets, from a derived, rebuildable index (`packages/api/session-controller/src/list.ts`, `packages/session-query/README.md`). Its flaw: a result opens the Session, not the event.
- In Apple Pi: palette Tab shows names at once, then content hits with a snippet and the entry it points to. Enter lands on that entry in its record, with the one-time fade the design already allows.
- Reason not to: if Apple Pi's search already does this, the only gain is snippets. An FTS index is a second store to keep consistent with the record.

**14. The visible bound rises to cover attention**

- dsh: the session watermark shows 5, rises to cover running, waiting, unread or open items within the first 50, and adds 5 on "show more" (`packages/client/ui-workspace/src/client/rows/WorkspaceBrowser.tsx`).
- In Apple Pi: every folded list (tasks, terminals, commands, bench) shows what is live or needs the human, never hides such an item behind its fold count, and folds the rest. This is already the rule. dsh's mechanism makes it a single shared helper with one test.
- Reason not to: Apple Pi's rail roll-ups may already do this. It is a consolidation, not a new behavior.

**15. Input modality rules**

- dsh: hover only under `(hover: hover)`, `data-input-modality` for focus rings, key hints hidden on coarse pointers unless the keyboard is used, `aria-keyshortcuts` from one registry that rejects overlapping defaults (`docs/web-styling.md`, `packages/client/shortcuts/README.md`, `packages/client/ui-primitives/README.md`).
- In Apple Pi: wrap the hover rules in `(hover: hover)`. Give the pin and the row menu a non-hover path. Print keys from one registry that also feeds `?` and `aria-keyshortcuts`, and have a test reject a key bound twice.
- Reason not to: Apple Pi is used at a desk with a mouse and keyboard, so touch is rare.

---

## What Apple Pi should deliberately NOT take

- **Plugin UI in the main realm.** dsh's agent-created pages become unsandboxed same-origin plugins, and its "isolation" is "not a security boundary". Apple Pi's sandboxed views with `propose` are the better design. Keep them.
- **Display settings in place of derived answers.** dsh has four Work-details modes, a collapse-timing setting, a replies-after-collapse setting, and a queue/steer default. Each is a setting where Apple Pi derives the answer from facts (quiet, seen, live).
- **Allow-once as the only approval scope at scale**, with one pending interaction per Session and no backlog count. Hundreds of agents would make this an approval treadmill. Apple Pi's oldest-first Needs You queue with a count is right.
- **Branching only from the last message.** Apple Pi forks at any exact entry, which is better.
- **Hidden rows.** dsh hides the system prompt and permission commands. Apple Pi shows what the model saw. Keep that.
- **A mascot and shimmer as ornament.** The whale and the shimmer sweeps are motion for brand. Apple Pi's motion means only work in progress.
- **Rounded R4–R28 superellipse geometry, 0.5px hairlines and translucent menu vibrancy.** That is dsh's look. Apple Pi's look is square, 1px and neutral.
- **Toasts as the primary feedback.** In Apple Pi a result is a recorded mark in place, not a 3s toast.
- **Manual drag ordering of lists.** It conflicts with "rows never re-sort" and creates per-browser state.
- **Different key bindings for the same action on Desktop and Web.**
- **A 445-line review procedure.** The relationship rules (section 4) are worth having. The process around them is not.
- **`action-card` fenced JSON in prose as an interaction channel.** Apple Pi already has requests to the human and `Choice` in views. A second channel hidden inside words would blur the one rule.
- **Live-file deliverables**, as idea 8 explains.

## Things in dsh's interface that look like mistakes

- A search result opens the Session, not the matching event.
- A pending interaction inside a collapsed group does not reach the group header, so attention is lost in a fold.
- The chat transcript is fully mounted. Only the secondary ledger is virtualized.
- Perf tests "report without timing assertions". Only one stress test holds a budget, and none run in CI.
- The plan review's second action has two names: "Request changes" in the client and "Keep planning" in `packages/plan/plan-mode/README.md`.
- The secret mask keeps the first 8 characters, which is often enough to identify a key.
- Draft attachments are lost on reload, while question drafts persist. The two persistence rules disagree.
- Sub-agents are listed for `@`, but picking one inserts plain text, not an addressable reference (`packages/client/ui-subagent/README.md`).
- The settings screenshot (`docs/user/guide/providers-models-page.png`) breaks dsh's own rules:
  - a dashed "Add model provider" card;
  - an explanatory sentence under every heading;
  - a warning sentence in orange that tells the user what to do.
