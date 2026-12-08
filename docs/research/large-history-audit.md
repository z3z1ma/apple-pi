# Apple Pi V2 after a month: audit

Seed: `npm run month <empty dir>` (test/month.ts). Last seed: 2,581 agents, 127,324 entries, 44,114 messages, 16,941 commands, 510 tasks (94 open), 350 terminals, 42,925 inferences. Seed time 130 s; state 1.2 GB. An earlier seed on an older tree: 238 s and 3.5 GB (the second host wrote a 1.7 GB transcript per agent at start).

## What is proven and what is not

- No screenshot survived. With the month loaded, the floor did not paint within 3 minutes at 1440 or 420, in light or dark. Three shoot runs all ended at the first place. The first run got one frame, 1440 light: an empty floor that reads "0 active 0 quiet", and Needs You (25) filling the rail. That file was deleted before a rerun and is cited below from notes. `shots/` is empty.
- A run that let the page load `/api/timeline` only once still did not paint the floor in 180 s. The refetch loop is not the only cause. DOM size is the other one.
- The host died once with a JavaScript heap out-of-memory error (4.1 GB), 24 minutes after start, with two headless tabs open. The cause in code is not proven (see D3).
- Each defect below comes from one of three sources: the one floor frame, a CPU profile of the floor (61 s, unminified build), or API timings with curl. For each, the source and the code are given.

## Ranked defects, worst first

1. **The floor never becomes usable after a month.** Screenshot: none; the floor did not paint in 180 s. In the first frame the human sees "0 active 0 quiet" and a blank floor. Cause:
   - `useRecords` refetches the whole `/api/timeline` after every non-partial host event (src/ui/attention.ts:107). The response is 63.5 MB and takes 13 s to build (src/store.ts:1314: every entry, inference, command and message of the month).
   - The floor waits for `tiers`, which waits for records (src/ui/floor.tsx:529).
   - Fix: the timeline must not be the floor's input. Send the attention counts the floor needs (unseen per agent, last write by the human) in state, and give the time page a time window.
2. **The renderer main thread is saturated (2.7 % idle).** The profile:
   - 44 % native (parse and layout);
   - `model()` 8 %, from src/ui/timeline.tsx:60, with `read.inferences.filter` per stack version at timeline.tsx:126, which is O(versions × inferences) = 16k × 43k;
   - `subtree` 5.7 % (attention.ts:165);
   - `roster` (rail.tsx:21) and `kids` (rail.tsx:215), each O(n²);
   - `activity` 2.1 %, `clock` 1.9 %.
   - The worst is in `useTiers`: `forgotten.some(root => subtree(...).includes(t))` for each agent (attention.ts:219), which is O(n² × roots).
   - Fix: build one parent→children map per state and group inferences by trajectory once.
