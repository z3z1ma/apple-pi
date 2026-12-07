import { createHash } from "node:crypto";
import { readdirSync, readFileSync, watch, type FSWatcher } from "node:fs";
import { glob, readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, extname, join, sep } from "node:path";
import type { Host } from "../host.ts";
import type { Task, Trajectory } from "../store.ts";
import { getByPath, resolvePropValue } from "@json-render/core";
import { z } from "zod";
import { formatOf, formats, globBase, parse, type Format } from "./parse.ts";
import { runView } from "./run.ts";
import { validateInstrument, type Option, type View } from "./validate.ts";

const revisionOf = (bytes: Buffer) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

const imageTypes: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml" };

// The task a view belongs to: the one named, if the file is in its instruments/ folder; otherwise the open task with
// the longest directory that holds the file, the newest of tasks that share that directory.
async function viewOwner(host: Host, path: string, taskId?: number) {
  const real = await realpath(path);
  const candidates = taskId === undefined ? host.store.tasks().filter((task) => task.status !== "closed") : [host.store.task(taskId)];
  const dirs = await Promise.all(candidates.map(async (task) => ({ task, dir: await realpath(task.dir).catch(() => "") })));
  const owner = dirs.filter(({ dir }) => dir && real.startsWith(dir + sep)).sort((a, b) => b.dir.length - a.dir.length || b.task.id - a.task.id)[0];
  if (!owner || dirname(real) !== join(owner.dir, "instruments")) throw new Error(`${path} is not a view of ${taskId === undefined ? "an open task" : `task ${taskId}`}.`);
  return { ...owner, real };
}

// Where a view lives: the own directory of the agent whose instruments/ folder holds it, or else its task.
async function viewHome(host: Host, path: string, taskId?: number) {
  const real = await realpath(path);
  const dir = dirname(dirname(real));
  const agent = basename(dirname(real)) === "instruments" && dirname(dir) === (await realpath(host.agentsRoot)) ? host.store.trajectories().find((t) => t.id === basename(dir)) : undefined;
  if (agent) return { task: null, agent, dir, real };
  const owner = await viewOwner(host, path, taskId);
  return { task: owner.task, agent: null, dir: owner.task.dir, real };
}

// The views in agents' own directories (<root>/<trajectory id>/instruments/), read once at start and then kept by one
// recursive watch of the root, so a change costs the same however many agents there are.
export function agentViews(root: string, changed: () => void) {
  const views = new Map<string, { trajectory: string; path: string; revision: string }>();
  const read = (trajectory: string, name: string) => {
    const path = join(root, trajectory, "instruments", name);
    try {
      views.set(path, { trajectory, path, revision: revisionOf(readFileSync(path)) });
    } catch {
      views.delete(path);
    }
  };
  const scan = (trajectory: string) => {
    for (const view of views.values()) if (view.trajectory === trajectory) views.delete(view.path);
    let names: string[] = [];
    try {
      names = readdirSync(join(root, trajectory, "instruments"));
    } catch {
      // No folder.
    }
    for (const name of names) if (/\.(json|html)$/.test(name)) read(trajectory, name);
  };
  readdirSync(root).forEach(scan);
  const watcher = watch(root, { recursive: true }, (_, file) => {
    const [trajectory, folder, name, ...deeper] = (file ?? "").split(sep);
    if (!trajectory || (folder !== undefined && folder !== "instruments")) return;
    if (name === undefined) scan(trajectory);
    else if (!deeper.length && /\.(json|html)$/.test(name)) read(trajectory, name);
    changed();
  }).on("error", () => {});
  return { list: () => [...views.values()].sort((a, b) => a.path.localeCompare(b.path)), close: () => watcher.close() };
}

// The real path of a file or directory in the working directory, a task directory or an agent's own directory; anything
// else is refused.
const rootsOf = (host: Host) => Promise.all([host.cwd, host.agentsRoot, ...host.store.tasks().map((task) => task.dir)].map((dir) => realpath(dir).catch(() => null)));
export async function served(host: Host, path: string, roots?: (string | null)[]) {
  const real = await realpath(path);
  roots ??= await rootsOf(host);
  if (!roots.some((root) => root && (real === root || real.startsWith(root + sep)))) throw new Error(`${path} is in no task directory, no agent's directory and not in the working directory.`);
  return real;
}

export async function readTaskFile(host: Host, path: string) {
  const real = await served(host, path);
  const bytes = await readFile(real);
  return { bytes, revision: revisionOf(bytes), type: imageTypes[extname(real).toLowerCase()] ?? "text/plain; charset=utf-8" };
}

