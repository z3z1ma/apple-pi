# Grafana Studio

Find the start of a latency spike, compare it with the preceding window and follow a log line into a trace. Hand an Apple Pi agent the evidence you selected, not access to an entire observability account.

![Grafana Studio with synthetic checkout latency, logs and slow traces](preview.webp)

## Try it without Grafana

Open **Grafana Studio** from the App library. The two sample dashboards, logs, traces and alert snapshots are synthetic and embedded. Opening the page does not run a command, read a workspace record, start an agent or contact Grafana.

1. In **Checkout reliability**, drag on the chart to change the blue selection, or move either edge. **Zoom in** changes the view without fetching data. **Reset zoom** keeps the selection. For the keyboard, focus the plot: left/right move the interval, Shift + left/right changes its end, Enter zooms, Escape selects the visible range. **Edit** accepts exact UTC times.
2. Compare peaks. Toggle series in the legend; **Values** isolates a series or pins an individual sample. The preceding interval has the same length and excludes the shared endpoint. An em dash means no numeric sample, not zero. The comparison shows up to six visible series; hover shows nearest values from up to eight.
3. Filter **Logs** for `deadline`, open a line and choose **Follow trace**. Select a span in the waterfall and pin it. Open **Alerts** and pin a rule if relevant. Alerts are current snapshots, not reconstructed history. **Panels** opens query definitions; choose the request-rate panel to see the same interval from another angle.
4. **Investigate selection** opens a review, not an agent. Inspect and edit the exact brief. Closing it is free. The actions in this review are real even with sample data.

## Connect a Grafana context

- Install Node.js and a current [Grafana `gcx` CLI](https://github.com/grafana/gcx) on the Apple Pi **host** PATH. Use a version with the commands below; check `gcx --version` and `gcx datasources prometheus query --help`. Follow [Grafana's authentication instructions](https://github.com/grafana/gcx/blob/main/docs/sources/authentication.md) in a terminal, e.g. `gcx login`. The host account must be able to use the saved context non-interactively. Never put credentials in this app.
- Grant only the [permissions](https://github.com/grafana/gcx/blob/main/docs/sources/permissions.md) needed: dashboard/folder read access, `datasources:read` and `datasources:query` on the relevant Grafana data sources, and for Grafana-managed alerts `alert.rules:read`, `folders:read` and query permission for the rule's data sources. Server version, plugin, folder and tenant permissions can restrict results. The app does not provision data sources.
- Choose **Connect**. Type a named context or explicitly **List host contexts** (names and server addresses). **Use context** only selects it on this page. It does not change the CLI default or verify access. The first read tests access. The helper requires an explicit context from the normal gcx config; it removes `GRAFANA_*` and `GCX_*` environment overrides before invoking the CLI. Context names must start with an ASCII letter or digit and use letters, digits, `.`, `_` or `-` (64 characters maximum).
- **Dashboards → Search Grafana** lists up to 100 dashboards or searches by title. Choose one or load by UID. **Panels** shows extracted queries, including hidden targets, not a faithful copy of Grafana's panel renderer. Inspect the data source and replace variables and macros manually. Unsupported panel plugins, library panels and transformations may be missing or require adapting the expression. The app does not execute a dashboard on open.
- **New query** accepts a PromQL range, LogQL stream selector/pipeline or TraceQL search. Supply a data source UID or click **List data sources**. Explicit UIDs avoid implicit discovery and saving a default. Review the interval and query, then **Run query**. It replaces only that signal. To bring signals together run each against the same interval. The time button changes the available range (up to 24 hours); changing it clears results. Reuse any of the last 20 successful queries on this page and run it again with the new dates. **Source** shows request details. Fetch spans explicitly from a trace after checking its Tempo UID.
- **Alerts → Load alert rules** reads current rules. Use the state and text filters locally, inspect evaluation metadata and pin relevant rules. A rule expression is not necessarily PromQL; check the editor before running.

## What crosses the boundary

Review both `Grafana Studio.html` and `gcx.mjs`. The library installs the latter in `shared/grafana-studio/` next to the `apps/` directory. The trusted page runs `node grafana-studio/gcx.mjs` as the app owner, passing JSON on stdin. Trusting the page does not pin the helper or CLI. The helper uses fixed read-command templates and argument arrays, not interpolated shell text:

- `gcx config list-contexts`
- `gcx dashboards list`, `search`, `get`
- `gcx datasources list`, `gcx datasources {prometheus,loki,tempo} query`, `gcx datasources tempo get`
- `gcx alert rules list`

The helper requests JSON. There are no Grafana mutations, background polls, automatic retries or Grafana Assistant calls. The CLI may perform normal local operations such as refreshing credentials. Queries can consume metered resources. Closing a dialog ignores late results; it does not cancel an already issued request. The connector has a 45-second CLI timeout and 4 MiB output caps. Narrow the query on timeout or oversize. Results can be incomplete: the backend can sample or limit them; local ceilings include 500 series, 11,000 points per series, 1,000 log lines, 200 trace search hits, 5,000 spans and 500 displayed alert rules. Long text and attributes can be clipped. Counts refer to loaded rows in the selection before the text filter. Trace membership uses start time. Read ranges and selection timestamps in evidence are UTC.

Use a workspace appropriate for the data. CLI arguments can appear in the host process list and queries, results and errors can be visible in host records. Do not rely on error masking to remove secrets. The page does not save telemetry in app state. Changing context, returning to the sample or reloading clears the page's live data, pins and recent queries; it does **not** erase host history.

**Investigate selection** includes source expressions, visible metric summaries and loaded counts, plus up to eight pinned items (possibly from other intervals). Raw logs and spans are included only if pinned. Review queries, labels, attributes and identifiers for private information and remove it before sharing. **Draft message** opens a composer; **Attach snapshot** requests a host preview before upload. **Start one agent** immediately launches an ordinary workspace agent on the default model with the displayed brief. Workspace users and the model provider can see the evidence, and model charges may apply. The request to use only the supplied snapshot is an instruction, **not a sandbox**. The agent has normal workspace capabilities. Closing this page does not stop it. Use Apple Pi's agent controls to stop work. **Investigations** finds up to 60 non-retired top-level agents by brief prefix across the workspace, not just this context; open a record or draft a follow-up. Check there and in Agents before retrying an uncertain launch.
