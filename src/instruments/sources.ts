import { readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { getByPath } from "@json-render/core";
import type { Host } from "../host.ts";
import { pathIn, readFiles, readFileValue, revisionOf, viewHome, watchPaths, type FileRows, type Home } from "./files.ts";
import { globBase } from "./parse.ts";
import { runView, streamView, type Outcome } from "./run.ts";
import { validateInstrument, type Source, type View } from "./validate.ts";

// A positional parameter: a string as it is, null or nothing as empty, a number or a boolean as written, anything else as JSON.
export const argument = (value: unknown) => (typeof value === "string" ? value : value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value));

// A source with each {"$state": pointer} in it replaced by that pointer's value, or null.
function bind(value: unknown, state: (pointer: string) => unknown): unknown {
  if (Array.isArray(value)) return value.map((v) => bind(v, state));
  if (!value || typeof value !== "object") return value;
  if ("$state" in value) return state(String(value.$state)) ?? null;
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, bind(v, state)]));
}

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

// A value as a table: an array a row per item, anything else one row; an object item a column per key (the union of
// all items' keys), any other item the one column value.
function table(value: unknown) {
  const records = (Array.isArray(value) ? value : [value]).map((item) => (item && typeof item === "object" && !Array.isArray(item) ? item : { value: item }) as Record<string, unknown>);
  const columns = [...new Set(records.flatMap(Object.keys))];
  if (!columns.length) columns.push("value");
  return { columns, rows: JSON.stringify(records.map((record) => columns.map((column) => record[column] ?? null))) };
}

// Rows of a workspace_sql query that also reads each of tables as a table of its name, ahead of the workspace's own: each
// a common table expression over the value as one JSON parameter, nested values as JSON text.
async function query(host: Host, sql: string, params: unknown[], tables: Record<string, unknown>, signal?: AbortSignal) {
  const shaped = Object.entries(tables).map(([name, value]) => ({ name, ...table(value) }));
  const named = shaped.map((t) => `${quote(t.name)}(${t.columns.map(quote).join(", ")}) AS (SELECT ${t.columns.map((_, i) => `value->>${i}`).join(", ")} FROM json_each(?))`).join(", ");
  const opening = /^\s*WITH(\s+RECURSIVE)?\s/i.exec(sql)?.[0];
  const text = !shaped.length ? sql : opening ? `${opening}${named}, ${sql.slice(opening.length)}` : `WITH ${named} ${sql}`;
  const result = await host.call(null, "workspace_sql", { query: text, params: [...shaped.map((t) => t.rows), ...params.map((value) => value ?? null)] }, signal);
  const { columns, rows } = JSON.parse(result.text) as { columns: string[]; rows: unknown[][] };
  return rows.map((row) => Object.fromEntries(columns.map((column, i) => [column, row[i]])));
}

const failed = (error: unknown): Outcome => ({ error: (error as Error).message });

// A source of a view read once, the sources it reads first, with the view's initial state: how the host reads a Choice's
// items. A run is read only for a page that shows the view.
export async function readOnce(host: Host, home: Home, spec: View, name: string): Promise<unknown> {
  const source = bind(spec.data![name], (pointer) => getByPath(spec.state ?? {}, pointer)) as Source;
  if ("sql" in source) {
    const inputs = await Promise.all((source.from ?? []).map(async (input) => [input, await readOnce(host, home, spec, input)]));
    return query(host, source.sql, source.params ?? [], Object.fromEntries(inputs));
  }
  if ("file" in source) return readFileValue(host, pathIn(home.dir, source.file), source.as);
  if ("files" in source) return [...(await readFiles(host, pathIn(home.dir, source.files), source.as)).values()].map((file) => file.row);
  throw new Error("a run source is read only for a page that shows the view");
}

// A view as a page shows it: its file, home and checked spec, and the values of the view state its sources read.
type Shown = { host: Host; path: string; home: Home & { real: string }; spec: View; state: (pointer: string) => unknown };

// One evaluation of a source with its bound values and inputs, shared by every page and source that holds it, and closed
// when the last lets go.
type Node = { outcome?: Outcome; text: string; holders: Set<(outcome: Outcome) => void>; close: () => void };
const graphs = new WeakMap<Host, Map<string, Node>>();

const keyOf = (view: Shown, name: string): string => {
  const source = view.spec.data![name];
  return JSON.stringify([view.home.real, view.home.task?.id, name, bind(source, view.state), ("from" in source ? (source.from ?? []) : []).map((input) => keyOf(view, input))]);
};

function hold(view: Shown, name: string, told: (outcome: Outcome) => void) {
  if (!graphs.has(view.host)) graphs.set(view.host, new Map());
  const graph = graphs.get(view.host)!;
  const key = keyOf(view, name);
  let node = graph.get(key);
  if (!node) graph.set(key, (node = evaluated(view, name)));
  const held = node;
  held.holders.add(told);
  if (held.outcome) told(held.outcome);
  return () => {
    held.holders.delete(told);
    if (held.holders.size) return;
    graph.delete(key);
    held.close();
  };
}

