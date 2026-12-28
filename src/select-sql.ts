import { constants as sqlite, DatabaseSync } from "node:sqlite";
import { authorizeRead, jsonRow, registerReadFunctions } from "./sql-reader.ts";

export type Predicate = { sql: string; params?: (string | number | null)[] };

// The authorizer is the security boundary, not this lexical check. SQLite would silently
// bind omitted parameters as NULL, and prepare() stops after the first statement.
function bindings({ sql, params = [] }: Predicate) {
  const code = sql.replace(
    /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]/g,
    " ",
  );
  if (!/^\s*(?:select|with|values)\b/i.test(code) || sql.includes("\0"))
    throw new Error("Expected a single SELECT query.");
  if (/[:@$]|\?\d/.test(code) || (code.match(/\?/g)?.length ?? 0) !== params.length)
    throw new Error("Use one positional ? per query parameter.");
  return params;
}

// Scalar functions must advertise SQLITE_DETERMINISTIC. SQLite labels even date('now') as
// deterministic at prepare time. Aggregates/window functions don't need the flag.
function functions(db: DatabaseSync) {
  const names = db
    .prepare(`SELECT name FROM pragma_function_list WHERE (flags & 2048 OR type IN ('a','w'))
     AND name NOT IN ('date','time','datetime','julianday','strftime','unixepoch','timediff')`)
    .all();
  return new Set(names.map(({ name }) => String(name)));
}

const jsonTables = new Set(["json_each", "json_tree", "jsonb_each", "jsonb_tree"]);
function permissions(db: DatabaseSync) {
  const allowed = functions(db);
  const tables = new Map(
    db
      .prepare(`SELECT name,type FROM pragma_table_list WHERE schema='main' AND name NOT GLOB 'sqlite_*'
    AND name!='select_clocks' AND type IN ('table','view')`)
      .all()
      .map(({ name, type }) => [String(name), type]),
  );
  return (reads: Set<string>) => {
    let denied: string | undefined;
    db.setAuthorizer((action, name, value) => {
      if (action === sqlite.SQLITE_READ && name) {
        if (tables.get(name) === "table") reads.add(name);
        else if (!tables.has(name) && !jsonTables.has(name)) denied = `Unsupported query source: ${name}.`;
      }
      if (action === sqlite.SQLITE_FUNCTION) {
        const fn = String(value).toLowerCase();
        // Subscribe to this implicit read before deciding whether to run the statement.
        if (fn === "work_object") reads.add("reference_rules");
        if (!allowed.has(fn))
          denied = `Unsupported query function: ${value}. Use deterministic SQL; wait for time with timeout_ms.`;
      }
      return denied ? sqlite.SQLITE_DENY : authorizeRead(action);
    });
    return () => denied;
  };
}

function evidence(statement: ReturnType<DatabaseSync["prepare"]>, params: ReturnType<typeof bindings>) {
  statement.setReturnArrays(true);
  statement.setReadBigInts(true);
  const row = statement.get(...params);
  if (!row) return;
  if (Object.values(row).some((v) => (typeof v === "string" || v instanceof Uint8Array) && v.length > 4096))
    throw new Error("Query row exceeds 4096 bytes. Project less.");
  const answer = { columns: statement.columns().map((c) => c.name), row: jsonRow(row) };
  if (Buffer.byteLength(JSON.stringify(answer)) > 4096) throw new Error("Query row exceeds 4096 bytes. Project less.");
  return answer;
}

// Dedicated child only. Read the clocks and the witness in *one* WAL snapshot. If a
// table isn't tracked yet, return its name and never use evidence from this snapshot.
export function openPredicateReader(path: string) {
  // Bound individual SQLite values before JS materializes a witness. The
  // native runtime can ignore hard_heap_limit when MEMSTATUS is disabled.
  const db = new DatabaseSync(path, { readOnly: true, limits: { length: 16 * 1024 * 1024 } });
  // Additional SQLite heap guard where supported (ineffective with MEMSTATUS=0).
  // Independent of the parent's wall-time, process count, queue and IPC bounds.
  db.exec("PRAGMA hard_heap_limit=67108864; PRAGMA temp_store=MEMORY; PRAGMA query_only=ON");
  const beginQuery = registerReadFunctions(db);
  const restrict = permissions(db);
  const clocks = db.prepare("SELECT name,tick FROM select_clocks");
  return (query: Predicate) => {
    beginQuery();
    const params = bindings(query);
    const reads = new Set<string>();
    db.exec("BEGIN");
    try {
      const snapshot = new Map(clocks.all().map((r) => [String(r.name), Number(r.tick)]));
      const denied = restrict(reads);
      try {
        const statement = db.prepare(query.sql);
        if (statement.sourceSQL.trim() !== query.sql.trim()) throw new Error("Expected one query only.");
        // SQLite reports base table reads at prepare time. Don't run an expensive
        // statement just to discard the answer while installing its clocks.
        const match = [...reads].every((name) => snapshot.has(name)) ? evidence(statement, params) : undefined;
        const versions = [...reads].map((name) => ({ name, tick: snapshot.get(name) }));
        return { versions, match };
      } catch (error) {
        if (denied()) throw new Error(denied());
        throw error;
      }
    } finally {
      db.setAuthorizer(null);
      db.exec("ROLLBACK");
    }
  };
}
