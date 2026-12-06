import { createHash } from "node:crypto";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, extname, join, sep } from "node:path";
import type { Host } from "../host.ts";
import { choiceOptions, validateInstrument } from "./validate.ts";

const revisionOf = (bytes: Buffer) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

const imageTypes: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml" };

// The task whose directory holds the file. Only task files are served.
async function owningTask(host: Host, path: string) {
  const real = await realpath(path);
  for (const task of host.state().tasks) {
    const dir = await realpath(task.dir).catch(() => null);
    if (dir && real.startsWith(dir + sep)) return { task, dir, real };
  }
  throw new Error(`${path} is not a file in a task directory.`);
}

export async function readTaskFile(host: Host, path: string) {
  const { real } = await owningTask(host, path);
  const bytes = await readFile(real);
  return { bytes, revision: revisionOf(bytes), type: imageTypes[extname(real).toLowerCase()] ?? "text/plain; charset=utf-8" };
}

export async function listInstruments(host: Host, taskId: number) {
  const task = host.state().tasks.find((t) => t.id === taskId);
  if (!task) throw new Error(`No task ${taskId}.`);
  const dir = join(task.dir, "instruments");
  const names = (await readdir(dir).catch(() => [])).filter((name) => /\.(json|html)$/.test(name)).sort();
  return Promise.all(names.map(async (name) => ({ name, path: join(dir, name), revision: revisionOf(await readFile(join(dir, name))) })));
}

// The task's latest status change and how many files its directory holds.
export async function taskSummary(host: Host, taskId: number) {
  const task = host.state().tasks.find((t) => t.id === taskId);
  if (!task) throw new Error(`No task ${taskId}.`);
  const entries = await readdir(task.dir, { recursive: true, withFileTypes: true }).catch(() => []);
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

// Each instrument of an open task that offers a choice and has no choice by the human recorded on its current revision.
export async function openChoices(host: Host) {
  const open = host.state().tasks.filter((task) => task.status !== "closed");
  const found = await Promise.all(
    open.map(async (task) =>
      Promise.all(
        (await listInstruments(host, task.id)).map(async ({ name, path, revision }) => {
          if (!name.endsWith(".json")) return [];
          const result = validateInstrument(await readFile(path, "utf8"));
          if (!result.ok) return [];
          const questions = Object.values(result.spec.elements).flatMap((el) => (el.type === "Choice" ? [(el.props as { question: string }).question] : []));
          if (!questions.length) return [];
          const chosen = host.store
            .mentions(`file:${path}@${revision}#option=`)
            .messages.some((m) => m.kind === "message" && m.author === null && m.task_id === task.id && m.body.startsWith("Chose "));
          return chosen ? [] : [{ task: task.id, goal: task.goal, name, path, revision, questions, created_at: (await stat(path)).mtime.toISOString() }];
        }),
      ),
    ),
  );
  return found.flat(2);
}