// What is at a path in a task directory or the working directory: a directory's entries, or a file's revision.
export async function pathFacts(host: Host, path: string) {
  const real = await served(host, path);
  if (!(await stat(real)).isDirectory()) return { revision: revisionOf(await readFile(real)) };
  const entries = await readdir(real, { withFileTypes: true });
  return { entries: entries.map((entry) => ({ name: entry.name, dir: entry.isDirectory() })).sort((a, b) => a.name.localeCompare(b.name)) };
}

export async function listInstruments(host: Host, taskId: number) {
  const dir = join(host.store.task(taskId).dir, "instruments");
  const names = (await readdir(dir).catch(() => [])).filter((name) => /\.(json|html)$/.test(name)).sort();
  return Promise.all(names.map(async (name) => ({ name, path: join(dir, name), revision: revisionOf(await readFile(join(dir, name))) })));
}

// The task's latest status change and how many files its directory holds.
export async function taskSummary(host: Host, taskId: number) {
  const entries = await readdir(host.store.task(taskId).dir, { recursive: true, withFileTypes: true }).catch(() => []);
  return { status: host.store.latestStatus(taskId), files: entries.filter((entry) => entry.isFile()).length };
}

// A choice's record names the option and, in a queue, the item by its id, in the reference's fragment.
const fragment = (option: string, item?: string) =>
  `option=${option}${item === undefined ? "" : `&item=${encodeURIComponent(item).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`}`;
const picked = (fragment: string | null) => {
  const found = new URLSearchParams(fragment ?? "");
  return { option: found.get("option"), item: found.get("item") ?? undefined };
};

// A source with its values bound, as the view states it now.
type Bound = { sql: string; params?: unknown[] } | { file: unknown; as?: Format } | { files: unknown; as?: Format } | { run: unknown; args?: unknown[]; as?: Format };

const pathIn = (dir: string, path: unknown) => {
  if (typeof path !== "string" || !path) throw new Error(`its path is ${JSON.stringify(path ?? null)}, not a path`);
  return path.startsWith("/") ? path : join(dir, path);
};

const parsed = (path: string, bytes: Buffer, as: Format) => {
  try {
    return parse(bytes.toString("utf8"), as);
  } catch (error) {
    throw new Error(`${path}: ${(error as Error).message}`);
  }
};

// The nearest directory at or above a path that exists.
async function nearest(path: string): Promise<string> {
  return stat(path).then(
    () => path,
    () => (dirname(path) === path ? path : nearest(dirname(path))),
  );
}

// Every file a glob matches, in path order, as a row: its path, name, revision, modified time and reference, then its
// parsed value: a Markdown file's meta, body and sections, any other format's at value. The glob's directory obeys the
// path rule; a directory it names that does not exist yet matches nothing.
async function readFiles(host: Host, pattern: string, as?: Format) {
  const roots = await rootsOf(host);
  await served(host, await nearest(globBase(pattern).base), roots);
  const paths: string[] = [];
  for await (const path of glob(pattern)) paths.push(path);
  const rows = [];
  for (const path of paths.sort((a, b) => a.localeCompare(b))) {
    const info = await stat(path);
    if (!info.isFile()) continue;
    const bytes = await readFile(await served(host, path, roots));
    const revision = revisionOf(bytes);
    const format = formatOf(path, as);
    const value = parsed(path, bytes, format);
    rows.push({ path, name: basename(path, extname(path)), revision, modified: info.mtime.toISOString(), ref: `file:${path}@${revision}`, ...(format === "markdown" ? (value as object) : { value }) });
  }
  return rows;
}

// Watches each directory, deep ones with everything under it, and calls changed with the path as asked. A directory
// that does not exist yet is watched from its nearest existing parent, with everything under that.
export async function watchPaths(host: Host, paths: { path: string; deep: boolean }[], changed: (path: string) => void) {
  const roots = await rootsOf(host);
  const watchers: FSWatcher[] = [];
  const close = () => watchers.forEach((watcher) => watcher.close());
  try {
    for (const { path, deep } of paths) {
      const at = await nearest(path);
      watchers.push(watch(await served(host, at, roots), { recursive: deep || at !== path }, () => changed(path)).on("error", () => {}));
    }
  } catch (error) {
    close();
    throw error;
  }
  return close;
}

// A positional parameter: a string as it is, null or nothing as empty, a number or a boolean as written, anything else as JSON.
const argument = (value: unknown) => (typeof value === "string" ? value : value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value));

