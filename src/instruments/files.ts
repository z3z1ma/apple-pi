import { createHash } from "node:crypto";
import { readdirSync, readFileSync, watch } from "node:fs";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, extname, join, sep } from "node:path";
import type { Host } from "../host.ts";
import { getByPath, resolvePropValue } from "@json-render/core";
import { z } from "zod";
import { validateInstrument, type Option, type Source, type View } from "./validate.ts";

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
async function served(host: Host, path: string) {
  const real = await realpath(path);
  const roots = await Promise.all([host.cwd, host.agentsRoot, ...host.store.tasks().map((task) => task.dir)].map((dir) => realpath(dir).catch(() => null)));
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
const cited = (body: string) => {
  const found = new URLSearchParams(/#(option=\S+)/.exec(body)?.[1]);
  return { option: found.get("option"), item: found.get("item") ?? undefined };
};
// Whether a recorded body is a choice of this option, for this item, on any revision of the view.
const answers = (body: string, option: Option, item?: string) => {
  const c = cited(body);
  return body.startsWith(`Chose ${option.label} `) && c.option === option.id && c.item === item;
};

// A data source as the view starts, with the state it is written with.
async function readSource(host: Host, source: Source, state: Record<string, unknown>, dir: string) {
  const bound = resolvePropValue(source, { stateModel: state }) as { sql: string; params?: unknown[] } | { file: unknown };
  if ("sql" in bound) {
    const { text } = await host.call(null, "workspace_sql", { query: bound.sql, params: (bound.params ?? []).map((value) => value ?? null) });
    const { columns, rows } = JSON.parse(text) as { columns: string[]; rows: unknown[][] };
    return rows.map((row) => Object.fromEntries(columns.map((column, i) => [column, row[i]])));
  }
  const path = String(bound.file);
  const text = (await readTaskFile(host, path.startsWith("/") ? path : join(dir, path))).bytes.toString("utf8");
  return path.endsWith(".json") ? JSON.parse(text) : text;
}

const itemList = z.array(z.object({ id: z.string().min(1), label: z.string() }));

// The items a Choice asks about, as the host reads them when the view starts; null for a choice of one answer.
async function itemsOf(host: Host, spec: View, choice: Record<string, unknown>, dir: string) {
  if (choice.items === undefined) return null;
  const at = (choice.items as { $state?: unknown }).$state;
  if (typeof at !== "string") return itemList.parse(choice.items);
  const [, , name, ...rest] = at.split("/");
  const value = await readSource(host, spec.data![name], spec.state ?? {}, dir);
  return itemList.parse(rest.length ? getByPath(value, `/${rest.join("/")}`) : value);
}

const choicesOf = (spec: View) => Object.values(spec.elements).filter((el) => el.type === "Choice") as unknown as { props: { question: string; options: Option[]; items?: unknown } }[];

// Records the human's choice as a task message broadcast quietly to the task's participants, on the task the page showed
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
  const body = `${what}: file:${path}@${current}#${fragment(chosen.id, asked?.id)}${note?.trim() ? `\n\n${note.trim()}` : ""}`;
  const latest = host.store
    .mentions(`file:${path}@${current}#option=`)
    .messages.filter((m) => m.kind === "message" && m.author === null && m.task_id === (task?.id ?? null) && m.body.startsWith("Chose ") && cited(m.body).item === asked?.id)
    .at(-1);
  if (latest?.body === body) return { text: `This choice is already recorded as message ${latest.id}; nothing new was recorded.` };
  return host.call(null, "send", task ? { task: task.id, message: body, broadcast: true, quiet: true } : { to: [agent.name], message: body, quiet: true });
}

// A view's failure on the human's page, recorded once per revision and error as a host fact to each participant of its
// task, or to the agent whose own view it is, which wakes them: the author cannot see the page. A report about a revision the file no longer has is dropped.
export async function reportViewError(host: Host, { path, revision, message, task: taskId }: { path: string; revision: string; message: string; task?: number }) {
  const { task, agent, real } = await viewHome(host, path, taskId);
  if (revisionOf(await readFile(real)) !== revision) return { text: `${path} is no longer at ${revision}; nothing was recorded.` };
  const body = `The view ${path} at revision ${revision} failed on the human's page: ${message}`;
  if (host.store.mentions(body).messages.some((m) => m.kind === "note" && m.body === body)) return { text: "This failure is already recorded; nothing new was recorded." };
  const recipients = task ? host.store.participants(task.id) : [agent];
  for (const p of recipients) host.store.addFact(p.id, body, { wake: true });
  await Promise.all(recipients.map((p) => host.deliver(host.store.requireTrajectory(p.name))));
  return { text: recipients.length ? `Recorded for ${recipients.map((p) => p.name).join(", ")}.` : `Task ${task!.id} has no participants; nothing was recorded.` };
}

// Each view file with a choice control the human has not answered, once: an agent's own view under that agent, a task's
// under the task a choice on it records on without a named task, while that task is open. A control, or an item of a queue, is answered by a human choice, on any
// revision of the file, of an option it still offers under the same label, so a rewrite asks again only when it changes
// the options; a queue is listed with how many of its items are still open.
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
    const chosen = host.store
      .mentions(`file:${path}@`)
      .messages.filter((m) => m.kind === "message" && m.author === null && m.task_id === (task?.id ?? null) && m.body.startsWith("Chose ") && m.body.includes(`: file:${path}@`))
      .map((m) => m.body);
    const answered = (options: Option[], item?: string) => options.some((o) => chosen.some((body) => answers(body, o, item)));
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
