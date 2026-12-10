# Handoff

**Frozen handoff from 2026-12-07.** This preserves the orchestrating agent's then-current decisions and evidence; it does not define standing operator policy today. The tools, authority, tests, rules and proposed next actions below describe that date. For current entry points see [README](../README.md), [operation schemas](reference-schemas.md), [architecture map](architecture-governance/map.md) and [design rules](design.md). Follow the current human and workspace instructions rather than the archival rules here.

## The goal, in the owner's words

- "give a capable agent an environment in which it can invent its own way of working. Give the human a web workspace in which they can see what actually happened, address any live agent, point to exact evidence, and stop the work. A software factory is something agents can build here—not something you should hardcode."
- "something more powerful, composable, expressive than ever created before".
- The harness is a daily driver. Its database and state grow without bound, so nothing in the code or the interface may get worse because the history got longer.
- The model-facing surface stays small: a short system prompt and fifteen tools (`bash, monitor, terminal, start, fork, send, introspect, link, observe, create_task, set_task_title, work_on, leave_task, set_task_status, verify`), about 3,000 tokens (`test/fixtures/model-surface.txt`). Everything else is reached through the host's HTTP API from scripts, and through files. The count is not sacred: an act agents do often gets a model tool.
- A task is a directory. `task.md` there is the description, of any length; the database holds only the index.
- Worked examples (a review queue, a board) must be emergent: built by agents from general parts. No file under `src/` may know a domain word such as review, approve, queue or kanban.

## Standing rules from the owner

- The orchestrator is the chief architect and decides; it may overrule `docs/spec.md`. Implementation is done by subagents; the orchestrator briefs, reviews, commits.
- The interface says "agent", never "trajectory". No explanatory prose, no labels on obvious things ("Say less"). No tan or beige. No dashed borders. No repeated mark on agent-made views.
- Outside projects give ideas and taste, never code. DeepSeek Harness may also shape the core, restated in this project's own parts.
- No arbitrary limits, timeouts or caps typed in code; a bound in a test comes from a measurement.
- An example the owner gives is not a standard and not a name. Name the property, not the example.
- Never read or write `~/.pi`. Never touch `../apple-pi`. No remote, no push. No real provider calls except in a run the owner budgets.
- Subagents never commit, stash or reset, and never run `pkill` or `killall`. Run `npm run check` before every commit.

## The design in one page