// A source read once with its values bound: rows of workspace_sql, a file or the files a glob matches parsed as the
// author says, or a command's output. Only a page that shows the view reads a run.
async function readBound(host: Host, home: { task: Task | null; agent: Trajectory | null; dir: string }, bound: Bound, run?: { key: string; signal: AbortSignal }) {
  if ("as" in bound && bound.as !== undefined && !formats.includes(bound.as)) throw new Error(`as is ${JSON.stringify(bound.as)}; it is one of ${formats.join(", ")}`);
  if ("sql" in bound) {
    const { text } = await host.call(null, "workspace_sql", { query: bound.sql, params: (bound.params ?? []).map((value) => value ?? null) });
    const { columns, rows } = JSON.parse(text) as { columns: string[]; rows: unknown[][] };
    return rows.map((row) => Object.fromEntries(columns.map((column, i) => [column, row[i]])));
  }
  if ("file" in bound) {
    const path = pathIn(home.dir, bound.file);
    const file = await readTaskFile(host, path).catch((error: Error) => {
      throw new Error(`cannot load ${path}: ${error.message}`);
    });
    return parsed(path, file.bytes, formatOf(path, bound.as));
  }
  if ("files" in bound) return readFiles(host, pathIn(home.dir, bound.files), bound.as);
  if (typeof bound.run !== "string" || !bound.run) throw new Error(`run is ${JSON.stringify(bound.run ?? null)}, not a command`);
  if (!run) throw new Error("a run source is read only for a page that shows the view");
  const outcome = await runView(host, { home, key: run.key, command: bound.run, args: (bound.args ?? []).map(argument), as: bound.as }, run.signal);
  if ("error" in outcome) throw new Error(outcome.error);
  return outcome.value;
}

