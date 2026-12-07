# Handoff

Written 2026-12-06 by the orchestrating agent for whoever takes the work forward. `README.md` says what the product is and how to run it. `docs/design.md` holds the binding interface rules. This file says where the work stands, what is proven, what is not, and what to do next.

## The goal, in the owner's words

- "give a capable agent an environment in which it can invent its own way of working. Give the human a web workspace in which they can see what actually happened, address any live agent, point to exact evidence, and stop the work. A software factory is something agents can build here—not something you should hardcode."
- "something more powerful, composable, expressive than ever created before".
- The scale standard: "4 weeks, billions of tokens, thousands of sends/forks, hundreds of terminals, hundreds of tasks, etc. and even scale that bigger."
- The model-facing surface stays tiny: a system prompt of facts and exactly eleven tools (`bash, start, fork, send, workspace_sql, link, create_task, work_on, leave_task, set_task_status, verify`). Everything else is reached through the `agent` command and files.
- Worked examples (a review queue, a board) must be emergent: built by agents from general parts. No file under `src/` may know a domain word such as review, approve, queue or kanban.

## Standing rules from the owner

- The orchestrator is the chief architect and decides; it may overrule `docs/spec.md`. Implementation is done by subagents; the orchestrator briefs, reviews, commits.
- The interface says "agent", never "trajectory". No explanatory prose, no labels on obvious things ("Say less"). No tan or beige. No dashed borders. No repeated glyph on agent-made views.
- Outside projects give ideas and taste, never code. DeepSeek Harness may also shape the core, restated in this project's own parts.
- No arbitrary limits, timeouts or caps typed in code; a bound in a test comes from a measurement.
- Never read or write `~/.pi`. Never touch `../apple-pi`. No remote, no push. No real provider calls except in a run the owner budgets.
- Subagents never commit and never run `pkill` or `killall`. `src/bin/agent` must stay executable. Run `npm run check` before every commit.

## The design in one page

