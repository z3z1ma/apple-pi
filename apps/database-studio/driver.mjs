#!/usr/bin/env node
// Database Studio driver: bounded, read-only access to SQLite (node:sqlite) or PostgreSQL (pg).
//
// Run `node driver.mjs` with one JSON request on stdin; it prints one JSON object and exits 0.
// Request: {engine: "sqlite"|"postgres"|"sample", target?, action: "schema"|"query"|"plan",
//           sql?, params?: [scalar], limit?: 50|250|1000}
//   sqlite   target = absolute path of an existing SQLite file, opened read-only.
//   postgres target = profile name; the host environment must define STUDIO_PG_<NAME>=postgresql://…
//   sample   no target; in-memory database filled by populate(db) from ./sample.mjs.
// Placeholders: SQLite ? / ?NNN; PostgreSQL $1, $2, …
// Responses: {error} | {tables: [{name, schema, kind, columns: [{name, type, pk, nullable}],
//   indexes, foreignKeys}], truncated} | {columns, rows, truncated, ms, note?}
//
// SQLite safety: readOnly open, defensive mode, extensions off, query_only, an authorizer that
// permits only reads and introspection pragmas, one statement only, and a child process that is
// killed after TIMEOUT_MS. PostgreSQL: one statement over the extended protocol inside a READ ONLY
// transaction that is always rolled back, with statement/lock timeouts. Read-only transactions do
// not prevent every side effect (volatile functions, nextval, dblink): use trusted profiles and a
// least-privilege role.
import { spawnSync } from "node:child_process";
import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { isAbsolute } from "node:path";
import { constants as C, DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const LIMITS = [50, 250, 1000];
const TIMEOUT_MS = 10_000;
const MAX_SQL = 100_000;
const MAX_PARAMS = 100;
const MAX_TEXT = 10_000;
const MAX_OUTPUT = 8_000_000;
const MAX_TABLES = 2000;
const KEYWORDS = new Set(["select", "with", "values"]);
const READ_ACTIONS = new Set([C.SQLITE_SELECT, C.SQLITE_READ, C.SQLITE_RECURSIVE]);
const SAFE_PRAGMAS = new Set([
  "table_info",
  "table_xinfo",
  "table_list",
  "index_list",
  "index_info",
  "index_xinfo",
  "foreign_key_list",
  "collation_list",
  "function_list",
  "module_list",
  "pragma_list",
]);
const DENIED_FUNCTIONS = new Set(["load_extension", "readfile", "writefile", "edit", "fts3_tokenizer"]);

class UserError extends Error {}

// ---------------------------------------------------------------- shared helpers

// Consume trivia once, without backtracking through a closed comment to hide a second statement.
function skipTrivia(sql, semicolons = false) {
  const token = /\s+|--[^\n]*|\/\*(?:[^*]|\*(?!\/))*\*\//y;
  let i = 0;
  while (i < sql.length) {
    token.lastIndex = i;
    if (token.test(sql)) i = token.lastIndex;
    else if (semicolons && sql[i] === ";") i++;
    else break;
  }
  return sql.slice(i);
}
const firstWord = (sql) => (/^[A-Za-z]+/.exec(skipTrivia(sql))?.[0] ?? "").toLowerCase();

// Node silently binds missing named parameters to NULL. Accept positional parameters only.
function checkPlaceholders(sql) {
  const quoted = /--[^\n]*|\/\*(?:[^*]|\*(?!\/))*\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]/g;
  const text = sql.replace(quoted, " ");
  if (/(?:[:@]|(?<![\w\u0080-\uffff])\$)[\w\u0080-\uffff]/.test(text))
    throw new UserError("SQLite parameters must use ? or ?NNN, not named placeholders");
}

function checkKeyword(sql) {
  if (!KEYWORDS.has(firstWord(sql))) throw new UserError("only a single SELECT, WITH or VALUES statement is allowed");
}

class Cells {
  counts = { blobs: 0, clipped: 0, bigints: 0 };
  size = 0;

