// Keep the child import graph independent of store initialization, migrations and the host SDK.
import { createHash } from "node:crypto";
import { constants as sqlite, DatabaseSync, type SQLInputValue, type SQLOutputValue } from "node:sqlite";
import type { ReferenceRules } from "./browser-contract.ts";
import { workObject } from "./core/work-object.ts";
import { referenceRuleReader } from "./reference-rule-store.ts";
import { registerRegex } from "./sql-regex.ts";

export function registerReadFunctions(db: DatabaseSync) {
  registerRegex(db);
  db.function("sha256", { deterministic: true, directOnly: true, useBigIntArguments: true }, (text) =>
    typeof text === "string" ? createHash("sha256").update(text).digest("hex") : null,
  );
  // Standalone readers can open historical databases with no configuration.
  // Read on first use within the running statement's snapshot, never per row.
  const read = db.prepare("SELECT 1 FROM sqlite_schema WHERE name='reference_rules'").get()
    ? referenceRuleReader(db)
    : undefined;
  let current: ReferenceRules | undefined;
  db.function("work_object", { deterministic: true, directOnly: true, useBigIntArguments: true }, (ref) =>
    typeof ref === "string" ? (workObject(ref, (current ??= read?.())?.rules)?.id ?? null) : null,
  );
  return () => {
    current = undefined;
  };
}

const reads = new Set([sqlite.SQLITE_SELECT, sqlite.SQLITE_READ, sqlite.SQLITE_FUNCTION, sqlite.SQLITE_RECURSIVE]);
export function authorizeRead(action: number) {
  return reads.has(action) ? sqlite.SQLITE_OK : sqlite.SQLITE_DENY;
}

// A write to the database file is let through to SQLite, which refuses it as a write to a read-only database.
const writes = new Set([sqlite.SQLITE_INSERT, sqlite.SQLITE_UPDATE, sqlite.SQLITE_DELETE]);
// The pragmas that read the schema of a named table or index; any other pragma is allowed only without a value.
const schemaPragmas = new Set([
  "table_info",
  "table_xinfo",
  "index_list",
  "index_info",
  "index_xinfo",
  "foreign_key_list",
]);

// A read-only connection whose queries only read: it refuses ATTACH (so VACUUM INTO too), transactions, temporary
// objects and setting a pragma, so a query can write no file and leaves nothing behind for the next query on it.
export function openReader(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  const beginQuery = registerReadFunctions(db);
  db.setAuthorizer((action, name, value, database) =>
    (writes.has(action) && database === "main") ||
    (action === sqlite.SQLITE_PRAGMA && (value === null || schemaPragmas.has(String(name).toLowerCase())))
      ? sqlite.SQLITE_OK
      : authorizeRead(action),
  );
  function query(query: string, params: SQLInputValue[] = []) {
    try {
      beginQuery();
      const statement = db.prepare(query);
      statement.setReturnArrays(true);
      statement.setReadBigInts(true);
      const rows = statement.all(...params);
      return {
        columns: statement.columns().map((column) => column.name),
        rows: rows.map(jsonRow),
      };
    } catch (error) {
      const message = (error as Error).message;
      if (!/^no such (table|column)/.test(message)) throw error;
      // Names the columns of the tables and views the query mentions, or of all of them if it mentions none.
      const names = db
        .prepare("SELECT name FROM sqlite_schema WHERE type IN ('table', 'view') ORDER BY name")
        .all()
        .map((row) => row.name as string);
      const mentioned = names.filter((name) => new RegExp(`\\b${name}\\b`, "i").test(query));
      const columns = (name: string) =>
        db
          .prepare(`PRAGMA table_info(${name})`)
          .all()
          .map((column) => column.name)
          .join(", ");
      throw new Error(
        `${message}. Columns: ${(mentioned.length ? mentioned : names).map((name) => `${name}(${columns(name)})`).join("; ")}.`,
      );
    }
  }
  return { query, close: () => db.close() };
}

/** @public Re-exported by store.ts for standalone readers. */
export function queryReadOnly(path: string, query: string, params: SQLInputValue[] = []) {
  const reader = openReader(path);
  try {
    return reader.query(query, params);
  } finally {
    reader.close();
  }
}

// Tagged cells preserve large integers, blobs and infinities without colliding with SQLite scalar text.
export function jsonRow(row: Record<string, SQLOutputValue>) {
  return (row as unknown as SQLOutputValue[]).map((value) => {
    if (typeof value === "bigint")
      return Number.isSafeInteger(Number(value)) ? Number(value) : { integer: value.toString() };
    if (value instanceof Uint8Array) return { blob: Buffer.from(value).toString("base64") };
    if (typeof value === "number" && !Number.isFinite(value)) return { real: String(value) };
    return value;
  });
}