- **One attributed operation layer** (`src/operations.ts`, `src/tasks.ts`). Every model tool is an operation. The human calls it through `POST /api/ops/:name`. A program an agent runs calls it as that agent: `agent <operation> '<JSON>'` (`src/bin/agent`). Some operations are not model tools: `watch`, `retire`, `stop`. `agent help` lists them.
- **One record** (`src/store.ts`): SQLite. Agents read it with `workspace_sql`. Each inference's request is rebuilt from the record and checked against a hash taken at dispatch.
- **Links are the shared structured record.** `link {from, relation, to, note}` with a free vocabulary. Each end is stored parsed (`kind`, `key`, `agent` id, `revision`, `fragment`) with indexes, so joins need no text matching. A message's references are `cites` links. The human's choice in a view is `human chose <option>`.
- **Scripts react to records.** `agent watch '{"sql": …}'` prints the rows each time the result changes. Run in a line-steered background command it wakes its agent with no polling.
- **Agent-made views** (`src/instruments/`, `src/ui/views/`). A JSON file (component catalog) or an HTML page in an `instruments/` folder is a page of the interface. In a task directory it is a tab of the task. In the agent's own directory it is a place in the navigation (`/view/<Agent>/<name>`).
  - Reads: `sql` (also over the view's other sources, with `from`), `file`, `files` (a folder as rows; Markdown with front matter), `run` (a command as the owning agent, arguments bound to view state, optional `every` and `stream`). Evaluated on the host; each source re-runs on its own trigger.
  - Writes: `propose` offers a real operation. The host prints the real operation in the composer and the human commits it. A `proposed-by` link ties the new record to the view revision.
  - The reference agents read on demand is generated to `<state>/views.md` and `<state>/views/<family>.md` from `src/instruments/reference.ts`.
- **A directory extends the host** (in progress, see below): `instruments/` (pages), `operations/` (an executable callable as `agent <name>`), `standing/` (an executable the host keeps running; its lines wake its owner). What a directory adds lives as long as its owner.
- **Lifecycle.** A human Stop holds an agent until the human writes to it and reaches the agents it started. `retire` is final, cascades the same way, frees the name (oldest-retired first), keeps the record, removes the agent's directory.
- **Interface places** (`src/ui/`): the floor (desks or rows, ordered by need), the rail (navigation, Needs You, agent tree, machine), the score strip, the record page, the Tasks page, terminals with a private step, the palette, the composer.

## What is committed and proven

`git log` tells the story; the last code commit before this file was `b3a3810`. Proven means a test at the public seam passes when run alone.

| Area | Proof |
|---|---|
| Forgiving inputs (case, `@`, numbers as text), nearest-name refusals | `test/forgiving.test.ts` |
| Names: 809 real names, then built names with no end | `test/operations.test.ts` |
| Sessions released when settled; state build 27 ms at 2,000 agents | `test/long-run.test.ts` |
| Storage for a month: 587 bytes per inference (was 572 KB), append-only transcript, host start 96 ms, state events as diffs of about 1 KB | `test/long-run.test.ts`, `test/stack.test.ts` |
| Stop holds, reaches descendants, refuses held agents' operations | `test/stop.test.ts` |
| Links with parsed ends, `cites`, `chose`, `agent watch`, long-lived SQL readers | `test/links.test.ts`, `test/sql.test.ts`, `test/choices.test.ts` |
| View sources (`file`, `files`, `run`, SQL over sources, streams, field paths) | `test/view-sources.test.ts`, `test/instruments-validate.test.ts` |
| `propose` and the composer's pending acts | `test/proposals.test.ts` |
| Agent-owned global views | `test/places.test.ts` |
| Tasks page and rail at 400 tasks | `test/scale.test.ts` |
| Retire, agent-side stop, name reuse | `test/retire.test.ts` |
| Usage totals flat per inference, lineage table, dropped entries, wire hash, model-surface fixture, real entry path | `test/derived.test.ts`, `test/compose.test.ts`, `test/main.test.ts` |

## What is not proven

- **The whole suite has not been run on a quiet tree since many lanes landed.** Under load, different tests fail on different runs. Known failing or suspect: `test/browser.test.ts` (2; old selectors `pid` in `.hostbar`, `nav button.trajectory`), `test/identity.test.ts` (sign-in text), `test/attention.test.ts` (palette fork navigation), `test/tasks.test.ts` "web view lists tasks" (page shows "connecting" after a status change), `test/instruments.test.ts` (several, among them "change handler runs one at a time"), `test/places.test.ts` (composer recipient chips), `test/review.test.ts`, `test/view-forms.test.ts`, `test/timeline.test.ts`. First job: run `npm test` alone and fix or delete each.
- **The interface at a month's size.** See "The month" below. It did not paint.
- **Emergence with real models.** No real agent has yet built a tool (a review system, a board) from the parts without being told how. An earlier paid trial ($3 of $6) showed agents read `views.md` unprompted and write valid views. Nothing has been recorded of a real agent using `agent`, `link` vocabularies, `watch` or `propose`.
- Linux (file watches, process handling). Real provider payload hashes (the faux provider needs the harness to fire the hook).

## The month

`npm run month [empty dir]` seeds four weeks of use (about 2,500 agents, 127k entries, 44k messages, 17k commands, 510 tasks, 350 terminals; about 130 s; about 1.2 GB) and starts a host on it. The audit is `docs/research/month-audit.md`.

Found on that seed, before the fix lane:
1. The floor never painted in three minutes. `useRecords` refetched the whole `/api/timeline` (63.5 MB) after every host event (`src/ui/attention.ts`).
2. Main thread idle 2.7%: `model()` in `timeline.tsx`, O(n²) tree walks in `attention.ts` and `rail.tsx`.
3. `/api/state` 3.0 MB in 10 s on real-shaped data.
4. The host died once out of memory (4.1 GB heap, two tabs); suspected: the event stream has no backpressure (`src/server.ts`).
5. Rows density draws every agent (189k DOM nodes). Needs You at 25 items hides the agent tree. Number formats break at billions. Search scans entry JSON with `LIKE`.

A lane ("make the month paint") was working on exactly this list when this file was written. See "Lanes in flight".

## Lanes in flight when this file was written

Each lane is a subagent with a written brief. Their final reports are in the orchestrator's conversation; the state of the tree is the truth. If you take over, check `git status`, run `npm run check`, then read the files named here.

| Lane | Scope | Where to look |
|---|---|---|
| Directory extensions | `operations/`, `standing/`, a registry SQL view of everything agents made, `propose` and palette integration, one prompt sentence | `src/extensions.ts`, `test/extensions.test.ts`, the finder in `src/instruments/files.ts` |
| Acts 2 and HTML | one representation of a pending act; a view sees its own proposals; checker checks operation parameters (`src/parameters.ts`); composer says less; allow one view revision to act without asking; `applePi.render` mounts host components inside an HTML page (`src/ui/views/frame.tsx`, `frame-shim.ts`); isolation tests | `test/proposals.test.ts`, `test/fixtures/views/workbench.html` |
| Month paint | the list in "The month" | `src/ui/attention.ts`, `timeline.tsx`, `rail.tsx`, `floor.tsx`, `trajectory.tsx`, `facts.ts`, `src/server.ts` |

See the end of this file for their outcome, if the orchestrator had budget left to record it.

## Decisions taken that the owner has not confirmed

- A view's command does not count against the host's Bash budget (an engineer's choice in the data lane).
- Retire keeps all database rows. Each retired agent gives back only about 27 KB on disk. An erase act is not built.
- The host retires nothing by itself; no timer. An agent can run any policy with `workspace_sql`, `stop` and `retire`.
- A view in a task the human created cannot run commands or define operations (it has no owning agent).
- The script command is `agent`, which collides with other tools named `agent` on the owner's PATH outside host-started commands.
- Provider request bytes are not stored, only their hash.

## Next steps, in order

1. Get to a quiet tree: `npm run check` clean, `npm test` run alone, every failure fixed or its test deleted with a reason. Commit.
2. Finish or verify the three lanes above. Open the month seed and look at every place yourself.
3. From the DeepSeek Harness research (`docs/research/deepseek-core.md`, `deepseek-interface.md`, `deepseek-long-run.md`: each ranks fifteen ideas with cost and a reason not to), not yet built:
   - a time on `send` (`at`): a message delivered later that survives a restart;
   - an atomic SQL precondition (`when`) on writing operations, for script and human callers only;
   - refuse-only SQL guards on operations;
   - provider keys kept out of agents' command environment;
   - Pi's hidden retries recorded; the time of the last stream byte as a fact (no stall timeout typed in code);
   - activation that loads only what the model reads (finding: `createLive` must give Pi the earlier system, `thinking_level_change` and `model_change` entries re-chained; see `sdk.js` near line 280 and `agent-session.js`);
   - interface: a message to a busy agent shown as pending and editable until delivery; a run of tool calls folded to one line of facts; first and last lines of long output; an outline beside a long record; a non-hover path for the pin and the row menu.
4. The real-model run: several agents, each given one plain sentence ("give the human a way to review changes in this workspace") and no hints. Pass: each builds a different working tool from links, views, operations and scripts, and none parses prose. A part that stops one of them is the next thing to build. The owner set $6 for the earlier run; ask before spending.
5. Smaller known defects: `agent watch` always prints a first line (scripts skip it with `read -r _`); `src/ui/views/live.tsx` finds a sent message's entry with `LIKE`; the Time view groups records by name, not id; `stop` facts from an agent are not counted by `human_stop_at` in `src/store.ts`; restore from a checkpoint puts every agent in one directory; "End private input" without Share tells the agent nothing; Retry on a failed agent sends the text "Please try again." instead of running the inference again; `docs/spec.md` still says `transcript.json`.

## How the work was run

- One orchestrator, up to nine subagent lanes at a time on one tree. Each brief names: what to read first, the owner's words, the decisions already taken, the files the lane owns, the other lanes editing now ("re-read a shared file right before each edit"), the rules above, the proof required at the public seam, and the shape of the report. Each lane must also say what is not proven and what an agent still cannot build.
- The orchestrator commits whenever `npm run check` is clean, so commits hold several lanes' work, some of it in progress. Commit messages say so.
- Screenshots and reports from lanes were written to the session scratchpad (`/private/tmp/claude-502/s/605852170980/scratchpad/`), which a reboot can clear. Nothing there is needed to build or test.