  text(s) {
    const clipped = s.length > MAX_TEXT;
    if (clipped) this.counts.clipped++;
    this.size += Math.min(s.length, MAX_TEXT);
    return clipped ? `${s.slice(0, MAX_TEXT)}…` : s;
  }

  convert(v) {
    if (v === null || v === undefined || typeof v === "boolean") return v ?? null;
    const convert = this[typeof v];
    return convert ? convert.call(this, v) : this.text(String(v));
  }

  string(v) {
    return this.text(v);
  }

  number(v) {
    return Number.isFinite(v) ? v : String(v);
  }

  object(v) {
    if (v instanceof Uint8Array) {
      this.counts.blobs++;
      return `<blob ${v.byteLength} bytes>`;
    }
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? String(v) : v.toISOString();
    return this.text(JSON.stringify(v));
  }

  bigint(v) {
    if (v <= Number.MAX_SAFE_INTEGER && v >= Number.MIN_SAFE_INTEGER) return Number(v);
    this.counts.bigints++;
    return v.toString();
  }

  note(extra) {
    const { blobs, clipped, bigints } = this.counts;
    return [
      ...extra,
      blobs && `${blobs} binary value(s) omitted, shown as <blob N bytes>`,
      clipped && `${clipped} text value(s) clipped to ${MAX_TEXT} characters`,
      bigints && `${bigints} integer(s) beyond ±2^53 returned as text`,
    ]
      .filter(Boolean)
      .join("; ");
  }
}

// rows: an iterable of arrays, possibly one longer than limit.
function collect(columns, rows, limit, started) {
  const cells = new Cells();
  const out = [];
  const notes = [];
  for (const raw of rows) {
    if (out.length >= limit) {
      notes.push(`showing the first ${limit} rows`);
      break;
    }
    out.push(raw.map((v) => cells.convert(v)));
    if (cells.size > MAX_OUTPUT) {
      notes.push(`stopped after ${out.length} rows: response size cap reached`);
      break;
    }
  }
  const result = {
    columns,
    rows: out,
    truncated: notes.length > 0,
    ms: Math.round((performance.now() - started) * 10) / 10,
  };
  const note = cells.note(notes);
  return note ? { ...result, note } : result;
}

// ---------------------------------------------------------------- SQLite

async function openSqlite(engine, target) {
  if (engine === "sample") {
    const { populate } = await import("./sample.mjs");
    const db = new DatabaseSync(":memory:", { returnArrays: true, readBigInts: true });
    populate(db);
    return db;
  }
  if (typeof target !== "string" || !isAbsolute(target)) {
    throw new UserError("target must be an absolute path to a SQLite database file");
  }
  if (!statSync(target, { throwIfNoEntry: false })?.isFile()) throw new UserError(`not a file: ${target}`);
  const header = Buffer.alloc(16);
  const fd = openSync(target, "r");
  const length = readSync(fd, header, 0, 16, 0);
  closeSync(fd);
  if (length && header.toString("latin1") !== "SQLite format 3\0")
    throw new UserError(`not a SQLite database: ${target}`);
  return new DatabaseSync(target, { readOnly: true, returnArrays: true, readBigInts: true, timeout: 2000 });
}

function lockDown(db) {
  db.enableDefensive(true);
  db.limits.variableNumber = MAX_PARAMS;
  db.limits.length = 16 * 1024 * 1024;
  db.exec("PRAGMA hard_heap_limit = 134217728; PRAGMA query_only = ON; PRAGMA trusted_schema = OFF");
  db.setAuthorizer((action, arg1, arg2) => {
    if (READ_ACTIONS.has(action)) return C.SQLITE_OK;
    if (action === C.SQLITE_PRAGMA && SAFE_PRAGMAS.has(String(arg1).toLowerCase())) return C.SQLITE_OK;
    const allowedFunction = action === C.SQLITE_FUNCTION && !DENIED_FUNCTIONS.has(String(arg2).toLowerCase());
    return allowedFunction ? C.SQLITE_OK : C.SQLITE_DENY;
  });
}

