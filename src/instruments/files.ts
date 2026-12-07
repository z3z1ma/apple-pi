import { createHash } from "node:crypto";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, extname, join, sep } from "node:path";
import type { Host } from "../host.ts";
import { choiceOptions, validateInstrument } from "./validate.ts";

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

// The real path of a file or directory in the working directory or a task directory; anything else is refused.
async function served(host: Host, path: string) {
  const real = await realpath(path);
  const roots = await Promise.all([host.cwd, ...host.store.tasks().map((task) => task.dir)].map((dir) => realpath(dir).catch(() => null)));
  if (!roots.some((root) => root && (real === root || real.startsWith(root + sep)))) throw new Error(`${path} is in no task directory and not in the working directory.`);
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

// Records the human's choice as a task message broadcast quietly to the task's participants, on the task the page showed
// the view for or, when the page does not say, on the view's owner. The revision is the one the host reads now; a choice
// made on a view of an earlier revision is refused rather than moved to the changed content.
export async function choose(host: Host, { path, revision, option, note, task: taskId }: { path: string; revision: string; option: string; note?: string; task?: number }) {
  const { task, real } = await viewOwner(host, path, taskId);
  const bytes = await readFile(real);
  const current = revisionOf(bytes);
  if (current !== revision) throw new Error(`The instrument changed since it was loaded (now ${current}); nothing was recorded.`);
  const result = validateInstrument(bytes.toString("utf8"));
  if (!result.ok) throw new Error("The instrument is not valid; nothing was recorded.");
  const chosen = choiceOptions(result.spec).find((o) => o.id === option);
  if (!chosen) throw new Error(`The instrument has no option ${option}; nothing was recorded.`);
  const body = `Chose ${chosen.label} (option ${chosen.id}): file:${path}@${current}#option=${chosen.id}${note?.trim() ? `\n\n${note.trim()}` : ""}`;
  const latest = host.store
    .mentions(`file:${path}@${current}#option=`)
    .messages.filter((m) => m.kind === "message" && m.author === null && m.task_id === task.id && m.body.startsWith("Chose "))
    .at(-1);
  if (latest?.body === body) return { text: `This choice is already recorded as message ${latest.id}; nothing new was recorded.` };
  return host.call(null, "send", { task: task.id, message: body, broadcast: true, quiet: true });
}

// A view's failure on the human's page, recorded once per revision and error as a host fact to each participant of its
// task, which wakes them: the author cannot see the page. A report about a revision the file no longer has is dropped.
export async function reportViewError(host: Host, { path, revision, message, task: taskId }: { path: string; revision: string; message: string; task?: number }) {
  const { task, real } = await viewOwner(host, path, taskId);
  if (revisionOf(await readFile(real)) !== revision) return { text: `${path} is no longer at ${revision}; nothing was recorded.` };
  const body = `The view ${path} at revision ${revision} failed on the human's page: ${message}`;
  if (host.store.mentions(body).messages.some((m) => m.kind === "note" && m.body === body)) return { text: "This failure is already recorded; nothing new was recorded." };
  const participants = host.store.participants(task.id);
  for (const p of participants) host.store.addFact(p.id, body, { wake: true });
  await Promise.all(participants.map((p) => host.deliver(host.store.requireTrajectory(p.name))));
  return { text: participants.length ? `Recorded for ${participants.map((p) => p.name).join(", ")}.` : `Task ${task.id} has no participants; nothing was recorded.` };
}

// Each view file with a choice control the human has not answered, once, under the task a choice on it records on
// without a named task, while that task is open. A control is answered by a human choice, on any revision of the file,
// of an option it still offers under the same label, so a rewrite asks again only when it changes the options.
export async function openChoices(host: Host) {
  const seen = new Set<string>();
  const found = [];
  for (const listing of host.store.tasks())
    for (const { name, path, revision } of await listInstruments(host, listing.id)) {
      if (!name.endsWith(".json") || seen.has(path)) continue;
      seen.add(path);
      const owner = await viewOwner(host, path).catch(() => null);
      if (!owner) continue;
      const { task } = owner;
      const result = validateInstrument(await readFile(path, "utf8"));
      if (!result.ok) continue;
      const chosen = host.store
        .mentions(`file:${path}@`)
        .messages.filter((m) => m.kind === "message" && m.author === null && m.task_id === task.id && m.body.startsWith("Chose "))
        .map((m) => m.body);
      const questions = Object.values(result.spec.elements).flatMap((el) => {
        if (el.type !== "Choice") return [];
        const { question, options } = el.props as { question: string; options: { id: string; label: string }[] };
        return options.some((o) => chosen.some((body) => body.startsWith(`Chose ${o.label} (option ${o.id}): file:${path}@`))) ? [] : [question];
      });
      if (questions.length) found.push({ task: task.id, goal: task.goal, name, path, revision, questions, created_at: (await stat(path)).mtime.toISOString() });
    }
  return found;
}
