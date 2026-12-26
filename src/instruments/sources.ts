import { readFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Host } from "../host.ts";
import {
  commandHome,
  pathIn,
  readFiles,
  readFileValue,
  revisionOf,
  viewHome,
  watchPaths,
  type FileRows,
  type Home,
} from "./files.ts";
import { globBase } from "./parse.ts";
import { runView, streamView, type Outcome } from "./run.ts";
import { validateInstrument, type Source, type View } from "./validate.ts";

import { argument, bind, query } from "./source-values.ts";

const failed = (error: unknown): Outcome => ({ error: (error as Error).message });

// A view as a page shows it: its file, home and checked spec, and the values of the view state its sources read.
type Shown = {
  host: Host;
  path: string;
  revision: string;
  task: number | undefined;
  home: Home & { real: string };
  spec: View;
  keys: Map<string, string>;
  state: (pointer: string) => unknown;
};

// One evaluation of a source with its bound values and inputs, shared by every page and source that holds it, and closed
// when the last lets go.
type Node = { outcome?: Outcome; text: string; holders: Set<(outcome: Outcome) => void>; close: () => void };
const graphs = new WeakMap<Host, Map<string, Node>>();

function sourceOf(view: Shown, name: string): Source {
  const source = view.spec.data?.[name];
  if (!source) throw new Error(`no source ${JSON.stringify(name)}`);
  return source;
}

// Fingerprint the bound DAG once per showing. Embedding each input's entire JSON key in
// its parent repeatedly escapes the same quotes (exponential even for a simple chain).
const keyOf = (view: Shown, name: string): string => {
  const cached = view.keys.get(name);
  if (cached) return cached;
  const source = sourceOf(view, name);
  const identity = JSON.stringify([
    view.home.real,
    view.home.task?.id,
    "run" in source ? [view.path, view.task, view.revision] : null,
    name,
    bind(source, view.state),
    ("from" in source ? (source.from ?? []) : []).map((input) => keyOf(view, input)),
  ]);
  const key = revisionOf(Buffer.from(identity));
  view.keys.set(name, key);
  return key;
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
  const { host } = view;
  const source = bind(sourceOf(view, name), view.state) as Source;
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
  const evaluating = (read: () => Promise<Outcome | null>) =>
    serially(controller.signal, () =>
      read().then(
        (outcome) => void (outcome && tell(outcome)),
        (error) => tell(failed(error)),
      ),
    );
  const watching = (at: { path: string; deep: boolean }, evaluate: () => void) =>
    watchPaths(host, [at], evaluate).then(
      (close) => (controller.signal.aborted ? close() : ends.push(close)),
      () => {},
    );

  const context = { view, name, ends, signal: controller.signal, tell, evaluating, watching };
  if ("sql" in source) sqlSource(context, source);
  else if ("file" in source) fileSource(context, source);
  else if ("files" in source) filesSource(context, source);
  else commandSource(context, source);
  return node;
}

type Evaluation = {
  view: Shown;
  name: string;
  ends: (() => void)[];
  signal: AbortSignal;
  tell: (outcome: Outcome) => void;
  evaluating: (read: () => Promise<Outcome | null>) => () => Promise<void>;
  watching: (at: { path: string; deep: boolean }, evaluate: () => void) => Promise<unknown>;
};

function sqlSource({ view, ends, signal, evaluating }: Evaluation, source: Extract<Source, { sql: string }>) {
  const from = source.from ?? [];
  const inputs = new Map<string, Outcome>();
  const evaluate = evaluating(async () => {
    const tables: Record<string, unknown> = Object.create(null);
    for (const input of from) {
      const outcome = inputs.get(input);
      if (!outcome) return null;
      if (!("value" in outcome)) return "error" in outcome ? { error: `${input}: ${outcome.error}` } : outcome;
      tables[input] = outcome.value;
    }
    return { value: await query(view.host, source.sql, source.params ?? [], tables, signal) };
  });
  for (const input of from) ends.push(hold(view, input, (outcome) => (inputs.set(input, outcome), evaluate())));
  ends.push(view.host.onChanges(evaluate));
  if (!from.length) evaluate();
}

function fileSource(
  { view: { host, home }, evaluating, watching }: Evaluation,
  source: Extract<Source, { file: unknown }>,
) {
  const evaluate = evaluating(async () => ({
    value: await readFileValue(host, pathIn(home.dir, source.file), source.as),
  }));
  evaluate();
  if (typeof source.file === "string" && source.file)
    watching({ path: dirname(pathIn(home.dir, source.file)), deep: false }, evaluate);
}

function filesSource(
  { view: { host, home }, evaluating, watching }: Evaluation,
  source: Extract<Source, { files: unknown }>,
) {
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
}

function commandSource(
  { view: { host, path, task, revision }, name, ends, signal, tell, evaluating }: Evaluation,
  source: Extract<Source, { run: string }>,
) {
  const command = {
    home: () => commandHome(host, path, task, revision),
    key: `view:${path}#${name}`,
    command: source.run,
    args: (source.args ?? []).map(argument),
  };
  if (source.stream) {
    streamView(
      host,
      {
        ...command,
        as: source.as === "jsonl" ? "jsonl" : "lines",
        ...(source.last === undefined ? {} : { last: source.last }),
      },
      tell,
      signal,
    );
    return;
  }
  const evaluate = evaluating(() =>
    runView(host, { ...command, ...(source.as === undefined ? {} : { as: source.as }) }, signal),
  );
  evaluate();
  if (source.every) {
    const timer = setInterval(evaluate, source.every * 1000);
    ends.push(() => clearInterval(timer));
  }
}

// The sources of each view a page shows, as {path, task?, revision, state} with state the values of the pointers its
// sources read, held and told as each gives a new value, until the returned close. A view whose file is no longer at
// that revision, or cannot be shown, is told nothing: the page shows it again at its new revision.
export async function showViews(
  host: Host,
  views: string[],
  told: (view: string, name: string, outcome: Outcome) => void,
) {
  const shown: (Shown & { view: string })[] = [];
  for (const view of views) {
    try {
      const { path, task, revision, state } = JSON.parse(view) as {
        path: string;
        task?: number;
        revision: string;
        state: Record<string, unknown>;
      };
      const home = await viewHome(host, path, task);
      const bytes = await readFile(home.real);
      if (revisionOf(bytes) !== revision) continue;
      const result = validateInstrument(bytes.toString("utf8"));
      if (result.ok)
        shown.push({
          view,
          host,
          path,
          task,
          revision,
          home,
          spec: result.spec,
          keys: new Map(),
          state: (pointer) => state[pointer],
        });
    } catch {
      // Not a view the page can show.
    }
  }
  const releases = shown.flatMap((view) =>
    Object.keys(view.spec.data ?? {}).map((name) => hold(view, name, (outcome) => told(view.view, name, outcome))),
  );
  return () => releases.forEach((release) => release());
}
