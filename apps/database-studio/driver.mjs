#!/usr/bin/env node
// One JSON request on stdin; one JSON response on stdout. Called on explicit user actions only.
// {action: list|verify|install|remove, id?, confirm?} or
// {action: schema|query|plan, engine, target?, sql?, params?: scalar[], limit?: 50|250|1000}.
// SQLite uses the built-in module; optional JDBC queries run in a disposable JVM.
import { spawnSync } from "node:child_process";
import { closeSync, openSync, readFileSync, readSync, statSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { catalog, manage, classpath } from "./drivers.mjs";
import { isAbsolute, delimiter, join } from "node:path";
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

// ---------------------------------------------------------------- JDBC
// Never accept a JDBC URL, options, driver class, command or credentials from a page or saved profile.
const servers = {
  postgres: {
    port: 5432,
    local: true,
    url: (addr, db, local) =>
      `jdbc:postgresql://${addr}/${db}?sslmode=${local ? "disable" : "verify-full&sslfactory=org.postgresql.ssl.DefaultJavaSSLFactory"}&readOnlyMode=always&connectTimeout=8`,
  },
  mysql: {
    port: 3306,
    local: true,
    url: (addr, db, local) =>
      `jdbc:mysql://${addr}/${db}?sslMode=${local ? "DISABLED" : "VERIFY_IDENTITY"}&allowLoadLocalInfile=false&connectTimeout=8000`,
  },
  mariadb: {
    port: 3306,
    local: true,
    url: (addr, db, local) =>
      `jdbc:mariadb://${addr}/${db}?sslMode=${local ? "disable" : "verify-full"}&allowLocalInfile=false&connectTimeout=8000`,
  },
  sqlserver: {
    port: 1433,
    url: (addr, db) =>
      `jdbc:sqlserver://${addr};databaseName=${db};encrypt=true;trustServerCertificate=false;loginTimeout=8`,
  },
  oracle: { port: 2484, url: (addr, db) => `jdbc:oracle:thin:@tcps://${addr}/${db}?ssl_server_dn_match=true` },
  clickhouse: { port: 8443, url: (addr, db) => `jdbc:clickhouse:https://${addr}/${db}?ssl=true&sslmode=strict` },
  trino: { port: 443, url: (addr, db) => `jdbc:trino://${addr}/${db}?SSL=true&SSLVerification=FULL` },
  redshift: { port: 5439, url: (addr, db) => `jdbc:redshift://${addr}/${db}?ssl=true&sslmode=verify-full` },
};
const trials = new Set(["h2", "hsqldb", "duckdb", "derby"]);
const profileChecks = [
  [
    (p) => p && typeof p === "object" && Object.keys(p).sort().join() === "db,host,local,name,port",
    "Use only the displayed profile fields.",
  ],
  [
    (p) => typeof p.name === "string" && /^[A-Z][A-Z0-9_]{0,39}$/.test(p.name),
    "Use an uppercase profile name starting with a letter.",
  ],
  [
    (p) =>
      typeof p.host === "string" &&
      p.host.length <= 253 &&
      p.host.split(".").every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)),
    "Use a lowercase DNS name or IPv4 address, not a URL.",
  ],
  [(p) => Number.isInteger(p.port) && p.port >= 1 && p.port <= 65535, "Invalid port."],
  [
    (p) => typeof p.db === "string" && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$/.test(p.db),
    "Use a simple database, service or catalog name.",
  ],
  [
    (p, spec) => p.local === false || (p.local === true && spec.local && p.host === "127.0.0.1"),
    "Plaintext is only available on 127.0.0.1 for supported drivers.",
  ],
];
function connection(engine, profile) {
  if (trials.has(engine)) return {};
  const spec = servers[engine];
  if (!spec) throw new UserError("Unsupported JDBC connection.");
  for (const [check, message] of profileChecks) if (!check(profile, spec)) throw new UserError(message);
  const { name, host, port, db, local } = profile;
  const addr = `${host}:${port}`;
  const prefix = `STUDIO_DB_${name}`;
  // Bind credentials to one operator-approved endpoint and transport, not just an editable profile name.
  const target = `${engine}://${addr}/${db}${local ? "?local" : ""}`;
  if (process.env[`${prefix}_TARGET`] !== target)
    throw new UserError(
      `Host binding missing or different. Set ${prefix}_TARGET to ${target} in the Apple Pi host environment.`,
    );
  const user = process.env[`${prefix}_USER`];
  const password = process.env[`${prefix}_PASSWORD`];
  if (!user || password === undefined)
    throw new UserError(`Set ${prefix}_USER and ${prefix}_PASSWORD on the host. Never enter credentials in the app.`);
  return { url: spec.url(addr, db, local), user, password };
}