function sqliteTable(db, [name, kind]) {
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  let cols = [];
  try {
    cols = all('SELECT name, type, "notnull", pk FROM pragma_table_xinfo(?) WHERE hidden IN (0, 2, 3)', name);
  } catch {
    // A view over a missing table has no resolvable columns.
  }
  const columns = cols.map(([col, type, notnull, pk]) => ({
    name: col,
    type: type ?? "",
    pk: pk > 0,
    nullable: !notnull && !(pk > 0 && /^integer$/i.test(type)),
  }));
  const indexes = all('SELECT name, "unique", origin FROM pragma_index_list(?)', name).map(
    ([index, unique, origin]) => {
      const cols = all("SELECT name FROM pragma_index_info(?) ORDER BY seqno", index).map(([c]) => c ?? "<expr>");
      const label = origin === "pk" ? "PRIMARY KEY" : `${unique ? "UNIQUE " : ""}${index}`;
      return `${label} (${cols.join(", ")})`;
    },
  );
  const keys = new Map();
  for (const [id, , ref, from, to] of all("SELECT * FROM pragma_foreign_key_list(?)", name)) {
    const key = keys.get(id) ?? { ref, from: [], to: [] };
    key.from.push(from);
    key.to.push(to ?? "?");
    keys.set(id, key);
  }
  const foreignKeys = [...keys.values()].map((k) => `(${k.from.join(", ")}) → ${k.ref}(${k.to.join(", ")})`);
  return { name, schema: "main", kind, columns, indexes, foreignKeys };
}

function sqliteSchema(db) {
  const objects = db
    .prepare(
      "SELECT name, type FROM sqlite_schema WHERE type IN ('table', 'view') " +
        "AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type, name",
    )
    .all();
  return {
    tables: objects.slice(0, MAX_TABLES).map((o) => sqliteTable(db, o)),
    truncated: objects.length > MAX_TABLES,
  };
}

function sqliteQuery(db, req) {
  checkKeyword(req.sql);
  const sql = req.action === "plan" ? `EXPLAIN QUERY PLAN ${req.sql}` : req.sql;
  const params = req.params.map((p) => (typeof p === "boolean" ? Number(p) : p));
  const statement = db.prepare(sql);
  // prepare() compiles only the first statement; sourceSQL is its exact text.
  const tail = sql.startsWith(statement.sourceSQL) ? sql.slice(statement.sourceSQL.length) : sql;
  if (skipTrivia(tail, true)) throw new UserError("only one statement is allowed");
  checkPlaceholders(statement.sourceSQL);
  if (bindsExtra(statement, [...params, null])) {
    throw new UserError(`the query has more placeholders than the ${params.length} parameter(s) given`);
  }
  const started = performance.now();
  return collect(
    statement.columns().map((c) => c.name),
    statement.iterate(...params),
    req.limit,
    started,
  );
}

// Binding is eager: iterate() throws when given more values than placeholders.
function bindsExtra(statement, params) {
  try {
    statement.iterate(...params);
    return true;
  } catch {
    return false;
  }
}

async function runSqlite(req) {
  const db = await openSqlite(req.engine, req.target);
  try {
    lockDown(db);
    return req.action === "schema" ? sqliteSchema(db) : sqliteQuery(db, req);
  } catch (error) {
    if (error instanceof UserError) throw error;
    if (/column index out of range/.test(error.message)) {
      throw new UserError("more parameters than placeholders (SQLite uses ? or ?NNN)");
    }
    const denied = /not authorized/.test(error.message);
    throw new UserError(
      denied
        ? "not authorized: only reads are allowed (no ATTACH, PRAGMA, writes or unsafe functions)"
        : `SQLite: ${error.message}`,
    );
  } finally {
    db.close();
  }
}