3. **A stuck tab can kill the host.** run log: an out-of-memory error at 1,419 s. The stack shows `Set.forEach` → `Buffer.byteLength` on a large string. Probable cause, not proven: `writeEvent` (src/server.ts:42) writes with no backpressure to every listener that `emit` calls (src/host.ts:137). Repeated 63 MB timeline bodies may add to it. Host RSS reached 807 MB within 2 minutes of one tab in the second run. Fix: drop or coalesce events to a client whose `write` returns false.
4. **The floor draws every kept agent in rows density.** At 420 the floor had 189,159 DOM nodes and no screenshot finished in 180 s. Cause: src/ui/floor.tsx:540-541. Rows is chosen once seated agents are more than cols×2, and then all of `rest` is drawn. Rule this breaks: design.md "attention at scale". Fix: in rows, draw the seated agents and fold the rest into the bench count.
5. **Needs You pushes the tree off the rail.** The 1440 light frame (deleted) showed 25 items filling the rail to the fold, so the Agents tree was not visible. Cause: `NeedsYou` renders every need (src/ui/rail.tsx:39-55). Fix: show the oldest few and a count that opens the sheet (`n`).
6. **Mixed age formats in one list.** "Nov 9 22:36" sits next to "2h" and "9m" (the same frame). Cause: `When` switches format by age. Fix: use relative ages everywhere in lists ("27d") and give the absolute time on hover.
7. **Duplicate names in Needs You** (Benoit ×2, Vuvi ×2, Rati ×2), with no way to tell the two apart. Cause: rail.tsx:47 shows only `who`. Fix: show the request text, or group by agent with a count.
8. **Number slots break.** `tokens(3.2e9)` prints "3200000.0k" (src/ui/facts.ts:23). `dollars(1289.14)` prints "$1289.14" with no thousands separator (facts.ts:24). Fix: k/M/B steps and `toLocaleString`.
9. **The record page refetches the whole timeline on every new entry** (src/ui/trajectory.tsx:1424), plus commands and script calls on every state event (trajectory.tsx:1427-1430). For Mira (5,213 entries) the entries call is 6.2 MB and 7.7 s. Fix: fetch entries after the last seq, and stop fetching the timeline on this page.
10. **Open choices are refetched after every state event** (src/ui/main.tsx:136). The host `openChoices` scans all tasks and mentions (src/instruments/files.ts). The payload is small (5 KB, 0.14 s), but the scan cost grows with the workspace. In the frame, 25 = 15 answers + 10 private steps, so the 12 choices did not count. Not proven why.
11. **The palette builds about 10k lines**: four per agent, plus tasks (src/ui/palette.tsx:215 onward), from an O(n²) `roster`. Keystroke latency was not measured.
12. **Search does `LIKE` over every entry's whole JSON, then `json_tree`** (src/ui/palette.tsx:87-104). That is a full scan of a 673 MB database per query. Not timed.
13. **The `@` list in the composer** filters all 2,581 agents and calls `activity()` per row on every key (src/ui/composer.tsx:~305). Similar names (Vuvi, Vuvi-2) rank only by the written order.
14. **The tab title** counts needs ("(25) Apple Pi", attention.ts:245). It works, but at 25 or more it carries no signal; see D5.
15. **Host start** writes a transcript per agent: 100 s and 1.7 GB on the older tree. This was 28 s and 1.2 GB total on the current tree, so it is partly fixed.

Known items, confirmed briefly:

- Tasks sits in the rail (96 open) and competes with Needs You.
- The diamond before view names was not seen, because no view page was shot.
- Names past 809: forks use `-b88` style suffixes, and helper names repeat stems (Vuvi, Rati).
- Host `state()` is 3.0 MB and 10 s under load on the older tree.
- Retire: the human expects it in the agent's ⋯ menu and in a rail multi-select. `markDone` (attention.ts:168) clears only localStorage. A host-side retire must clear the agent from state, the timeline, Needs You, the palette and the `@` list.

## Measurements

| What | Value |
|---|---|
| `/api/state` | 3.0 MB, 10 s (older tree, under load) |
| `/api/timeline` | 63.5 MB, 13 s. 129k entries = 32.8 MB, inferences 11.7 MB, messages 9.7 MB, commands 5.9 MB |
| Mira entries / inferences | 6.2 MB, 7.7 s / 0.94 MB |
| `/api/choices/open` | 5 KB, 0.14 s |
| Floor first paint | never within 180 s (3 runs) |
| Floor DOM nodes at 420 | 189,159 |
| Renderer idle on floor | 2.7 % of 61 s |
| Host RSS, one tab | 475 → 807 MB in 2 min |
| Host death | out of memory at 4.1 GB heap after 24 min, two tabs |
| Seed | 130 s (simulate 95, host start 28, present 7); state 1.2 GB |
| React commit time per event, open times of other places, palette or `@` key latency, search time, 10-minute memory, localStorage size, first paint after reload | not measured: the floor never painted, so the browser runs stopped at the first place |

## Ten moves, in order

1. Stop refetching `/api/timeline` on host events. Put unseen counts and "the human wrote to" in state (attention.ts:107, store.ts:1314).
2. Add backpressure in `writeEvent` (server.ts:42), so a slow tab cannot kill the host.
3. Build the parent→children map once per state. Replace `subtree`, `roster` and `kids` (attention.ts:165/219, rail.tsx:21/215).
4. Group inferences by trajectory once in `model()` (timeline.tsx:126), and give the time page a time window.
5. In rows density, draw only seated agents; the rest is a count (floor.tsx:540).
6. Cap the Needs You rail by layout, not by a number: show the oldest, then "and N more". Rows: who, what and a relative age (rail.tsx:39).
7. Fix the number formats (facts.ts:23-24) and use one age format in lists.
8. On the record page, fetch entries after the last seq, and drop the timeline fetch (trajectory.tsx:1424-1430).
9. Index search: FTS5 over the text fields, instead of `LIKE` plus `json_tree` (palette.tsx:87).
10. Make retire a host operation, with multi-select in the rail, and rerun this audit with screenshots once moves 1-5 land.
