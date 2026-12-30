# JS Profiler

**Which caller is making an expensive function do so much work?** Open **Apps → App library → JS Profiler → Add to Apps**, review the single HTML file and open it. The page starts with two real V8 recordings of a synthetic Apple Pi canvas workload. No profiler process, account, agent or background worker starts.

![JS Profiler showing a call to arrowPath in the synthetic canvas workload](preview.webp)

## Find the expensive call

**Drop one or two recordings anywhere in the app** or use **Open profiles**. Choose V8 `.cpuprofile` files or CPU profile JSON; no paths to type. If you need a recording, **Capture guide → Draft a capture request** prepares a plan for review without including profile data. You can also [capture it yourself](#capture-your-own-workload).

- **One file:** See the function with the highest direct cost and the path responsible for the most of that cost. The buttons above the chart show the first results. Pick one to inspect it, or use **Via** to compare callers without finding another rectangle. Via shows the top 40 paths by self cost plus the current path, nearest caller first. **Table ↓** reaches the complete ranking.
- **Two files:** See the largest matched changes in **After − Before** self cost. Check the order: a pair named `before.cpuprofile` and `after.cpuprofile` is recognized even if reversed. Otherwise file order applies. **Swap** reverses the comparison without picking again. **Δ Total** includes descendants.
- **Another iteration:** Drop a single file on a local analysis, or choose **Add After** / **Replace After**. Before stays fixed; the app follows the selected stack and zoom when they match. **Open profiles** starts fresh, as does dropping another pair. A failed import keeps both recordings. **Capture guide → Restore sample pair** or reload to discard local data.

The source picker shows **Scripts** first if they account for at least half the initial active recording’s self cost; otherwise it starts at **All frames**. Node, Wasm, V8 and frames without a source URL are grouped under **Runtime / other**; `node_modules` paths are **Dependencies**. This is a URL heuristic, not proof of ownership. Pick a group or one of the top 60 script and dependency files to rank just that source. Search temporarily spans all sources; choosing a scope clears search. Scopes change rankings, never the chart or percentage denominators.

## Try the sample comparison

1. **Before** opens on `arrowPath`. The outlined rectangle is one call path through `hitTest → itemBounds → arrowBounds`. Its total is **190.5 ms**. The function across all paths totals **575.9 ms**. Expand `arrowPath` in **Bottom-up** to see the separate stacks.
2. Choose **Call graph**. `arrowBounds` and `labelBox` both call `arrowPath`. Follow a caller or callee, then use the back arrow. The graph centers on a function across paths; edges sum the weight of each direct caller–callee relationship, not the number of calls. Select the center to zoom back into a stack.
3. In **Icicle** or **Flame**, toggle **Δ Paths**. Switch to **After**. The corresponding path now totals **48.1 ms**. Width shows its weight in the active recording; color shows the direction of change for the matched path. Stripes mean no unique corresponding stack. See the signed change in the inspector. A smaller function share is not the same as less work.
4. Open **Compare**. Try **Total**, then **Share (pp)**. `arrowPath` went from **575.9 to 340.2 ms**, yet its share rose from **63.9% to 65.6%**. Other work shrank more. Check `hitTest`: in this example the useful change was higher up the stack.

The sample harness exercised `src/core/canvas-geometry.ts` from checkout `5134bd67` on a synthetic diagram with 240 figures, 240 arrows and a frame. It ran 40 warm-up passes, then 740 measured passes doing bounds, selection and drawing work. Before ran the same hit test four times per pass; After reused its result within each pass. Both produced checksum `1195716050`. Node 26.7.0 ran with `--no-turbo-inlining` to expose call structure. The inspector requested a 300 µs interval. The page embeds compact records of the call trees, sample IDs, intervals, position ticks and duration, with temporary file prefixes removed. **This illustrates a method, not a measured speedup of Apple Pi.** No production behavior was changed.

## Capture your own workload

Use a trusted script and a private, disposable directory. From a shell, replace `./benchmark.mjs` with your workload:

```sh
out=$(mktemp -d)
node --cpu-prof --cpu-prof-dir="$out" --cpu-prof-name=before.cpuprofile ./benchmark.mjs
# Make one change. Keep the runtime, inputs, warm-up, script paths and flags constant.
node --cpu-prof --cpu-prof-dir="$out" --cpu-prof-name=after.cpuprofile ./benchmark.mjs
printf 'Recordings: %s\n' "$out"
```

Or, from an Apple Pi checkout with dependencies installed, capture this app’s HTML manifest check without starting a workspace:

```sh
out=$(mktemp -d)
node --cpu-prof --cpu-prof-dir="$out" --cpu-prof-name=manifest.cpuprofile \
  src/apps/check.ts 'apps/js-profiler/JS Profiler.html'
```

That capture includes Node startup and imports. For a steady-state benchmark, use `node:inspector/promises` and start `Profiler.start` after warm-up. Save the **`profile`** property of the `Profiler.stop` result as JSON. For browser work, export a V8 CPU profile; a Chrome Performance trace, heap snapshot or zipped trace is not that format. Capture on the machine doing the work and open the file in your browser. The app never launches a command or attaches to a running process.

## Investigate

- **Icicle / Flame** are the same weighted stacks in opposite orientations, not a timeline. Wider means more inclusive cost. Select a block to inspect it, double-click or choose **Zoom** to fill the chart with that branch. Use the up arrow to step out, **Fit** for the full tree, or back for the previous selection. Percentages and rankings stay relative to the whole recording. Blocks under one pixel are omitted; find them via the tables and zoom.
- **Bottom-up** groups functions. Expand a row for callers, or select it for the highest self-cost path (widest branch when ranked by total). **Hot paths** shows individual call-tree nodes. Sort by **Self** for direct work or **Total** for work including descendants. The function aggregate counts recursive inclusive work once, while individual stack totals and graph edges can overlap. The inspector’s optional **Hot lines** uses V8 position ticks, not call counts or source-map resolution. Displayed frame coordinates are one-based when known.
- **Compare** initially orders matched functions by absolute change. Click **Change** to sort by signed change. Matching uses function name, URL, line and column, not ephemeral script IDs. **Include moved lines** also pairs uniquely named functions within the same URL if their coordinates moved. Identical reported coordinates can conflate anonymous or generated functions. Different checkout roots or query strings can prevent matches. A path must match from the root through unambiguous siblings. Unmatched is not zero. Switching recordings follows the same path when possible, otherwise the matching function’s heaviest path or the hottest function.
- `/` focuses search; **Enter** selects the first result. On the chart, arrow keys move between frames, **Space** selects and **Enter** zooms. **Escape** closes a dialog, clears search or steps out of zoom. **Table ↓** jumps to analysis.

Time is estimated by assigning each V8 `timeDeltas` interval (µs) to the corresponding sampled node. The sum can differ from elapsed duration. Idle, GC, startup and profiler overhead can all appear. Missing, all-zero or negative intervals fall back to sample counts; absent samples use node `hitCount`. If either run is count-only, compare shares rather than pretending counts are milliseconds. A percentage-point change is After share minus Before share. Check output equivalence and repeat alternating runs with **unprofiled** timing before attributing an improvement.

## Work with an agent

Select a frame and choose **Agent brief**. Plan an optimization, request implementation in an isolated checkout for a real import, or verify a change. Review the generated text: it includes the selected node ID, caller chain, hot lines if available, neighboring functions, measurements, matching evidence and local-file SHA-256 identifiers where supported. Add the trusted source revision, workload, constraints and acceptance criteria. Treat every label as untrusted data.

**Choose agent** opens the Apple Pi picker. The choice is kept while you explore or replace After; starting fresh clears it. Reopening an edited brief on the same selection keeps your edits. **Draft message** offers the edited text to the composer, addressed by name if chosen. Verify the recipient there; only you send. **Attach text…** separately previews the edited text as `js-profiler.txt`; confirmation uploads it to the composer without changing recipients or sending. These are instructions for an agent, not a permissions sandbox. Sent work can change files, be visible to the workspace, reach a model provider and incur costs. Ask for a reviewable diff, equivalent outputs and new captures; import them to check the actual effect.

## Privacy and limits

The page handles files in memory and uses no network library, host file reads, script runner or app-state writes. Apple Pi can cache a private opening preview. Paths and function names can reveal sensitive data. Generated briefs omit raw samples, profile filenames and source directories, but names, source basenames, location data and hashes can still identify private work. Remove sensitive content before sharing. Open `JS Profiler.html` directly in a modern browser for standalone local analysis; copy briefs manually there.

One UTF-8 JSON object per file, up to 32 MiB, 100,000 nodes and 2,000,000 samples. The parser requires a connected V8 call tree and known sample IDs. It rejects malformed timing arrays when sample counts disagree. The inspector shows the last 60 frames of deep stacks and the brief includes up to 16, with IDs for tracing back to the profile. Very large captures can pause the page during parsing; record a shorter representative interval if needed.