// One data source of a view as the human's page binds it now; a run source is the one the page names, or for an HTML
// page its command. The value, or the error that the view prints.
export async function readViewSource(host: Host, { path, task, name, source }: { path: string; task?: number; name?: string; source: Bound }, signal: AbortSignal) {
  const home = await viewHome(host, path, task);
  try {
    return { value: await readBound(host, home, source, { key: `view:${path}#${name ?? String((source as { run?: unknown }).run)}`, signal }) };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

const itemList = z.array(z.object({ id: z.string().min(1), label: z.string() }));

// The items a Choice asks about, as the host reads them when the view starts; null for a choice of one answer.
async function itemsOf(host: Host, spec: View, choice: Record<string, unknown>, dir: string) {
  if (choice.items === undefined) return null;
  const at = (choice.items as { $state?: unknown }).$state;
  if (typeof at !== "string") return itemList.parse(choice.items);
  const [, , name, ...rest] = at.split("/");
  const value = await readBound(host, { task: null, agent: null, dir }, resolvePropValue(spec.data![name], { stateModel: spec.state ?? {} }) as Bound);
  return itemList.parse(rest.length ? getByPath(value, `/${rest.join("/")}`) : value);
}

const choicesOf = (spec: View) => Object.values(spec.elements).filter((el) => el.type === "Choice") as unknown as { props: { question: string; options: Option[]; items?: unknown } }[];

// Records the human's choice as a link from human, relation chose, to the option's reference, with the note; then tells
// of it in a task message broadcast quietly to the task's participants, on the task the page showed
// the view for or, when the page does not say, on the view's owner; for an agent's own view, as a quiet message to that
// agent. The revision is the one the host reads now; a choice
// made on a view of an earlier revision is refused rather than moved to the changed content. In a queue the item must be
// one the view offers now.
export async function choose(host: Host, { path, revision, option, item, note, task: taskId }: { path: string; revision: string; option: string; item?: string; note?: string; task?: number }) {
  const { task, agent, dir, real } = await viewHome(host, path, taskId);
  const bytes = await readFile(real);
  const current = revisionOf(bytes);
  if (current !== revision) throw new Error(`The instrument changed since it was loaded (now ${current}); nothing was recorded.`);
  const result = validateInstrument(bytes.toString("utf8"));
  if (!result.ok) throw new Error("The instrument is not valid; nothing was recorded.");
  const choice = choicesOf(result.spec).find((el) => el.props.options.some((o) => o.id === option));
  if (!choice) throw new Error(`The instrument has no option ${option}; nothing was recorded.`);
  const chosen = choice.props.options.find((o) => o.id === option)!;
  const items = await itemsOf(host, result.spec, choice.props, dir);
  const asked = items?.find((i) => i.id === item);
  if (items && !asked) throw new Error(item === undefined ? "The choice is made per item and names none; nothing was recorded." : `The view offers no item ${item} now; nothing was recorded.`);
  if (!items && item !== undefined) throw new Error(`The choice of option ${option} is not made per item; nothing was recorded.`);
  const what = asked ? `Chose ${chosen.label} for ${asked.label} (option ${chosen.id}, item ${asked.id})` : `Chose ${chosen.label} (option ${chosen.id})`;
  const selection = fragment(chosen.id, asked?.id);
  const words = note?.trim() || undefined;
  const latest = host.store.choices(path).findLast((c) => c.revision === current && picked(c.fragment).item === asked?.id);
  if (latest?.fragment === selection && (latest.note ?? undefined) === words) return { text: `This choice is already recorded as link:${latest.id}; nothing new was recorded.` };
  const ref = `file:${path}@${current}#${selection}`;
  await host.call(null, "link", { from: "human", relation: "chose", to: ref, note: words });
  const body = `${what}: ${ref}${words ? `\n\n${words}` : ""}`;
  return host.call(null, "send", task ? { task: task.id, message: body, broadcast: true, quiet: true } : { to: [agent.name], message: body, quiet: true });
}

// A view's failure on the human's page, recorded once per revision and error as a host fact to each participant of its
// task, or to the agent whose own view it is, which wakes them: the author cannot see the page. A report about a revision the file no longer has is dropped.
export async function reportViewError(host: Host, { path, revision, message, task: taskId }: { path: string; revision: string; message: string; task?: number }) {
  const { task, agent, real } = await viewHome(host, path, taskId);
  if (revisionOf(await readFile(real)) !== revision) return { text: `${path} is no longer at ${revision}; nothing was recorded.` };
  const body = `The view ${path} at revision ${revision} failed on the human's page: ${message}`;
  // A data source's failure is reported once per revision, however its error text changes from read to read.
  const source = /^data source [\w-]+: /.exec(message)?.[0];
  const known = source ? body.slice(0, body.length - message.length) + source : body;
  if (host.store.mentions(known).messages.some((m) => m.kind === "note" && (source ? m.body.startsWith(known) : m.body === body))) return { text: "This failure is already recorded; nothing new was recorded." };
  const recipients = task ? host.store.participants(task.id) : [agent];
  for (const p of recipients) host.store.addFact(p.id, body, { wake: true });
  await Promise.all(recipients.map((p) => host.deliver(host.store.requireTrajectory(p.name))));
  return { text: recipients.length ? `Recorded for ${recipients.map((p) => p.name).join(", ")}.` : `Task ${task!.id} has no participants; nothing was recorded.` };
}

// Each view file with a choice control the human has not answered, once: an agent's own view under that agent, a task's
// under the task a choice on it records on without a named task, while that task is open. A control, or an item of a
// queue, is answered by the human's choice, on any revision of the file, of an option id it still offers, so a rewrite
// asks again only when it changes the options; a queue is listed with how many of its items are still open.
export async function openChoices(host: Host) {
  const listed = host.views().map((view) => ({ ...view, name: basename(view.path) }));
  for (const listing of host.store.tasks()) listed.push(...(await listInstruments(host, listing.id)).map((view) => ({ ...view, trajectory: "" })));
  const seen = new Set<string>();
  const found = [];
  for (const { name, path, revision } of listed) {
    if (!name.endsWith(".json") || seen.has(path)) continue;
    seen.add(path);
    const home = await viewHome(host, path).catch(() => null);
    if (!home) continue;
    const { task, agent, dir } = home;
    const result = validateInstrument(await readFile(path, "utf8"));
    if (!result.ok) continue;
    const chosen = host.store.choices(path).map((c) => picked(c.fragment));
    const answered = (options: Option[], item?: string) => options.some((o) => chosen.some((c) => c.option === o.id && c.item === item));
    const questions = [];
    for (const { props } of choicesOf(result.spec)) {
      const items = await itemsOf(host, result.spec, props, dir).catch(() => null);
      if (props.items === undefined && !answered(props.options)) questions.push(props.question);
      const open = items?.filter((i) => !answered(props.options, i.id)).length;
      if (items && open) questions.push(`${props.question} (${open} of ${items.length} open)`);
    }
    if (questions.length) found.push({ task: task?.id ?? null, trajectory: agent?.id ?? null, agent: agent?.name ?? null, goal: task?.goal ?? null, name, path, revision, questions, created_at: (await stat(path)).mtime.toISOString() });
  }
  return found;
}