function java(args, input) {
  const dir = mkdtempSync(join(tmpdir(), "studio-"));
  try {
    return spawnSync(
      "java",
      [
        "-Xmx384m",
        "-XX:-UsePerfData",
        `-Duser.home=${dir}`,
        `-Djava.io.tmpdir=${dir}`,
        "-Dfile.encoding=UTF-8",
        ...args,
      ],
      {
        cwd: dir,
        env: { HOME: dir, TMPDIR: dir, PATH: process.env.PATH, LANG: "en_US.UTF-8" },
        input,
        encoding: "utf8",
        timeout: 20_000,
        killSignal: "SIGKILL",
        maxBuffer: 4 * MAX_OUTPUT,
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
function jdkVersion() {
  const check = java(["--list-modules"]);
  return Number(/^jdk\.compiler@(\d+)/m.exec(check.stdout)?.[1] ?? 0);
}
function line(key, value) {
  return `${key}\t${Buffer.from(String(value)).toString("base64")}\n`;
}
function param(value) {
  if (value === null) return line("param", "n");
  const prefix = { number: "d", string: "s", boolean: "b" }[typeof value];
  return line("param", prefix + value);
}
async function runJdbc(req, entry) {
  const credentials = connection(entry.id, req.target);
  const paths = await classpath(entry.id);
  if (paths.some((path) => path.includes(delimiter)))
    throw new UserError("Driver cache path contains a classpath separator.");
  const fields = {
    engine: entry.id,
    driverClass: entry.driverClass,
    action: req.action,
    limit: req.limit,
    sql: req.sql ?? "",
    ...credentials,
  };
  const input =
    Object.entries(fields)
      .map(([key, v]) => line(key, v))
      .join("") + req.params.map(param).join("");
  const child = java(
    ["--class-path", paths.join(delimiter), fileURLToPath(new URL("./Studio.java", import.meta.url))],
    input,
  );
  if (child.error?.code === "ETIMEDOUT")
    throw new UserError("JDBC reached the 20s process limit. Check server activity before retrying.");
  // JVM stderr, crash reports and driver diagnostics may contain credentials. Never forward them.
  if (child.status === 0) {
    try {
      return JSON.parse(child.stdout);
    } catch {
      /* controlled error below */
    }
  }
  throw new UserError("JDBC could not run. Check the installed driver, Studio.java and a full JDK 17+ on PATH.");
}
function describe(entry) {
  const { port, local } = servers[entry.id] ?? {};
  return { ...entry, port, local, trial: trials.has(entry.id) };
}
async function manager({ action, id, confirm }) {
  if (action === "list") return { entries: (await manage(action)).map(describe), jdk: jdkVersion() };
  const entry = catalog.find((e) => e.id === id);
  if (!entry) throw new UserError("Unknown driver.");
  if (action !== "verify" && confirm !== entry.artifacts.map((a) => a.sha256).join(","))
    throw new UserError("Driver version changed. Reopen Drivers to review.");
  return { entry: describe(await manage(action, id)) };
}

// ---------------------------------------------------------------- entry point

const isScalar = (p) => p === null || ["boolean", "string"].includes(typeof p) || Number.isFinite(p);
const hasSql = (r) => ["schema", "test"].includes(r.action) || (typeof r.sql === "string" && r.sql.trim() !== "");
const CHECKS = [
  [(r) => r && typeof r === "object" && !Array.isArray(r), "request must be a JSON object"],
  [
    (r) => ["sqlite", "sample"].includes(r.engine) || catalog.some((e) => e.id === r.engine),
    "Unknown database engine.",
  ],
  [
    (r) => ["schema", "query", "plan"].includes(r.action) || (r.action === "test" && Object.hasOwn(servers, r.engine)),
    "action must be schema, query, plan or server test",
  ],
  [(r) => LIMITS.includes(r.limit), `limit must be one of ${LIMITS.join(", ")}`],
  [
    (r) => Array.isArray(r.params) && r.params.length <= MAX_PARAMS && r.params.every(isScalar),
    `params must be an array of at most ${MAX_PARAMS} scalar values`,
  ],
  [hasSql, "sql is required"],
  [(r) => ["schema", "test"].includes(r.action) || r.sql.length <= MAX_SQL, `sql exceeds ${MAX_SQL} characters`],
];

function validate(input) {
  const req = input && typeof input === "object" ? { limit: 250, params: [], ...input } : input;
  for (const [check, message] of CHECKS) if (!check(req)) throw new UserError(message);
  return req;
}

async function handle(input, isChild) {
  try {
    const payload = JSON.parse(input || "null");
    if (["list", "install", "remove", "verify"].includes(payload?.action)) return await manager(payload);
    const req = validate(payload);
    const entry = catalog.find((e) => e.id === req.engine);
    if (entry) return await runJdbc(req, entry);
    return isChild ? await runSqlite(req) : runSqliteIsolated(input);
  } catch (error) {
    if (error instanceof SyntaxError) return { error: "invalid JSON request" };
    return { error: error instanceof UserError ? error.message : `${error.code ?? error.name}: ${error.message}` };
  }
}

const output = await handle(readFileSync(0, "utf8"), process.argv[2] === "--child");
process.stdout.write(`${JSON.stringify(output)}\n`);
