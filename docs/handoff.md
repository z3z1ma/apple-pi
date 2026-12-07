# Handoff

Written 2026-12-07 by the orchestrating agent for whoever takes the work forward. `README.md` says what the product is and how to run it. `docs/design.md` holds the binding interface rules. This file says where the work stands, what is proven, what is not, and what to do next.

## The goal, in the owner's words

- "give a capable agent an environment in which it can invent its own way of working. Give the human a web workspace in which they can see what actually happened, address any live agent, point to exact evidence, and stop the work. A software factory is something agents can build here—not something you should hardcode."
- "something more powerful, composable, expressive than ever created before".
- The harness is a daily driver. Its database and state grow without bound, so nothing in the code or the interface may get worse because the history got longer.
- The model-facing surface stays tiny: a system prompt of facts and exactly twelve tools (`bash, start, fork, send, workspace_sql, link, create_task, set_task_title, work_on, leave_task, set_task_status, verify`). Everything else is reached through the `pictl` command and files.
- Worked examples (a review queue, a board) must be emergent: built by agents from general parts. No file under `src/` may know a domain word such as review, approve, queue or kanban.

## Standing rules from the owner

- The orchestrator is the chief architect and decides; it may overrule `docs/spec.md`. Implementation is done by subagents; the orchestrator briefs, reviews, commits.
- The interface says "agent", never "trajectory". No explanatory prose, no labels on obvious things ("Say less"). No tan or beige. No dashed borders. No repeated mark on agent-made views.
- Outside projects give ideas and taste, never code. DeepSeek Harness may also shape the core, restated in this project's own parts.
- No arbitrary limits, timeouts or caps typed in code; a bound in a test comes from a measurement.
- An example the owner gives is not a standard and not a name. Name the property, not the example.
- Never read or write `~/.pi`. Never touch `../apple-pi`. No remote, no push. No real provider calls except in a run the owner budgets.
- Subagents never commit, stash or reset, and never run `pkill` or `killall`. `src/bin/pictl` must stay executable. Run `npm run check` before every commit.

## The design in one page