// node:sqlite cannot interrupt a running statement, so SQLite work runs in a child with a hard kill.
function runSqliteIsolated(input) {
  const child = spawnSync(process.execPath, ["--max-old-space-size=1024", fileURLToPath(import.meta.url), "--child"], {
    input,
    timeout: TIMEOUT_MS,
    killSignal: "SIGKILL",
    maxBuffer: 4 * MAX_OUTPUT,
    encoding: "utf8",
  });
  if (child.error?.code === "ETIMEDOUT") return { error: `query exceeded the ${TIMEOUT_MS / 1000}s time limit` };
  if (child.error) return { error: `query process failed: ${child.error.message}` };
  try {
    return JSON.parse(child.stdout);
  } catch {
    return { error: `query process ended unexpectedly (${child.signal ?? `exit ${child.status}`})` };
  }
}

// ---------------------------------------------------------------- PostgreSQL

const PG_SCHEMA = `
SELECT n.nspname, c.relname, c.relkind,
  COALESCE((SELECT json_agg(json_build_array(a.attname, format_type(a.atttypid, a.atttypmod),
      a.attnum = ANY(COALESCE(pk.indkey::int2[], '{}')), NOT a.attnotnull) ORDER BY a.attnum)
    FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped), '[]'),
  COALESCE((SELECT json_agg(pg_get_indexdef(i.indexrelid) ORDER BY i.indexrelid::regclass::text)
    FROM pg_index i WHERE i.indrelid = c.oid), '[]'),
  COALESCE((SELECT json_agg(k.conname || ': ' || pg_get_constraintdef(k.oid) ORDER BY k.conname)
    FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'f'), '[]')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_index pk ON pk.indrelid = c.oid AND pk.indisprimary
WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
  AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_%'
ORDER BY n.nspname, c.relname
LIMIT ${MAX_TABLES + 1}`;

// Dates, times and JSON stay as exact server text; int8 becomes a number only when exact.
const RAW_TEXT_TYPES = new Set([114, 3802, 1082, 1083, 1114, 1184, 1186, 1266]);

function pgTypes(pg) {
  return {
    getTypeParser(oid, format) {
      if (RAW_TEXT_TYPES.has(oid)) return String;
      if (oid === 20) return (s) => (Number.isSafeInteger(Number(s)) ? Number(s) : s);
      return pg.types.getTypeParser(oid, format);
    },
  };
}

function pgProfile(target) {
  if (typeof target !== "string" || !/^[A-Za-z0-9_]{1,40}$/.test(target)) {
    throw new UserError("target must be a profile name (letters, digits, underscore)");
  }
  const url = process.env[`STUDIO_PG_${target.toUpperCase()}`];
  if (!url)
    throw new UserError(
      `no PostgreSQL profile ${target}: set STUDIO_PG_${target.toUpperCase()} in the host environment`,
    );
  return url;
}

function loadPg() {
  try {
    return createRequire(import.meta.url)("pg");
  } catch {
    throw new UserError("PostgreSQL needs the pg package resolvable from apps/database-studio (npm install pg)");
  }
}

function pgStatement(req) {
  checkKeyword(req.sql);
  const sql = req.sql.trimEnd().replace(/;$/, "");
  // EXPLAIN without ANALYZE plans but never executes. Wrapping a query caps rows server-side and
  // rejects data-modifying statements and CTEs, which PostgreSQL allows only at top level.
  if (req.action === "plan") return `EXPLAIN ${sql}`;
  return `SELECT * FROM (\n${sql}\n) AS studio_query LIMIT ${req.limit + 1}`;
}