- **One attributed operation layer** (`src/operations.ts`, `src/tasks.ts`). Every model tool is an operation. The human calls it through `POST /api/ops/:name`. A script an agent writes calls it as that agent: `curl -H "Authorization: Bearer $APPLE_PI_TOKEN" -d '<JSON>' $APPLE_PI_URL/api/ops/<operation>`; the host sets both variables in every bash command, terminal and service. Some operations are not model tools: `retire`, `stop`. `GET /api/ops` lists them all. `<state>/reference/host.md`, written at start, describes this call and the `operations/` and `services/` folders.
- **The prompt follows Freehand** (arXiv 2612.02442; `docs/research/freehand.md`). Order: the host is one minimal loop; "Nothing else is decided for you"; approach and context are the agent's to manage; the aim; the editable stack file (`context.json`, never shortened by the host) and why to manage it; the transcript; messages; the `curl` call to the host's HTTP API; one `[host]` line of readings at each request (inference number, model, context of window, tokens, cost, minutes, Bash budget); a reply without a tool call ends the run and the agent then waits at no cost. The prompt builder and `readings()` are in `src/host.ts`.
- **One record** (`src/store.ts`): SQLite. Agents read it with `introspect`. Each inference's request is rebuilt from the record and checked against a hash taken at dispatch.
- **Links are the shared structured record.** `link {from, relation, to, note}` with a free vocabulary. Each end is stored parsed (`kind`, `key`, `agent` id, `revision`, `fragment`) with indexes, so joins need no text matching. A message's references are `cites` links. The human's choice in a view is `human chose <option>`.
- **Scripts react to records.** A script polls `introspect` through the HTTP API. Run with `monitor` for a completion wake, `wake: "event"` for bounded JSON event notifications, or `wake: "lines"` for notifications on every stdout line. Both notification modes batch wakes over 3 seconds or until completion; agent-owned services retain batched line-steering.
- **Tasks** (`src/tasks.ts`). `create_task {title, body?, path?, parent?}` makes or adopts a directory and returns the path of `task.md`. The row indexes title, status (draft, ready, blocked, closed), current blocker reason and JSON references, directory, parent, creator, the entry and task it was made from, and the revision, line count and front matter of `task.md`. `work_on {task, pickup?, when?}` joins; `when` is the caller's own read-only SQL condition, run again inside the write transaction, so a claim is atomic without the host knowing the caller’s own criteria such as priority. The result is a brief: description facts, participants, unanswered requests, link counts, parent, children. Retire ends participation. The task page draws `task.md` live, lists the directory, and shows links in both directions.
- **Agent-made views** (`src/instruments/`, `src/ui/views/`). A JSON file (component catalog) or an HTML page in an `instruments/` folder is a page of the interface. A view is a place; a fenced `view` block in a reply or a `send` body is a statement: drawn in place, frozen (no data sources, no live parts), its choices recorded against the entry or message.
  - Reads: `sql` (also over the view's other sources, with `from`), `file`, `files` (a folder as rows; Markdown with front matter), `run` (a command as the owner, arguments bound to view state, optional `every` and `stream`). Evaluated on the host; each source re-runs on its own trigger.
  - Writes: `propose` offers a real operation. The host prints the real operation in the composer and the human commits it. The human can let one view revision act directly. A `proposed-by` link ties the new record to the view revision.
  - An HTML page gets `applePi` (the same reads and writes, plus `render` to mount host components).
  - Components: charts (line, area, bar, stacked, scatter, heat, histogram, box, pie, donut, radar, funnel, treemap, calendar, with facets), `Sparkline`, `Gauge`, `Flow`, `Pivot`, `Json`, `Feed`, `Calendar`, `Tags`, `Segmented`, `MultiSelect`, `DateRange`, `Drawer`, `Log`, `Gallery`, a windowed `Table`. Drawing languages, in views and as fences in any reply: `mermaid`, `vega-lite`, `svg`, `math`. Each loads on first use (`src/ui/drawing/`).
  - `open` takes a view reference in any reasonable form; one resolver (`viewNamed` in `src/instruments/files.ts`) serves the interface, the checker and the host. A reference that names no view is refused at check time and reported to the author when drawn.
  - An HTML page runs in a frame the host serves (`POST /frame`) with its policy in the response headers. The owner judged this good enough; do no more work on it without a request.
  - The reference agents read on demand is generated to `<state>/reference/views.md` and `<state>/reference/views/<family>.md` from `src/instruments/reference.ts`.
- **A directory extends the host** (`src/extensions.ts`). Three folders, the same in each home: `instruments/` (pages), `operations/` (an executable called with `POST /api/ops/<name>`, JSON on stdin), `services/` (an executable the host keeps running; each line it prints wakes its owner). Three homes:

  | Home | Owner | Lives as long as |
  |---|---|---|
  | `<state>/trajectories/<agent id>/` | that agent | the agent (retire removes it) |
  | `<task directory>/` | the task's creator | the task |
  | `<state>/shared/` | the reserved record `workspace`, with an ordinary agent's authority | the workspace |

  An agent keeps a tool by moving it into the shared home. A shared view is at `/view/workspace/<name>`. A shared service wakes nobody. A service revision the host has not seen at start, and a service the human cancelled, wait for the human in Needs You.
- **Lifecycle.** A human Stop holds an agent until the human writes to it and reaches the agents it started. `retire` is final, cascades the same way, frees the name (oldest-retired first), keeps the record, removes the agent's directory.
- **Commands at scale.** A command's output is in files under its owner's directory; the rail's machine section shows only live things; indexes serve every list by call, agent and end time. Search is an FTS5 index (`entry_text`).
- **Interface places** (`src/ui/`): the host bar (search field, waiting tile, meters, Stop all), the floor (desks or rows, ordered by need), the rail (navigation with drawn icons, views with their age and pins, Needs You, agent tree, machine), the score strip (one lane per agent, idle gaps folded), the record page (each tool call one line until pressed), the Tasks page, terminals (private while the human holds one), the palette, the composer.
- **Rail views.** Each shows the time since its last change, newest first, and dims after a week. A pin is the link `human pinned file:<view path>`; `unpinned` undoes it; the latest decides. Pinned views come first with no age and never fold.

## What is committed and proven

`git log` tells the story. Proven means a test at the public seam passes; see the suite result below for the state of each file.

| Area | Proof |
|---|---|
| Forgiving inputs (case, `@`, numbers as text), nearest-name refusals | `test/forgiving.test.ts` |
| Names: 809 real names, then built names with no end; reuse after retire | `test/operations.test.ts`, `test/retire.test.ts` |
| Sessions released when settled; state build 27 ms at 2,000 agents | `test/long-run.test.ts` |
| Storage that does not grow with history: 587 bytes per inference (was 572 KB), append-only transcript, host start 96 ms, state events as diffs of about 1 KB | `test/long-run.test.ts`, `test/stack.test.ts` |
| Stop holds, reaches descendants, refuses held agents' operations | `test/stop.test.ts` |
| Links with parsed ends, `cites`, `chose`, long-lived SQL readers | `test/links.test.ts`, `test/sql.test.ts`, `test/choices.test.ts` |
| View sources (`file`, `files`, `run`, SQL over sources, streams, field paths) | `test/view-sources.test.ts`, `test/instruments-validate.test.ts` |
| `propose`, pending acts in the composer, direct acts per revision, HTML pages with host components | `test/proposals.test.ts`, `test/pages.test.ts` |
| Agent-owned views as places | `test/places.test.ts` |
| Directory extensions and the shared home (outlives its author, Stop all, Start from Needs You) | `test/extensions.test.ts` |
| Retire, agent-side stop | `test/retire.test.ts` |
| Tasks page and rail with 400 tasks and 20,000 finished commands | `test/scale.test.ts` |
| The interface on a long history: state, score, record and event stream stay the size of the screen | `test/long-history.test.ts` |
| Usage totals flat per inference, lineage table, dropped entries, wire hash, model-surface fixture (12 tools, the prompt), real entry path | `test/derived.test.ts`, `test/compose.test.ts`, `test/main.test.ts` |
| Tasks as directories, atomic `when`, the brief, provenance, no dead claims | `test/tasks.test.ts` |
| Inline views, chart kinds, components, drawing languages | `test/inline-views.test.ts`, `test/charts.test.ts`, `test/view-parts.test.ts`, `test/drawing.test.ts` |
| View references in every form, refusals with the nearest name | `test/view-references.test.ts` |
| Commands at scale | `test/commands-scale.test.ts` |
| Scripts call operations through the HTTP API as their agent; the prompt's `curl` line works as written; bash, terminals and services carry `APPLE_PI_URL` and `APPLE_PI_TOKEN` | `test/operations.test.ts` |
| Rail ages, order, pins, fold | `test/places.test.ts` |
| Record fills its width; tables do not break inside a word; `<br>` in agent Markdown | `test/record.test.ts` |

### The interface on a large history

`npm run long [empty dir]` seeds a large workspace (about 2,500 agents, 127k entries, 44k messages, 17k commands, 510 tasks, 350 terminals; about 1.2 GB; the seed takes minutes) and starts a host on it. The audit that found the faults is `docs/research/large-history-audit.md`.

Measured on that seed at 1440 px, before and after the fix lane:

| | Before | After |
|---|---|---|
| Floor first paint | none in 3 minutes | about 1 s |
| Bytes to show the floor | 63.5 MB `/api/timeline`, again after each host event | 2.5 MB, of which 1.9 MB is the app bundle and 0.33 MB `/api/score` |
| Floor DOM nodes | 189k (rows) | 5.4k |
| Main thread idle | 2.7% | 93% |
| Largest record (5,157 entries) | not measured | opens in about 0.9 s, 6.0k nodes |

The lane was stopped by the owner before its final report, so its numbers come from its result files and its own account of what remains is lost. Not rechecked after the stop: the host's memory with several tabs open (it died once at 4.1 GB before the fix; the event stream had no backpressure) and `/api/state` time on real-shaped data. None of these numbers was measured again after the later interface work (inline views, one-line tool calls, rail ages).

Search ingestion was super-linear because the open-time `PRAGMA optimize=0x10002` recorded a two-row count for the FTS5 data table. With `0x02` the cost per entry at 40,000 entries fell from 2,358 µs to 123 µs.

## Suite result

Whole suite on a quiet tree, 2026-12-07, after commit `5633199` plus the fixes that follow it: 231 tests, 229 pass, 1 fail, 1 skipped, in 188 s. `npm test` builds, then runs every file with a 300 s limit for each test; the harness closes every host, server and browser a test opened, so the run ends by itself.

Failing in that run: `test/composer.test.ts` "a draft from a view opened beside an agent's record…" (see the flaky tests below).

Flaky under load (found by running a file several times in parallel with itself):

- Fixed, product: `test/proposals.test.ts` "the human lets one view revision act directly…" and part of the `composer` failures. The host watched a task's `instruments/` only after its directory watch reported the folder; a folder made just after the task was missed, because a macOS directory watch goes live late, and the folder was then never watched. The task directory is now one recursive watch (`watchInstruments` in `src/host.ts`). Alone, the proposals test went from 6 of 6 failing to 6 of 6 passing.
- Fixed, test: `test/inbox.test.ts` waited for the collector's commit, which comes before its doorbell line; it now waits for the line.
- Not explained: `test/composer.test.ts` "a draft from a view opened beside…" (about 1 run in 12 at 12 parallel copies, and in the suite run above). The first click on the frame's button does not run its handler; a second click works; the frame loads once. `test/attention.test.ts` "the palette forks… stops a trajectory by keyboard alone" timed out once in 4 parallel copies and never in 16 more. `test/reading.test.ts` "the record keeps the human's place…" timed out once in a suite run (the record did not follow to its end).
- Not the cause of any of these, still open: the interface opens the `/api/watch` stream once (`watchAgain` in `src/ui/api.ts`) and does not open it again if it ends, and the server drops watch errors (`src/instruments/files.ts`); `/api/events` reconnects.

A later run on the final tree (commit `11140b2`): 231 tests, 228 pass, 2 fail, 1 skipped, in 194 s. Both failures are different tests from the run above, and neither is explained:

- `test/extensions.test.ts` "an executable in services/ runs as its owner…": the failure fact it read was for the `approvals` service, not the `broken` one it expected.
- `test/scale.test.ts` "forty agents: done, next unread, the filter by prefix…": a page navigation timed out after 30 s.

So each whole run so far has one or two failures, never the same ones, and each passes alone. Treat the suite as not yet stable under its own load.

Never wait on a whole-suite run without a guard: `perl -e 'alarm 1800; exec @ARGV' npm test`.

## What is not proven

- **Emergence with real models.** No real agent has yet built a tool (a review system, a board) from the parts without being told how. Seen in the owner's own workspace: an agent read the views reference unprompted, made a workspace view and wrote an inline view with a button. Nothing has been recorded of a real agent using `link` vocabularies, scripts that call the HTTP API, `propose`, `operations/`, `services/` or `when`.
- **The new prompt with a real model.** No provider call was made. Unknown: whether agents now edit their stack on long work, and whether the `sleep` polling stops (one agent ran `sleep` 12 times in 137 commands while it waited for a message that would have woken it).
- A stream that closes a fence while drawing (flicker). The second pass of `when` under contention from many hosts' worth of agents. Browsers other than Chrome for the HTML frame.
- The large-history items named above.
- Linux (file watches, process handling). Real provider payload hashes (the faux provider needs the harness to fire the hook).
- A choice on a shared view in Needs You is built and has no test. The `@` typeahead and the floor with the `workspace` record are covered only through `state()`.
- On macOS a directory watch goes live some time after it is made; a change in that time is missed. A task directory is now watched whole (recursive), so only changes in the moment after the task is created or the host starts can be missed, not every later change in a folder that appeared then.

## Decisions taken that the owner has not confirmed

- A view's command does not count against the host's Bash budget.
- Retire keeps all database rows. Each retired agent gives back only about 27 KB on disk. An erase act is not built.
- The host retires nothing by itself; no timer. An agent can run any policy with `introspect`, `stop` and `retire`.
- Provider request bytes are not stored, only their hash.
- A service the human cancels waits for the human; it does not restart. This holds for agents' services too.
- There is no user-global home for extensions (one per machine across workspaces). The widest home is the workspace's `<state>/shared/`.
- In the record, tables, code and output use the full width; running prose keeps a measure of 72 characters (`--prose`).
- A chosen row or entry is a faint fill with a left ink bar; the outline is for keyboard focus only.
- An inline view is frozen and cannot read data; a view that must stay current is a file.
- The host knows no relation word, task type or priority. `pinned` and `unpinned` from the human are the only relation words the interface reads, besides `chose`.
- Retiring an agent deletes its command output files (the owner agreed).
- A schema change needs a fresh state directory; the host refuses an old one. There are no migrations.
- A command whose `load` is more than the whole Bash budget is refused at once ("Command N was refused: its load L is more than the host's whole Bash budget of B."), except at a budget of 0, which holds all work until the human raises it. `load` has no typed maximum; load 0 runs at once and holds nothing. A budget lowered below a queued load still only delays it.
- Owed words (README, `debts` table, `reportBrokenDebts` in `src/host.ts`, `test/debts.test.ts`): a message that pays a debt opens none back unless it is a request, so a child's report does not make its parent owe it a word; a run a restart cut or a provider error ended is not reported until the agent ends a run itself; test scenes where a started agent replied only in its transcript now reply with a quiet `send` (crowd, timeline, tasks, stack, bash, operations), or count the fact (checkpoint, retire); the table changed the schema, so an old state directory is refused.
- The host watches each open task's directory whole (one recursive watch). On macOS this costs the same as before; on Linux, Node watches every subdirectory, which can be many in a large task directory.

## Next steps, in order

1. Find the cause of the unexplained flaky tests in "Suite result" (start at the frame click in `composer`). Commit on a clean `npm run check`.
2. Open `npm run long` and look at every place yourself; recheck the three large-history items named above.
3. From the DeepSeek Harness research (`docs/research/deepseek-core.md`, `deepseek-interface.md`, `deepseek-long-run.md`: each ranks fifteen ideas with cost and a reason not to), not yet built:
   - a time on `send` (`at`): a message delivered later that survives a restart;
   - refuse-only SQL guards on operations;
   - provider keys kept out of agents' command environment;
   - Pi's hidden retries recorded; the time of the last stream byte as a fact (no stall timeout typed in code);
   - activation that loads only what the model reads (finding: `createLive` must give Pi the earlier system, `thinking_level_change` and `model_change` entries re-chained; see `sdk.js` near line 280 and `agent-session.js`);
   - interface: a message to a busy agent shown as pending and editable until delivery; an outline beside a long record.
   - also offered and not built: cost per task from focus intervals; an erase act.
4. The real-model run. First a long single-agent task, to see whether the agent edits its stack and waits without polling. Then several agents, each given one plain sentence ("give the human a way to review changes in this workspace") and no hints. Pass: each builds a different working tool from links, views, operations and scripts, and none parses prose. A part that stops one of them is the next thing to build. The owner set $6 for the earlier run; ask before spending.
5. Smaller known defects:
   - the `/api/watch` stream is not opened again when it ends, and the server drops watch errors;
   - the checker lets `bash` through as a proposable name (it is refused only at commit);
   - the Time view's Compare and Exchange panels load the whole history;
   - `openChoices` parses unanswered inline blocks again at each state change;
   - a new terminal that waits for Bash budget shows nothing;
   - a `Choice` in the floor tail and in the side-panel thread is disabled;
   - Vega's CSV parse throws inside an HTML frame;
   - in the rail, a gap of about one row sits above "+N" when the views fold, and more pinned views than fit make the rail scroll;
   - `src/ui/views/live.tsx` finds a sent message's entry with `LIKE`;
   - the Time view groups records by name, not id;
   - `stop` facts from an agent are not counted by `human_stop_at` in `src/store.ts`;
   - restore from a checkpoint puts every agent in one directory;
   - Retry on a failed agent sends the text "Please try again." instead of running the inference again;
   - a running service blocks `retire` of its owner;
   - the floor desk caps its whole conversation at 72 characters, so a table there does not get the width it gets in the record;
   - a `<br>` in a paragraph (not a table cell) gives a blank line, not a single break;
   - at 1000 px and below the Bash slot gauge is hidden; with a large Bash budget the meters have a wide empty stretch at 1024 px;
   - record keys (`j`, `k`) do nothing while focus is on a rail row;
   - `docs/spec.md` still says `transcript.json`.

## How the work was run

- One orchestrator, up to nine subagent lanes at a time on one tree. Each brief names: what to read first, the owner's words, the decisions already taken, the files the lane owns, the other lanes editing now ("re-read a shared file right before each edit"), the rules above, the proof required at the public seam, and the shape of the report. Each lane must also say what is not proven and what an agent still cannot build.
- The orchestrator commits whenever `npm run check` is clean, so commits hold several lanes' work. Commit messages say so.
- A test run that is killed from outside can leave `node watch.mjs` processes behind (their working directory is under a temp folder named `apple-pi-outside-*`). Stop them by pid.
- Screenshots and reports from lanes were written to the session scratchpad (`/private/tmp/claude-502/s/605852170980/scratchpad/`), which a reboot can clear. Nothing there is needed to build or test.