- **One attributed operation layer** (`src/operations.ts`, `src/tasks.ts`). Every model tool is an operation. The human calls it through `POST /api/ops/:name`. A program an agent runs calls it as that agent: `pictl <operation> '<JSON>'` (`src/bin/pictl`). Some operations are not model tools: `watch`, `retire`, `stop`. `pictl help` lists them.
- **One record** (`src/store.ts`): SQLite. Agents read it with `workspace_sql`. Each inference's request is rebuilt from the record and checked against a hash taken at dispatch.
- **Links are the shared structured record.** `link {from, relation, to, note}` with a free vocabulary. Each end is stored parsed (`kind`, `key`, `agent` id, `revision`, `fragment`) with indexes, so joins need no text matching. A message's references are `cites` links. The human's choice in a view is `human chose <option>`.
- **Scripts react to records.** `pictl watch '{"sql": …}'` prints the rows each time the result changes. Run in a line-steered background command it wakes its agent with no polling.
- **Agent-made views** (`src/instruments/`, `src/ui/views/`). A JSON file (component catalog) or an HTML page in an `instruments/` folder is a page of the interface.
  - Reads: `sql` (also over the view's other sources, with `from`), `file`, `files` (a folder as rows; Markdown with front matter), `run` (a command as the owner, arguments bound to view state, optional `every` and `stream`). Evaluated on the host; each source re-runs on its own trigger.
  - Writes: `propose` offers a real operation. The host prints the real operation in the composer and the human commits it. The human can let one view revision act directly. A `proposed-by` link ties the new record to the view revision.
  - An HTML page gets `applePi` (the same reads and writes, plus `render` to mount host components).
  - The reference agents read on demand is generated to `<state>/views.md` and `<state>/views/<family>.md` from `src/instruments/reference.ts`.
- **A directory extends the host** (`src/extensions.ts`). Three folders, the same in each home: `instruments/` (pages), `operations/` (an executable callable as `pictl <name>`, JSON on stdin), `services/` (an executable the host keeps running; each line it prints wakes its owner). Three homes:

  | Home | Owner | Lives as long as |
  |---|---|---|
  | `<state>/trajectories/<agent id>/` | that agent | the agent (retire removes it) |
  | `<task directory>/` | the task's creator | the task |
  | `<state>/shared/` | the reserved record `workspace`, with an ordinary agent's authority | the workspace |

  An agent keeps a tool by moving it into the shared home. A shared view is at `/view/workspace/<name>`. A shared service wakes nobody. A service revision the host has not seen at start, and a service the human cancelled, wait for the human in Needs You.
- **Lifecycle.** A human Stop holds an agent until the human writes to it and reaches the agents it started. `retire` is final, cascades the same way, frees the name (oldest-retired first), keeps the record, removes the agent's directory.
- **Interface places** (`src/ui/`): the host bar (search field, waiting tile, meters, Stop all), the floor (desks or rows, ordered by need), the rail (navigation with drawn icons, Needs You, agent tree, machine), the score strip, the record page, the Tasks page, terminals with a private step, the palette, the composer.

## What is committed and proven

`git log` tells the story. Proven means a test at the public seam passes; see the suite result below for the state of each file.

| Area | Proof |
|---|---|
| Forgiving inputs (case, `@`, numbers as text), nearest-name refusals | `test/forgiving.test.ts` |
| Names: 809 real names, then built names with no end; reuse after retire | `test/operations.test.ts`, `test/retire.test.ts` |
| Sessions released when settled; state build 27 ms at 2,000 agents | `test/long-run.test.ts` |
| Storage that does not grow with history: 587 bytes per inference (was 572 KB), append-only transcript, host start 96 ms, state events as diffs of about 1 KB | `test/long-run.test.ts`, `test/stack.test.ts` |
| Stop holds, reaches descendants, refuses held agents' operations | `test/stop.test.ts` |
| Links with parsed ends, `cites`, `chose`, `pictl watch`, long-lived SQL readers | `test/links.test.ts`, `test/sql.test.ts`, `test/choices.test.ts` |
| View sources (`file`, `files`, `run`, SQL over sources, streams, field paths) | `test/view-sources.test.ts`, `test/instruments-validate.test.ts` |
| `propose`, pending acts in the composer, direct acts per revision, HTML pages with host components | `test/proposals.test.ts`, `test/pages.test.ts` |
| Agent-owned views as places | `test/places.test.ts` |
| Directory extensions and the shared home (outlives its author, Stop all, Start from Needs You) | `test/extensions.test.ts` |
| Retire, agent-side stop | `test/retire.test.ts` |
| Tasks page and rail with 400 tasks and 20,000 finished commands | `test/scale.test.ts` |
| The interface on a long history: state, score, record and event stream stay the size of the screen | `test/long-history.test.ts` |
| Usage totals flat per inference, lineage table, dropped entries, wire hash, model-surface fixture (12 tools), real entry path | `test/derived.test.ts`, `test/compose.test.ts`, `test/main.test.ts` |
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

The lane was stopped by the owner before its final report, so its numbers come from its result files and its own account of what remains is lost. Not rechecked after the stop: the host's memory with several tabs open (it died once at 4.1 GB before the fix; the event stream had no backpressure), `/api/state` time on real-shaped data, and search (it scanned entry JSON with `LIKE`).

## Suite result

SUITE_RESULT

## What is not proven

- **Emergence with real models.** No real agent has yet built a tool (a review system, a board) from the parts without being told how. An earlier paid trial ($3 of $6) showed agents read `views.md` unprompted and write valid views. Nothing has been recorded of a real agent using `pictl`, `link` vocabularies, `watch`, `propose`, `operations/`, `services/` or the shared home.
- The large-history items named above.
- Linux (file watches, process handling). Real provider payload hashes (the faux provider needs the harness to fire the hook).
- A choice on a shared view in Needs You (`openChoices` reads only agents' views). The `@` typeahead and the floor with the `workspace` record are covered only through `state()`.

## Decisions taken that the owner has not confirmed

- A view's command does not count against the host's Bash budget.
- Retire keeps all database rows. Each retired agent gives back only about 27 KB on disk. An erase act is not built.
- The host retires nothing by itself; no timer. An agent can run any policy with `workspace_sql`, `stop` and `retire`.
- Provider request bytes are not stored, only their hash.
- A service the human cancels waits for the human; it does not restart. This holds for agents' services too.
- There is no user-global home for extensions (one per machine across workspaces). The widest home is the workspace's `<state>/shared/`.
- In the record, tables, code and output use the full width; running prose keeps a measure of 72 characters (`--prose`).
- The selected agent row in the rail keeps the ink outline; navigation rows use a left ink bar.

## Next steps, in order

1. Fix or delete each failing test in "Suite result". Commit on a clean `npm run check`.
2. Open `npm run long` and look at every place yourself; recheck the three large-history items named above.
3. From the DeepSeek Harness research (`docs/research/deepseek-core.md`, `deepseek-interface.md`, `deepseek-long-run.md`: each ranks fifteen ideas with cost and a reason not to), not yet built:
   - a time on `send` (`at`): a message delivered later that survives a restart;
   - an atomic SQL precondition (`when`) on writing operations, for script and human callers only;
   - refuse-only SQL guards on operations;
   - provider keys kept out of agents' command environment;
   - Pi's hidden retries recorded; the time of the last stream byte as a fact (no stall timeout typed in code);
   - activation that loads only what the model reads (finding: `createLive` must give Pi the earlier system, `thinking_level_change` and `model_change` entries re-chained; see `sdk.js` near line 280 and `agent-session.js`);
   - interface: a message to a busy agent shown as pending and editable until delivery; a run of tool calls folded to one line of facts; first and last lines of long output; an outline beside a long record; a non-hover path for the pin and the row menu.
4. The real-model run: several agents, each given one plain sentence ("give the human a way to review changes in this workspace") and no hints. Pass: each builds a different working tool from links, views, operations and scripts, and none parses prose. A part that stops one of them is the next thing to build. The owner set $6 for the earlier run; ask before spending.
5. Smaller known defects:
   - the checker lets `bash` through as a proposable name (it is refused only at commit);
   - `pictl watch` always prints a first line (scripts skip it with `read -r _`);
   - `src/ui/views/live.tsx` finds a sent message's entry with `LIKE`;
   - the Time view groups records by name, not id;
   - `stop` facts from an agent are not counted by `human_stop_at` in `src/store.ts`;
   - restore from a checkpoint puts every agent in one directory;
   - "End private input" without Share tells the agent nothing;
   - Retry on a failed agent sends the text "Please try again." instead of running the inference again;
   - a running service blocks `retire` of its owner;
   - the floor desk caps its whole conversation at 72 characters, so a table there does not get the width it gets in the record;
   - a `<br>` in a paragraph (not a table cell) gives a blank line, not a single break;
   - at 1000 px and below the Bash slot gauge is hidden; with a large Bash budget the meters have a wide empty stretch at 1024 px;
   - `docs/spec.md` still says `transcript.json`.

## How the work was run

- One orchestrator, up to nine subagent lanes at a time on one tree. Each brief names: what to read first, the owner's words, the decisions already taken, the files the lane owns, the other lanes editing now ("re-read a shared file right before each edit"), the rules above, the proof required at the public seam, and the shape of the report. Each lane must also say what is not proven and what an agent still cannot build.
- The orchestrator commits whenever `npm run check` is clean, so commits hold several lanes' work. Commit messages say so.
- Tests that start a host leave `node watch.mjs` processes behind when a run is cut short (their working directory is under a temp folder named `apple-pi-outside-*`). Stop them by pid.
- Screenshots and reports from lanes were written to the session scratchpad (`/private/tmp/claude-502/s/605852170980/scratchpad/`), which a reboot can clear. Nothing there is needed to build or test.