async function runPg(req) {
  const url = pgProfile(req.target);
  const pg = loadPg();
  const text = req.action === "schema" ? PG_SCHEMA : pgStatement(req);
  let client;
  try {
    client = new pg.Client({
      connectionString: url,
      application_name: "apple-pi-database-studio",
      connectionTimeoutMillis: TIMEOUT_MS,
      statement_timeout: TIMEOUT_MS,
      lock_timeout: TIMEOUT_MS / 2,
      idle_in_transaction_session_timeout: TIMEOUT_MS * 3,
      query_timeout: TIMEOUT_MS + 2000,
      options: "-c default_transaction_read_only=on",
    });
  } catch {
    throw new UserError("invalid PostgreSQL profile; check its URL and TLS settings on the host");
  }
  client.on("error", () => {});
  try {
    try {
      await client.connect();
    } catch {
      throw new UserError("PostgreSQL connection failed; check profile, network, TLS and role on the host");
    }
    await client.query("BEGIN READ ONLY");
    const started = performance.now();
    const values = req.action === "schema" ? [] : req.params;
    // The catalog query relies on pg's JSON parsing; user results keep JSON as exact text.
    const types = req.action === "schema" ? undefined : pgTypes(pg);
    const result = await client.query({
      text,
      values,
      rowMode: "array",
      name: "studio-read",
      queryMode: "extended",
      types,
    });
    if (req.action === "schema") return pgSchema(result.rows);
    return collect(
      result.fields.map((f) => f.name),
      result.rows,
      req.limit,
      started,
    );
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError(scrub(error, url));
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end().catch(() => {});
  }
}

function pgSchema(rows) {
  const tables = rows.slice(0, MAX_TABLES).map(([schema, name, kind, cols, indexes, foreignKeys]) => ({
    name,
    schema,
    kind: kind === "v" || kind === "m" ? "view" : "table",
    columns: cols.map(([col, type, pk, nullable]) => ({ name: col, type, pk, nullable })),
    indexes,
    foreignKeys,
  }));
  return { tables, truncated: rows.length > MAX_TABLES };
}

function scrub(error, url) {
  const message = String(error?.message ?? error).replaceAll(url, "<profile>");
  const password = URL.canParse(url) ? decodeURIComponent(new URL(url).password) : "";
  const clean = password ? message.replaceAll(password, "<redacted>") : message;
  return error?.code === "57014" ? `query exceeded the ${TIMEOUT_MS / 1000}s statement timeout` : clean;
}

// ---------------------------------------------------------------- entry point

const isScalar = (p) => p === null || ["boolean", "string"].includes(typeof p) || Number.isFinite(p);
const hasSql = (r) => r.action === "schema" || (typeof r.sql === "string" && r.sql.trim() !== "");
const CHECKS = [
  [(r) => r && typeof r === "object" && !Array.isArray(r), "request must be a JSON object"],
  [(r) => ["sqlite", "postgres", "sample"].includes(r.engine), "engine must be sqlite, postgres or sample"],
  [(r) => ["schema", "query", "plan"].includes(r.action), "action must be schema, query or plan"],
  [(r) => LIMITS.includes(r.limit), `limit must be one of ${LIMITS.join(", ")}`],
  [
    (r) => Array.isArray(r.params) && r.params.length <= MAX_PARAMS && r.params.every(isScalar),
    `params must be an array of at most ${MAX_PARAMS} scalar values`,
  ],
  [hasSql, "sql is required"],
  [(r) => r.action === "schema" || r.sql.length <= MAX_SQL, `sql exceeds ${MAX_SQL} characters`],
];

function validate(input) {
  const req = input && typeof input === "object" ? { limit: 250, params: [], ...input } : input;
  for (const [check, message] of CHECKS) if (!check(req)) throw new UserError(message);
  return req;
}

async function handle(input, isChild) {
  try {
    const req = validate(JSON.parse(input || "null"));
    if (req.engine === "postgres") return await runPg(req);
    return isChild ? await runSqlite(req) : runSqliteIsolated(input);
  } catch (error) {
    if (error instanceof SyntaxError && !isChild) return { error: "invalid JSON request" };
    return { error: error instanceof UserError ? error.message : `${error.code ?? error.name}: ${error.message}` };
  }
}

const output = await handle(readFileSync(0, "utf8"), process.argv[2] === "--child");
process.stdout.write(`${JSON.stringify(output)}\n`);
