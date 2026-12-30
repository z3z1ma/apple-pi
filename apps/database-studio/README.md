# Database Studio

**Open database… → choose a project SQLite file.** The Tables tab shows schema without fetching rows. Click **Rows** for up to 50 records, or **…** to count, build a SELECT or bookmark a table. Both Rows and Count open editable SQL. Click the table name for columns, keys and indexes. Use **+** for a blank query.

**Select two tables** with a single declared SQLite foreign key and choose **Open join** to review a left join. It keeps unmatched child records and does not run automatically. For a more complex question, check the tables or views you need, then **Ask about…**. Review the exact schema and question before drafting to an agent. This request uses metadata, not result rows.

![SQLite query, schema and results](preview.webp)

## Your files and work

- **App settings → Preferred SQLite file** saves a shared host path. Choose **Find databases** for project files and saved shortcuts, or enter an absolute path. On a fresh launch, confirm **Read schema** to open it. Changing the preference never switches targets under an existing query. No search, connection or query happens on launch.
- **Open database…** (or the connection menu → **Open SQLite…**) searches via Codebase for up to 100 candidate filenames ending in `.sqlite`, `.sqlite3`, `.db`, `.db3`, `.s3db` or `.gpkg`. For Git-ignored files, other extensions or unavailable project search, use **Browse folders…** or enter a host path directly.
- **Save file shortcut…** in the connection menu or **Save rows shortcut…** in a table’s menu records the host path and optional object name in shared workspace state, not SQL, parameters or rows. **Show rows** runs a query when clicked. Check the full path: it refers to whatever file is there now. **Remove…** removes a shortcut for everyone, not the database or earlier revisions.
- **Return in the same Apple Pi window** to resume tabs, edits, bindings, result sets, selections and history from memory. The app does not reconnect or replay SQL. An interrupted request may still be running on the server. Large sessions can omit results or history. Reloading the window, eviction, changing app code or a settings revision mismatch can discard the session. Copy important SQL before leaving. Never enter credentials.

## Query and inspect

- Choose a connection at the top. Each connection has its own tabs, bindings and history. The page keeps these in memory only. A fresh database handle is opened per request, not a persistent transaction. Refresh schema explicitly when the database changes. **Forget** removes a connection and its tabs from this session, not the underlying data or host logs.
- Open **Schema** (panel icon in a split) and search tables, views and columns. Expand a table; click a column to insert its quoted name. The table’s **…** shows keys and indexes. **Build…** lets you choose columns, a bound filter and a sort order, then **Open SQL** for review or **Run SELECT** directly on SQLite. On the editor toolbar **‹ ›** or **Ctrl Space** offers snippets and identifiers.
- **Run** (Ctrl/⌘ Enter) executes the selection if there is one, otherwise the entire editor. Select just one `SELECT`, `WITH` or `VALUES` statement. **Explain** (add Shift) requests the plan, not `ANALYZE`. Use `?` placeholders. Set up to 100 values in order in **Parameters**. Choose Text, Number, True, False or NULL. **Apply** changes bindings without running; **Apply & run** (Ctrl/⌘ Enter) runs with the new values. The tab keeps those values until you clear or replace them. Drag the divider or focus it and use the arrow keys.
- Inspect a row by clicking it or activating its number. Column headings sort the **returned** rows. Filter and chart those rows locally. Select by checkbox; selection survives sorting, filtering and paging. Export as CSV or JSON using the copyable preview. CSV prefixes possible formulas with an apostrophe; import untrusted text as text. JSON preserves duplicate names with column and row arrays.
- The footer shows when your SQL or settings differ from the last result. Click it for the actual statement and bindings. **History** keeps the last 80 requests per connection, including failures. **Reopen** creates an unexecuted tab. On SQLite, **Run again** or **Explain again** opens a new tab and repeats the request with its original bindings and cap.
- **Ask agent** prepares a review of the selection or editor, a query from a schema object, a plan explanation, error diagnosis or interpretation of checked rows. The request defaults to diagnosis after a failure, explanation while viewing a plan, or interpretation when rows are selected. A custom question is optional. Review the exact message, including any checked rows hidden by filters. Bound values and connection details aren't added separately, but the selected material itself can reveal secrets. Draft to a chosen agent or the composer, or confirm an upload as a text attachment. Review recipients before sending. The app never sends, runs paid models or executes a reply automatically.

## Connect deliberately

Install from the App library. For a manual install, put `Database Studio.html` in `apps/` and `driver.mjs`, `drivers.mjs` and `Studio.java` in `database-studio/` **beside** `apps/`. Review all three helpers too: trusting the page doesn't pin them. The helpers and installed drivers run as the app owner with host access, not in a sandbox. Schema, results and errors can remain in command logs visible to the workspace. Only use trusted data, servers and SQL. Don't paste credentials into the app, even in SQL or parameters.

**SQLite:** choose an existing file on the host. It opens read-only with `query_only`, defensive mode, extension loading off, an authorizer and a ten-second process limit. SQLite readers can create WAL sidecar files. `?NNN` placeholders also work here.

