# Database Studio

Open the app to **Ridership**, a synthetic transit report. No command, network connection, model or account is used on open. **Results**, **Chart** and **Plan** work from bundled SQLite snapshots. Try **Late trips → Parameters** and change `[10]` to `[8]`, then **Run**. Execution uses Node.js 26+ on the Apple Pi host, including for the in-memory sample. No SQLite package is needed.

![Northline sample with SQL and results](preview.webp)

## Query and inspect

- Choose a connection at the top. Each connection has its own tabs, bindings and history. The page keeps these in memory only. A fresh database handle is opened per request, not a persistent transaction. Refresh schema explicitly when the database changes. **Forget** removes a connection and its tabs from this page, not the underlying data or host logs.
- Open **Schema** (panel icon in a split) and search tables, views and columns. Expand a table; click a column to insert its quoted name. The table’s **…** shows keys and indexes. **Build…** lets you choose columns, a bound filter and a sort order, then opens the SQL without running it. On the editor toolbar **‹ ›** or **Ctrl Space** offers snippets and identifiers.
- **Run** (Ctrl/⌘ Enter) executes the selection if there is one, otherwise the entire editor. Select just one `SELECT`, `WITH` or `VALUES` statement. **Explain** (add Shift) requests the plan, not `ANALYZE`. Bind up to 100 positional values as a JSON array, not interpolated strings. The tab keeps those values until you clear or replace them. Drag the divider or focus it and use the arrow keys.
- Inspect a row by clicking it or activating its number. Column headings sort the **returned** rows. Filter and chart those rows locally. Select by checkbox; selection survives sorting, filtering and paging. Export as CSV or JSON using the copyable preview. CSV prefixes possible formulas with an apostrophe; import untrusted text as text. JSON preserves duplicate names with column and row arrays.
- The footer shows when your SQL or settings differ from the last result. Click it for the actual statement and bindings. **History** keeps the last 80 requests per connection, including failures. Reopening creates a tab; it doesn't execute anything.
- **Ask agent** prepares a review of the selection or editor, a query from a schema object, a plan explanation, error diagnosis or interpretation of checked rows. Review the exact message, including any checked rows hidden by filters. Bound values and connection details aren't added separately, but the selected material itself can reveal secrets. Draft to a chosen agent or the composer, or confirm an upload as a text attachment. Review recipients before sending. The app never sends, runs paid models or executes a reply automatically.

## Connect deliberately

Install from the App library. For manual installation put `Database Studio.html` in `apps/`, with `driver.mjs` and `sample.mjs` in the sibling `database-studio/` directory. Review the scripts too: trusting the page doesn't pin them. They run as the app owner with host access. Schema, results and errors can remain in command logs visible to the workspace. Use trusted data and SQL only. Don't paste passwords or tokens into the app.

**SQLite:** enter an absolute path to an existing, trusted file on the host. It opens read-only with `query_only`, defensive mode, no extension loading, an authorizer and a ten-second process limit. SQLite readers can create WAL sidecar files. Bind with `?` or `?NNN`.

**PostgreSQL:** optional. The operator must install `pg` 8.x where `driver.mjs` can resolve it and configure a trusted PostgreSQL URL in a host environment variable such as `STUDIO_PG_REPORTS`. In the app enter only `REPORTS`. Host environment variables can be available to other workspace processes. Use TLS and a dedicated role with minimal privileges. Bind with `$1`, `$2`, etc. Review each server execution. A read-only transaction, extended protocol, rollback and statement timeout do not prevent every side effect of server functions or extensions. A row limit doesn't bound server work or cost.

## Limits

Read-only workbench, not a migration or data-editing tool. SQL is limited to 100,000 characters. The driver lists up to 2,000 schema objects. Choose 50, 250 or 1,000 returned rows; paging and exports work within this snapshot. Statements can be expensive even with small outputs. Binary values become size markers; large integers are text, text cells can be clipped at 10,000 characters, and a response budget stops large results. Inspect footer notices before relying on an export. The bundled snapshots come from `sample.mjs` and the three starter queries; query plans can vary by runtime.
