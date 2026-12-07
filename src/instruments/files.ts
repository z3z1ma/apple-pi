import { createHash } from "node:crypto";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, extname, join, sep } from "node:path";
import type { Host } from "../host.ts";
import { choiceOptions, validateInstrument } from "./validate.ts";

const revisionOf = (bytes: Buffer) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

const imageTypes: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml" };

// The task with the longest directory that holds the file. Only task files are served.
async function owningTask(host: Host, path: string) {
  const real = await realpath(path);
  const dirs = await Promise.all(host.store.tasks().map(async (task) => ({ task, dir: await realpath(task.dir).catch(() => "") })));
  const owner = dirs.filter(({ dir }) => dir && real.startsWith(dir + sep)).sort((a, b) => b.dir.length - a.dir.length)[0];
  if (!owner) throw new Error(`${path} is not a file in a task directory.`);
  return { ...owner, real };
}

export async function readTaskFile(host: Host, path: string) {
  const { real } = await owningTask(host, path);
  const bytes = await readFile(real);
  return { bytes, revision: revisionOf(bytes), type: imageTypes[extname(real).toLowerCase()] ?? "text/plain; charset=utf-8" };
}

// What is at a path in a task directory or the working directory: a directory's entries, or a file's revision.
export async function pathFacts(host: Host, path: string) {
  const real = await realpath(path);
  const roots = await Promise.all([host.cwd, ...host.store.tasks().map((task) => task.dir)].map((dir) => realpath(dir).catch(() => null)));
  if (!roots.some((root) => root && (real === root || real.startsWith(root + sep)))) throw new Error(`${path} is in no task directory and not in the working directory.`);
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

// Records the human's choice as a task message broadcast quietly to the task's participants. The revision is the one the host reads now; a
// choice made on a view of an earlier revision is refused rather than moved to the changed content.
export async function choose(host: Host, { path, revision, option, note }: { path: string; revision: string; option: string; note?: string }) {
  const { task, dir, real } = await owningTask(host, path);
  if (dirname(real) !== join(dir, "instruments")) throw new Error(`${path} is not an instrument.`);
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

// Each view file with a choice control the human has not answered, once, while the task the file belongs to (the one a
// choice records on, the first of tasks sharing a directory) is not closed. A control is answered by a human choice, on
// any revision of the file, of an option it still offers under the same label, so a rewrite asks again only when it
// changes the options.
export async function openChoices(host: Host) {
  const seen = new Set<string>();
  const found = [];
  for (const task of host.store.tasks())
    for (const { name, path, revision } of await listInstruments(host, task.id)) {
      if (!name.endsWith(".json") || seen.has(path)) continue;
      seen.add(path);
      if (task.status === "closed") continue;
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