// Calls work one at a time: a call while it runs makes exactly one more run after it.
function serially(signal: AbortSignal, work: () => Promise<void>) {
  let running = false;
  let again = false;
  return async () => {
    if (running) return void (again = true);
    running = true;
    do {
      again = false;
      await work();
    } while (again && !signal.aborted);
    running = false;
  };
}

// A source evaluated on its own trigger, telling its holders each new value: a sql source at each burst of host changes
// and when a source it reads from gives a new value; a file or files source when a file changes in its folder or under
// its glob's; a run when it starts and every `every` seconds; a streamed run as each line arrives.
function evaluated(view: Shown, name: string): Node {
  const { host, home } = view;
  const source = bind(view.spec.data![name], view.state) as Source;
  const controller = new AbortController();
  const ends: (() => void)[] = [];
  const node: Node = {
    text: "",
    holders: new Set(),
    close: () => (controller.abort("because no page shows the view"), ends.forEach((end) => end())),
  };
  const tell = (outcome: Outcome) => {
    const text = JSON.stringify(outcome);
    if (text === node.text) return;
    node.text = text;
    node.outcome = outcome;
    node.holders.forEach((told) => told(outcome));
  };
  const evaluating = (read: () => Promise<Outcome | null>) => serially(controller.signal, () => read().then((outcome) => void (outcome && tell(outcome)), (error) => tell(failed(error))));
  const watching = (at: { path: string; deep: boolean }, evaluate: () => void) =>
    watchPaths(host, [at], evaluate).then((close) => (controller.signal.aborted ? close() : ends.push(close)), () => {});

  if ("sql" in source) {
    const from = source.from ?? [];
    const inputs: Record<string, Outcome> = {};
    const evaluate = evaluating(async () => {
      for (const input of from) {
        const outcome = inputs[input];
        if (!outcome) return null;
        if (!("value" in outcome)) return "error" in outcome ? { error: `${input}: ${outcome.error}` } : outcome;
      }
      const tables = Object.fromEntries(from.map((input) => [input, (inputs[input] as { value: unknown }).value]));
      return { value: await query(host, source.sql, source.params ?? [], tables, controller.signal) };
    });
    for (const input of from) ends.push(hold(view, input, (outcome) => ((inputs[input] = outcome), evaluate())));
    ends.push(host.onChanges(evaluate));
    if (!from.length) evaluate();
  } else if ("file" in source) {
    const evaluate = evaluating(async () => ({ value: await readFileValue(host, pathIn(home.dir, source.file), source.as) }));
    evaluate();
    if (typeof source.file === "string" && source.file) watching({ path: dirname(pathIn(home.dir, source.file)), deep: false }, evaluate);
  } else if ("files" in source) {
    let known: FileRows = new Map();
    const evaluate = evaluating(async () => {
      known = await readFiles(host, pathIn(home.dir, source.files), source.as, known);
      return { value: [...known.values()].map((file) => file.row) };
    });
    evaluate();
    if (typeof source.files === "string" && source.files) {
      const { base, deep } = globBase(pathIn(home.dir, source.files));
      watching({ path: base, deep }, evaluate);
    }
  } else {
    const command = { home, key: `view:${view.path}#${name}`, command: source.run, args: (source.args ?? []).map(argument) };
    if (source.stream) streamView(host, { ...command, as: source.as === "jsonl" ? "jsonl" : "lines", last: source.last }, tell, controller.signal);
    else {
      const evaluate = evaluating(() => runView(host, { ...command, as: source.as }, controller.signal));
      evaluate();
      if (source.every) {
        const timer = setInterval(evaluate, source.every * 1000);
        ends.push(() => clearInterval(timer));
      }
    }
  }
  return node;
}

// The sources of each view a page shows, as {path, task?, revision, state} with state the values of the pointers its
// sources read, held and told as each gives a new value, until the returned close. A view whose file is no longer at
// that revision, or cannot be shown, is told nothing: the page shows it again at its new revision.
export async function showViews(host: Host, views: string[], told: (view: string, name: string, outcome: Outcome) => void) {
  const shown: (Shown & { view: string })[] = [];
  for (const view of views) {
    try {
      const { path, task, revision, state } = JSON.parse(view) as { path: string; task?: number; revision: string; state: Record<string, unknown> };
      const home = await viewHome(host, path, task);
      const bytes = await readFile(home.real);
      const result = validateInstrument(bytes.toString("utf8"));
      if (revisionOf(bytes) === revision && result.ok) shown.push({ view, host, path, home, spec: result.spec, state: (pointer) => state[pointer] });
    } catch {
      // Not a view the page can show.
    }
  }
  const releases = shown.flatMap((view) => Object.keys(view.spec.data ?? {}).map((name) => hold(view, name, (outcome) => told(view.view, name, outcome))));
  return () => releases.forEach((release) => release());
}
