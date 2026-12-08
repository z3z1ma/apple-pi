import type { Host } from "../host.ts";

// A positional parameter: a string as it is, null or nothing as empty, a number or a boolean as written, anything else as JSON.
export const argument = (value: unknown) =>
  typeof value === "string"
    ? value
    : value == null
      ? ""
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);

// A source with each {"$state": pointer} in it replaced by that pointer's value, or null.
export function bind(value: unknown, state: (pointer: string) => unknown): unknown {
  if (Array.isArray(value)) return value.map((v) => bind(v, state));
  if (!value || typeof value !== "object") return value;
  if ("$state" in value) return state(String(value.$state)) ?? null;
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, bind(v, state)]));
}

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

// A value as a table: an array a row per item, anything else one row; an object item a column per key (the union of
// all items' keys), any other item the one column value.
function table(value: unknown) {
  const records = (Array.isArray(value) ? value : [value]).map(
    (item) =>
      (item && typeof item === "object" && !Array.isArray(item) ? item : { value: item }) as Record<string, unknown>,
  );
  const columns = [...new Set(records.flatMap(Object.keys))];
  if (!columns.length) columns.push("value");
  return { columns, rows: JSON.stringify(records.map((record) => columns.map((column) => record[column] ?? null))) };
}

// Rows of a introspect query that also reads each of tables as a table of its name, ahead of the workspace's own: each
// a common table expression over the value as one JSON parameter, nested values as JSON text.
export async function query(
  host: Host,
  sql: string,
  params: unknown[],
  tables: Record<string, unknown>,
  signal?: AbortSignal,
) {
  const shaped = Object.entries(tables).map(([name, value]) => ({ name, ...table(value) }));
  const named = shaped
    .map(
      (t) =>
        `${quote(t.name)}(${t.columns.map(quote).join(", ")}) AS (SELECT ${t.columns.map((_, i) => `value->>${i}`).join(", ")} FROM json_each(?))`,
    )
    .join(", ");
  const opening = /^\s*WITH(\s+RECURSIVE)?\s/i.exec(sql)?.[0];
  const text = !shaped.length
    ? sql
    : opening
      ? `${opening}${named}, ${sql.slice(opening.length)}`
      : `WITH ${named} ${sql}`;
  const result = await host.call(
    null,
    "introspect",
    { query: text, params: [...shaped.map((t) => t.rows), ...params.map((value) => value ?? null)] },
    signal,
  );
  const { columns, rows } = JSON.parse(result.text) as { columns: string[]; rows: unknown[][] };
  return rows.map((row) => Object.fromEntries(columns.map((column, i) => [column, row[i]])));
}
