import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { revisionOf } from "./instruments/files.ts";
import { parse as parseText } from "./instruments/parse.ts";
import type { Task } from "./store.ts";

export const lineCount = (text: string) => (text ? text.replace(/\n$/, "").split("\n").length : 0);

function descriptionBytes(task: Task, quick: boolean) {
  const file = join(task.dir, "task.md");
  try {
    const info = statSync(file);
    if (!info.isFile()) throw new Error("not a regular file");
    const changedAt = info.mtime.toISOString();
    if (quick && changedAt === task.description_changed_at) return;
    return { bytes: readFileSync(file), changedAt };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { bytes: null, changedAt: null };
    return { error: `could not read ${file}: ${(error as Error).message}; retaining last observed metadata` };
  }
}

function frontMatter(text: string) {
  try {
    const front = (parseText(text, "markdown") as { meta: Record<string, unknown> }).meta;
    return { meta: Object.keys(front).length ? JSON.stringify(front) : null, error: undefined };
  } catch (problem) {
    return { meta: null, error: `front matter does not parse: ${(problem as Error).message}` };
  }
}

// A quick refresh avoids reading the file when its mtime has not changed.
export function readDescription(task: Task, quick: boolean) {
  const source = descriptionBytes(task, quick);
  if (!source) return;
  if (source.error !== undefined) return { error: source.error };
  const { bytes, changedAt } = source;
  const text = bytes?.toString("utf8") ?? "";
  const { meta, error } = frontMatter(text);
  return {
    description: {
      description_revision: bytes && revisionOf(bytes),
      description_changed_at: changedAt,
      description_lines: bytes && lineCount(text),
      meta,
    },
    error,
  };
}

// A preexisting description may be adopted but never overwritten by creation.
export function prepareTaskDirectory(cwd: string, path: string | undefined, body: string | undefined) {
  const dir = path === undefined ? null : resolve(cwd, path);
  if (dir && body !== undefined && existsSync(join(dir, "task.md")))
    throw new Error(`${join(dir, "task.md")} already exists; nothing was done.`);
  return dir;
}