### Install a driver and try a second engine

1. Optional JDBC drivers require a full JDK 17+ (`java` on the host PATH) and a private cache on macOS or Linux. No JDBC driver is bundled. **Open database… → Drivers…** checks the JDK and local files. In the workbench use the connection menu → **Manage drivers…**.
2. Choose **H2**, review the license, file size, Maven Central URL and pinned SHA-256, then **Install**. Installation downloads only the listed files over HTTPS. **Verify** checks the files; the helper checks them again before use. A matching hash identifies the reviewed pin, not publisher trust. Check the distribution terms for your use. DuckDB includes native code.
3. **Open scratch** opens an empty SQL editor for H2, HSQLDB, DuckDB or Apache Derby. Each request uses a fresh, empty in-memory database. Use a read-only expression or a statement with inline values supported by the selected dialect. Review **Run → Run statement** before execution. These engines do not open user database files or servers.
4. **Drivers → name → Remove…** deletes only that pin set. This can interrupt another page. Drivers under `~/.cache/apple-pi/database-studio/` are shared by that OS account, not tied to a workspace. They **survive app removal**. Remove them before uninstalling or upgrading if unwanted. Remove partial or damaged sets before reinstalling. Old versions, interrupted staging directories or unexpected files require operator review. No background update or cleanup runs.

### Server profiles

Choose a server in **Drivers**. Install it, then choose **New profile…**. Enter an alias (for example `REPORTS`), DNS name or IPv4 address, port and database. The app shows the exact required host binding. No user-supplied JDBC URLs or driver options. For PostgreSQL at `db.example.org` the operator would set these variables in the Apple Pi host's launch environment:

```text
STUDIO_DB_REPORTS_TARGET=postgres://db.example.org:5432/analytics
STUDIO_DB_REPORTS_USER=<dedicated read-only role>
STUDIO_DB_REPORTS_PASSWORD=<provided by the host operator>
```

Never use real credentials in workspace messages, files or shared shell commands. Only configure this on a trusted host: **other workspace processes can access its environment**. Restart the host if needed. The helper requires an exact match of engine, host, port, database and transport before passing credentials to Java over stdin. It requests TLS with server verification by default. PostgreSQL, MySQL and MariaDB also offer explicit plaintext for `127.0.0.1` only, with `?local` appended to the binding. Use this only on a trusted loopback instance. No SSH tunnels, custom trust stores, SSO or cloud credential discovery are configured by the app.

- **Save…** is optional. Alias and endpoint become shared workspace app state. Reopen through **Server profiles…** to review, replace or delete. Deleting doesn't erase prior revisions or close existing tabs. No SQL or credentials are stored in a profile.
- **Test & read schema** authenticates and reads metadata. **Test without schema** avoids a large catalog and lets you refresh later. For ClickHouse and Trino this test runs `SELECT 1` because login can be deferred. Choose **Open workbench** after success. Opening an already open target keeps its tabs.
- Require a dedicated, least-privileged, server-enforced read-only role. **Review each execution**: `SELECT` can invoke functions with side effects. Driver read-only settings can be hints, and a client timeout or closing the page doesn't guarantee server cancellation. Even metadata, plans and limited results may incur charges.

| Driver | Connection and plan details |
| --- | --- |
| PostgreSQL | Read-only transaction; 10s statement and 5s lock timeouts. JDBC `?`, not `$1`. |
| MySQL, MariaDB | Read-only transaction; backtick identifiers. |
| SQL Server | TLS and database name; read-only is a hint. No read-only plan in this app. |
| Oracle | TCPS and service name; current schema only. No plan here. |
| Amazon Redshift | Database user and password, not an IAM profile. Enforce permissions on the server. |
| ClickHouse | HTTPS and database name. No transaction; require a server `readonly` policy. |
| Trino | HTTPS and catalog name. Transaction support depends on the connector. |
| Scratch databases | Derby has no plan here. HSQLDB explains typed placeholders without their bound values. Scratch SQL supports a restricted set of functions. |

Check compatibility with your server and authentication policy before relying on the driver.

## Limits

This is a query workbench, not an editor for database records or migrations. SQL is limited to 100,000 characters. JDBC removes comments and rejects some dialect-specific constructs, such as backslash escapes, dollar quoting and administrative keywords. Prefer ordinary quotes and bound values. Errors use sanitized SQLState hints rather than raw JDBC messages. Each JDBC request starts a fresh JVM with a 20s process limit. Schema discovery lists up to 2,000 objects; JDBC may return partial metadata after eight seconds or omit keys and indexes the driver doesn't report.

Choose 50, 250 or 1,000 returned rows. Paging, charts and exports work within this snapshot. Select at most 512 JDBC columns. Binary values become size markers, large integers and some decimals are text, text cells can be clipped at 10,000 characters, and a response budget stops large results. Inspect footer notices before relying on an export.
