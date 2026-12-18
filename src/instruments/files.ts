import { currentSession } from "../people.ts";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, statSync, watch, type FSWatcher } from "node:fs";
import { glob, readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Host } from "../host.ts";
import { fewOf, nearestOf, WORKSPACE, type Task, type Trajectory } from "../store.ts";
import { getByPath } from "@json-render/core";
import { z } from "zod";
import { formatOf, formats, globBase, parse, type Format } from "./parse.ts";
import { runView } from "./run.ts";
import { argument, bind, query } from "./source-values.ts";
import { validateInstrument, viewBlocks, type Option, type Source, type View } from "./validate.ts";

export const revisionOf = (bytes: Buffer) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

const imageTypes: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

// The task a view belongs to: the one named, if the file is in its instruments/ folder; otherwise the open task with
// the longest directory that holds the file, the newest of tasks that share that directory.
async function viewOwner(host: Host, path: string, taskId?: number) {
  const real = await realpath(path);
  const candidates =
    taskId === undefined ? host.store.tasks().filter((task) => task.status !== "closed") : [host.store.task(taskId)];
  const dirs = await Promise.all(
    candidates.map(async (task) => ({ task, dir: await realpath(task.dir).catch(() => "") })),
  );
  const owner = dirs
    .filter(({ dir }) => dir && real.startsWith(dir + sep))
    .sort((a, b) => b.dir.length - a.dir.length || b.task.id - a.task.id)[0];
  if (!owner || dirname(real) !== join(owner.dir, "instruments"))
    throw new Error(`${path} is not a view of ${taskId === undefined ? "an open task" : `task ${taskId}`}.`);
  return { ...owner, real };
}

// Where a view lives: the own directory of the agent whose instruments/ folder holds it, the shared home, whose agent is
// the workspace, or else its task.
export async function viewHome(host: Host, path: string, taskId?: number) {
  const real = await realpath(path);
  const dir = dirname(dirname(real));
  const inFolder = basename(dirname(real)) === "instruments";
  const agent = !inFolder
    ? undefined
    : dir === (await realpath(host.sharedRoot))
      ? host.store.trajectoryById(WORKSPACE)
      : dirname(dir) === (await realpath(host.agentsRoot))
        ? host.store.trajectories().find((t) => t.id === basename(dir))
        : undefined;
  if (agent) return { task: null, agent, dir, real };
  const owner = await viewOwner(host, path, taskId);
  return { task: owner.task, agent: null, dir: owner.task.dir, real };
}

// The text of an agent's entry or message, and its author.
function recordText(host: Host, record: string) {
  if (record.startsWith("message:")) return messageText(host, record);
  const owner = host.store.entryOwner(record);
  const entry = owner && host.store.entries(owner.id, owner.seq - 1, owner.seq)[0]?.entry;
  if (!owner || entry?.type !== "message" || entry.message.role !== "assistant")
    throw new Error(`${record} is no reply of an agent.`);
  return { author: host.store.trajectoryById(owner.id)!, text: textOf(entry.message.content) };
}
function messageText(host: Host, record: string) {
  const message = host.store.message(Number(record.slice("message:".length)));
  const author = message?.sender_id ? host.store.trajectoryById(message.sender_id) : undefined;
  if (!message || !author) throw new Error(`${record} is no message of an agent.`);
  return { author, text: message.body };
}
const textOf = (content: unknown) =>
  Array.isArray(content)
    ? content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n")
    : String(content);

// A view and where it lives: a file in an instruments/ folder at its current revision, or a ```view block in an agent's
// entry or message, named by the record's reference with #view=<n> for its nth block. A block never changes, so it has
// no revision, and it belongs to its author as a view in the author's own directory does; its reference names the
// block only when the record holds several.
async function viewAt(host: Host, path: string, taskId?: number) {
  if (!/^(entry|message):/.test(path)) {
    const home = await viewHome(host, path, taskId);
    const bytes = await readFile(home.real);
    const revision = revisionOf(bytes);
    return { ...home, inline: false, text: bytes.toString("utf8"), revision, ref: `file:${path}@${revision}` };
  }
  const [record = "", fragment = ""] = path.split("#");
  const block = new URLSearchParams(fragment).get("view") ?? "1";
  const { author, text } = recordText(host, record);
  const blocks = viewBlocks(text);
  const selected = blocks[Number(block) - 1];
  if (!selected) throw new Error(`${record} holds no view block ${block}.`);
  return {
    task: null,
    agent: author,
    dir: join(host.agentsRoot, author.id),
    inline: true,
    text: selected.text,
    revision: "",
    ref: blocks.length > 1 ? `${record}#view=${block}` : record,
  };
}

// The human's choices on a view: on any revision of a file, or on one block of a record.
function chosenOn(host: Host, path: string) {
  const [record = "", fragment = ""] = path.split("#");
  const block = new URLSearchParams(fragment).get("view") ?? "1";
  if (!/^(entry|message):/.test(record)) return host.store.choices("file", path);
  const key = record.slice(record.lastIndexOf(record.startsWith("entry:") ? "/" : ":") + 1);
  return host.store
    .choices(record.slice(0, record.indexOf(":")), key)
    .filter((c) => (new URLSearchParams(c.fragment ?? "").get("view") ?? "1") === block);
}

// The human's choices on a view, oldest first, as a page reads them back.
export const viewChoices = (host: Host, path: string) =>
  chosenOn(host, path).map((c) => ({
    ...picked(c.fragment),
    id: c.id,
    created_at: c.created_at,
    person_id: c.person_id,
    person_name: c.person_name,
  }));

// The files a directory extends the host with: views, JSON or HTML, in instruments/, and executables in operations/ and
// services/.
const folders = {
  instruments: (name: string) => /\.(json|html)$/.test(name),
  operations: (name: string, mode: number) => !name.startsWith(".") && (mode & 0o111) !== 0,
  services: (name: string, mode: number) => !name.startsWith(".") && (mode & 0o111) !== 0,
};
export type Folder = keyof typeof folders;
export type HomeFile = { folder: Folder; path: string; revision: string; created: string; changed: string };
const isFolder = (folder: string | undefined): folder is Folder =>
  folder !== undefined && Object.hasOwn(folders, folder);

// A missing path or a confirmed non-extension is gone; other observation failures are unknown.
const absent = (error: unknown) => ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");

function homeFile(dir: string, folder: Folder, name: string): HomeFile | null | undefined {
  const path = join(dir, folder, name);
  try {
    const info = statSync(path);
    return info.isFile() && folders[folder](name, info.mode)
      ? {
          folder,
          path,
          revision: revisionOf(readFileSync(path)),
          created: info.birthtime.toISOString(),
          changed: info.mtime.toISOString(),
        }
      : null;
  } catch (error) {
    return absent(error) ? null : undefined;
  }
}

// Retain last observed metadata only for paths whose current state could not be determined.
export function homeFiles(dir: string, known: HomeFile[] = []) {
  return (Object.keys(folders) as Folder[]).flatMap((folder) => {
    const previous = new Map(known.filter((file) => file.folder === folder).map((file) => [file.path, file]));
    let names: string[];
    try {
      names = readdirSync(join(dir, folder));
    } catch (error) {
      return absent(error) ? [] : [...previous.values()];
    }
    return names.flatMap((name) => {
      const file = homeFile(dir, folder, name);
      return (file === undefined ? previous.get(join(dir, folder, name)) : file) ?? [];
    });
  });
}

// Linux emulates recursive watch by tracking every file. Replacing a directory with a file
// (e.g. a rejected context.json edit) or creating a cyclic link can throw ENOTDIR or ELOOP
// inside Node before our error listener runs. Watch directories only, never descending through
// links. Rebind a renamed subtree before reporting it: inotify follows the old inode, and
// the replacement may already contain files when we see its parent's event.
export function watchTree(root: string, changed: (name: string | null) => void, failed = () => {}) {
  if (process.platform !== "linux" || !statSync(root).isDirectory())
    return watch(root, { recursive: true }, (_, name) => changed(name)).on("error", failed);

  function observe(dir: string) {
    const children = new Map<string, () => void>();
    function bind(name: string) {
      children.get(name)?.();
      children.delete(name);
      const path = join(dir, name);
      try {
        if (lstatSync(path).isDirectory()) children.set(name, observe(path));
      } catch {
        // The entry disappeared or became inaccessible before we could watch it.
      }
    }
    const watcher = watch(dir, (type, name) => {
      if (name && type === "rename") bind(name);
      changed(name && relative(root, join(dir, name)));
    }).on("error", failed);
    const close = () => {
      watcher.close();
      children.forEach((stop) => stop());
      children.clear();
    };
    try {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) bind(entry.name);
      }
    } catch (error) {
      close();
      throw error;
    }
    return close;
  }
  return { close: observe(root) };
}

// Read once at start, then update just the affected agent or file.
export function agentViews(root: string, changed: () => void, observeHome?: (id: string, file?: string) => void) {
  const files = new Map<string, HomeFile & { trajectory: string }>();
  const read = (trajectory: string, folder: Folder, name: string) => {
    const file = homeFile(join(root, trajectory), folder, name);
    if (file) files.set(file.path, { ...file, trajectory });
    else if (file === null) files.delete(join(root, trajectory, folder, name));
  };
  const scan = (trajectory: string) => {
    const known = [...files.values()].filter((file) => file.trajectory === trajectory);
    for (const file of known) files.delete(file.path);
    for (const file of homeFiles(join(root, trajectory), known)) files.set(file.path, { ...file, trajectory });
  };
  const watcher = watchTree(root, (file) => {
    const [trajectory, folder, name, ...deeper] = (file ?? "").split(sep);
    if (!trajectory) return;
    if (name === undefined) observeHome?.(trajectory, folder);
    if (folder !== undefined && !isFolder(folder)) return;
    if (!isFolder(folder) || name === undefined) scan(trajectory);
    else if (!deeper.length) read(trajectory, folder, name);
    changed();
  });
  readdirSync(root).forEach((id) => {
    observeHome?.(id);
    scan(id);
  });
  const all = () => [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
  return {
    list: () => all().flatMap(({ folder, ...view }) => (folder === "instruments" ? [view] : [])),
    all,
    close: () => watcher.close(),
  };
}

// The files of one directory, read again whenever anything under it changes.
export function homeViews(dir: string, changed: () => void) {
  mkdirSync(dir, { recursive: true });
  let files = homeFiles(dir);
  const watcher = watchTree(dir, () => ((files = homeFiles(dir, files)), changed()));
  return { all: () => files, close: () => watcher.close() };
}

// A path under a retired agent's directory went away with it.
function removedWith(host: Host, path: string) {
  const [id] = relative(host.agentsRoot, path).split(sep);
  const owner = id && id !== ".." ? host.store.trajectoryById(id) : undefined;
  return owner?.retired_at
    ? new Error(`${path} was removed with ${owner.name}'s directory when ${owner.name} was retired.`)
    : undefined;
}

// The real path of a file or directory in the working directory, a task directory, an agent's own directory or the
// shared home; anything else is refused.
const configuredRoots = (host: Host) => [
  currentSession()?.cwd ?? host.cwd,
  ...new Set(host.store.trajectories().map((t) => t.cwd)),
  host.agentsRoot,
  host.sharedRoot,
  ...host.store.tasks().map((task) => task.dir),
];
const rootsOf = (host: Host) => Promise.all(configuredRoots(host).map((dir) => realpath(dir).catch(() => null)));
async function served(host: Host, path: string, roots?: (string | null)[]) {
  const real = await realpath(path).catch((error: Error) => {
    throw removedWith(host, path) ?? error;
  });
  roots ??= await rootsOf(host);
  if (!roots.some((root) => root && (real === root || real.startsWith(root + sep))))
    throw new Error(
      `${path} is in no task directory, no agent's directory, not in the shared home and not in the working directory.`,
    );
  return real;
}

export async function readTaskFile(host: Host, path: string) {
  const real = await served(host, path);
  const bytes = await readFile(real);
  return {
    bytes,
    revision: revisionOf(bytes),
    type: imageTypes[extname(real).toLowerCase()] ?? "text/plain; charset=utf-8",
  };
}

// What is at a path in a task directory or the working directory: a directory's entries, or a file's revision.
export async function pathFacts(host: Host, path: string, project?: string) {
  const roots = await rootsOf(host);
  if (project) roots.push(await realpath(project));
  // Absolute-path completion can navigate toward an allowed root without listing unrelated directories.
  const real = await served(host, path, roots).catch((error: Error) => {
    if (!isAbsolute(path)) throw error;
    const names = (project ? [...configuredRoots(host), project] : configuredRoots(host)).flatMap((root) => {
      const tail = relative(resolve(path), root);
      return tail && !isAbsolute(tail) && tail !== ".." && !tail.startsWith(`..${sep}`) ? [tail.split(sep)[0]!] : [];
    });
    if (!names.length) throw error;
    return [...new Set(names)].sort().map((name) => ({ name, dir: true }));
  });
  if (Array.isArray(real)) return { entries: real };
  if (!(await stat(real)).isDirectory()) return { revision: revisionOf(await readFile(real)) };
  const entries = await readdir(real, { withFileTypes: true });
  return {
    entries: entries
      .map((entry) => ({ name: entry.name, dir: entry.isDirectory() }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

async function instrumentPaths(task: Task) {
  const dir = join(task.dir, "instruments");
  const names = (await readdir(dir).catch(() => [])).filter((name) => /\.(json|html)$/.test(name)).sort();
  return names.map((name) => ({ name, path: join(dir, name) }));
}

export async function listInstruments(host: Host, taskId: number) {
  const paths = await instrumentPaths(host.store.task(taskId));
  return Promise.all(paths.map(async ({ name, path }) => ({ name, path, revision: revisionOf(await readFile(path)) })));
}

const viewName = /\.(json|html)$/i;
const looseName = (path: string) =>
  basename(path)
    .replace(viewName, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
function viewsIn(dir: string) {
  try {
    return readdirSync(join(dir, "instruments")).filter((name) => viewName.test(name));
  } catch {
    return [];
  }
}

// The view file at a path and its owner: an agent, the workspace for the shared home, or else a task.
function viewFileAt(host: Host, path: string) {
  if (
    !viewName.test(path) ||
    basename(dirname(path)) !== "instruments" ||
    !statSync(path, { throwIfNoEntry: false })?.isFile()
  )
    return null;
  const dir = dirname(dirname(path));
  if (dir === host.sharedRoot) return { path, agent: WORKSPACE as string, task: null };
  const agent = dirname(dir) === host.agentsRoot ? host.store.trajectoryById(basename(dir)) : undefined;
  if (agent) return agent.retired_at ? null : { path, agent: agent.name, task: null };
  const task = host.store.tasks().findLast((t) => resolve(t.dir) === dir);
  return task ? { path, agent: null, task: task.id } : null;
}

// The directory whose instruments/ folder a place keeps: the author's own for a record, the one that holds a view's folder.
function placeDir(host: Host, from: string | null | undefined) {
  if (!from) return null;
  if (/^(entry|message):/.test(from)) {
    try {
      return join(host.agentsRoot, recordText(host, from.split("#")[0]!).author.id);
    } catch {
      return null;
    }
  }
  return basename(dirname(from)) === "instruments" ? dirname(dirname(from)) : from;
}

function candidatePaths(written: string, dir: string | null) {
  return isAbsolute(written)
    ? [written, ...(dir ? [join(dir, written)] : [])]
    : dir
      ? [join(dir, written), join(dir, "instruments", written)]
      : [];
}
// The view a view: or file: reference names, read from the place it was written in (a view's path, the record that
// holds it, or a directory): a path, absolute or relative to that place or its instruments/ folder, with or without
// its suffix; else a name in any case and spacing, looked for in the place's views, then the shared home's, then in
// the whole workspace, where it must name one.
export function viewNamed(host: Host, ref: string, from?: string | null) {
  const written = ref
    .replace(/^(view|file):/i, "")
    .replace(/@sha256:[0-9a-f]*/, "")
    .replace(/#.*$/, "")
    .trim();
  const dir = placeDir(host, from);
  const label = (view: { path: string; agent: string | null; task: number | null }) =>
    `${view.agent === null ? `task ${view.task}` : view.agent}'s ${basename(view.path)}`;
  const one = (found: NonNullable<ReturnType<typeof viewFileAt>>[]) => {
    const unique = [...new Map(found.map((view) => [view.path, view])).values()];
    if (unique.length > 1)
      throw new Error(`View ${written} is ambiguous; it names each of ${fewOf(unique.map(label).sort())}.`);
    return unique[0];
  };
  const paths = candidatePaths(written, dir);
  const atPath = one(
    paths
      .flatMap((path) => (viewName.test(path) ? [path] : [`${path}.json`, `${path}.html`]))
      .flatMap((path) => viewFileAt(host, resolve(path)) ?? []),
  );
  if (atPath) return atPath;
  const inPlace = (place: string) => viewsIn(place).map((name) => join(place, "instruments", name));
  const everywhere = [
    ...host.views().map((view) => view.path),
    ...host.store.tasks().flatMap((task) => (task.status === "closed" ? [] : inPlace(task.dir))),
  ];
  const exact = viewName.test(written);
  for (const views of [dir ? inPlace(dir) : [], inPlace(host.sharedRoot), everywhere]) {
    const named = views.filter((path) => looseName(path) === looseName(written));
    const suffixed = named.filter((path) => basename(path).toLowerCase() === basename(written).toLowerCase());
    const found = one((exact && suffixed.length ? suffixed : named).flatMap((path) => viewFileAt(host, path) ?? []));
    if (found) return found;
  }
  const names = [
    ...new Set(everywhere.concat(dir ? inPlace(dir) : []).map((path) => basename(path).replace(viewName, ""))),
  ];
  throw new Error(`No view named ${written}; ${nearestOf(basename(written).replace(viewName, ""), names)}.`);
}

// The task's latest status change and current coordination records.
export const taskSummary = (host: Host, taskId: number) => ({
  status: host.store.latestStatus(taskId),
  completion: host.store.taskCompletions(taskId)[0] ?? null,
  execution: host.store.taskExecution.status(taskId),
  usage: host.store.accounting.taskUsage(taskId),
  budgets: host.store.accounting.taskBudgetReadings(taskId),
  workspace: host.store.configuredTaskWorkspace(taskId) ?? join(host.store.task(taskId).dir, "workspace"),
  state: host.store.readTaskState(taskId),
  claims: host.store.taskClaims(taskId),
});

// One level of a task's directory, folders first, the first count of them with size and modified time; nothing outside
// the task's directory is read.
export async function taskFiles(host: Host, taskId: number, path: string, count: number) {
  const real = await served(host, path, [await realpath(host.store.task(taskId).dir)]);
  const all = (await readdir(real, { withFileTypes: true })).sort(
    (a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name),
  );
  const entries = await Promise.all(
    all.slice(0, count).map(async (entry) => {
      const info = await stat(join(real, entry.name)).catch(() => null);
      return {
        name: entry.name,
        dir: entry.isDirectory(),
        size: info?.size ?? null,
        modified: info?.mtime.toISOString() ?? null,
      };
    }),
  );
  return { entries, total: all.length };
}

// A choice's record names the option and, in a queue, the item by its id, in the reference's fragment.
const fragment = (option: string, item?: string) =>
  `option=${option}${item === undefined ? "" : `&item=${encodeURIComponent(item).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`}`;
const picked = (fragment: string | null) => {
  const found = new URLSearchParams(fragment ?? "");
  return { option: found.get("option"), item: found.get("item") ?? undefined };
};

export type Home = { task: Task | null; agent: Trajectory | null; dir: string };

export const pathIn = (dir: string, path: unknown) => {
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

// A file, parsed as the author says.
export async function readFileValue(host: Host, path: string, as?: Format) {
  const file = await readTaskFile(host, path).catch((error: Error) => {
    throw new Error(`cannot load ${path}: ${error.message}`);
  });
  return parsed(path, file.bytes, formatOf(path, as));
}

// Each file's row as last read, kept while its modified time and size stay the same.
export type FileRows = Map<string, { modified: number; size: number; row: object }>;

// Every file a glob matches, in path order, as a row: its path, name, revision, modified time and reference, then its
// parsed value: a Markdown file's meta, body and sections, any other format's at value. A file whose modified time and
// size are those in known is not read again. The glob's directory obeys the path rule; a directory it names that does
// not exist yet matches nothing.
export async function readFiles(host: Host, pattern: string, as?: Format, known: FileRows = new Map()) {
  const roots = await rootsOf(host);
  await served(host, await nearest(globBase(pattern).base), roots);
  const paths: string[] = [];
  for await (const path of glob(pattern)) paths.push(path);
  const read: FileRows = new Map();
  for (const path of paths.sort((a, b) => a.localeCompare(b))) {
    const info = await stat(path);
    if (!info.isFile()) continue;
    const last = known.get(path);
    if (last && last.modified === info.mtimeMs && last.size === info.size) {
      read.set(path, last);
      continue;
    }
    const bytes = await readFile(await served(host, path, roots));
    const revision = revisionOf(bytes);
    const format = formatOf(path, as);
    const value = parsed(path, bytes, format);
    const row = {
      path,
      name: basename(path, extname(path)),
      revision,
      modified: info.mtime.toISOString(),
      ref: `file:${path}@${revision}`,
      ...(format === "markdown" ? (value as object) : { value }),
    };
    read.set(path, { modified: info.mtimeMs, size: info.size, row });
  }
  return read;
}

// Watches each directory, deep ones with everything under it, and calls changed with the path as asked. A directory
// that does not exist yet is watched from its nearest existing parent, with everything under that.
export async function watchPaths(
  host: Host,
  paths: { path: string; deep: boolean }[],
  changed: (path: string) => void,
  project?: string,
) {
  const roots = await rootsOf(host);
  if (project) roots.push(await realpath(project));
  const watchers: Pick<FSWatcher, "close">[] = [];
  const close = () => watchers.forEach((watcher) => watcher.close());
  try {
    for (const { path, deep } of paths) {
      const at = await nearest(path);
      const real = await served(host, at, roots);
      const notify = () => changed(path);
      watchers.push(deep || at !== path ? watchTree(real, notify) : watch(real, notify).on("error", () => {}));
    }
  } catch (error) {
    close();
    throw error;
  }
  return close;
}

// A file, the files of a glob or a command's output, as an HTML page asks for it now, with the sources' rules; the
// command runs on the one stored row of the page and its command. The value, or the error the page gets.
export async function readViewSource(
  host: Host,
  {
    path,
    task,
    source,
  }: {
    path: string;
    task?: number;
    source: { file?: unknown; files?: unknown; run?: unknown; args?: unknown; as?: Format };
  },
  signal: AbortSignal,
) {
  const home = await viewHome(host, path, task);
  try {
    if (source.as !== undefined && !formats.includes(source.as))
      throw new Error(`as is ${JSON.stringify(source.as)}; it is one of ${formats.join(", ")}`);
    if ("file" in source) return { value: await readFileValue(host, pathIn(home.dir, source.file), source.as) };
    if ("files" in source)
      return {
        value: [...(await readFiles(host, pathIn(home.dir, source.files), source.as)).values()].map((file) => file.row),
      };
    return await readCommandSource(host, home, path, source, signal);
  } catch (error) {
    return { error: (error as Error).message };
  }
}

async function readCommandSource(
  host: Host,
  home: Home,
  path: string,
  source: { run?: unknown; args?: unknown; as?: Format },
  signal: AbortSignal,
) {
  if (typeof source.run !== "string" || !source.run)
    throw new Error(`run is ${JSON.stringify(source.run ?? null)}, not a command`);
  const args = Array.isArray(source.args) ? source.args.map(argument) : [];
  const outcome = await runView(
    host,
    {
      home,
      key: `view:${path}#${source.run}`,
      command: source.run,
      args,
      ...(source.as === undefined ? {} : { as: source.as }),
    },
    signal,
  );
  return "stopped" in outcome ? { error: outcome.stopped } : outcome;
}

// A source of a view read once, the sources it reads first, with the view's initial state: how the host reads a Choice's
// items. A run is read only for a page that shows the view.
async function readOnce(host: Host, home: Home, spec: View, name: string): Promise<unknown> {
  const source = bind(spec.data![name], (pointer) => getByPath(spec.state ?? {}, pointer)) as Source;
  if ("sql" in source) {
    const inputs = await Promise.all(
      (source.from ?? []).map(async (input) => [input, await readOnce(host, home, spec, input)]),
    );
    return query(host, source.sql, source.params ?? [], Object.fromEntries(inputs));
  }
  if ("file" in source) return readFileValue(host, pathIn(home.dir, source.file), source.as);
  if ("files" in source)
    return [...(await readFiles(host, pathIn(home.dir, source.files), source.as)).values()].map((file) => file.row);
  throw new Error("a run source is read only for a page that shows the view");
}

const itemList = z.array(z.object({ id: z.string().min(1), label: z.string() }));

// The items a Choice asks about, as the host reads them when the view starts; null for a choice of one answer.
async function itemsOf(host: Host, spec: View, choice: Record<string, unknown>, dir: string) {
  if (choice.items === undefined) return null;
  const at = (choice.items as { $state?: unknown }).$state;
  if (typeof at !== "string") return itemList.parse(choice.items);
  const [, , name, ...rest] = at.split("/");
  const value = await readOnce(host, { task: null, agent: null, dir }, spec, name!);
  return itemList.parse(rest.length ? getByPath(value, `/${rest.join("/")}`) : value);
}

const choicesOf = (spec: View) =>
  Object.values(spec.elements).filter((el) => el.type === "Choice") as unknown as {
    props: { question: string; options: Option[]; items?: unknown };
  }[];

async function choiceSelection(host: Host, text: string, inline: boolean, dir: string, option: string, item?: string) {
  const result = validateInstrument(text, inline);
  if (!result.ok) throw new Error("The instrument is not valid; nothing was recorded.");
  const choice = choicesOf(result.spec).find((el) => el.props.options.some((o) => o.id === option));
  if (!choice) throw new Error(`The instrument has no option ${option}; nothing was recorded.`);
  const chosen = choice.props.options.find((o) => o.id === option)!;
  const items = await itemsOf(host, result.spec, choice.props, dir);
  const asked = items?.find((i) => i.id === item);
  if (items && !asked)
    throw new Error(
      item === undefined
        ? "The choice is made per item and names none; nothing was recorded."
        : `The view offers no item ${item} now; nothing was recorded.`,
    );
  if (!items && item !== undefined)
    throw new Error(`The choice of option ${option} is not made per item; nothing was recorded.`);
  return { chosen, asked };
}

// Records the human's choice as a link from human, relation chose, to the option's reference, with the note; then tells
// of it in a task message broadcast quietly to the task's participants, on the task the page showed
// the view for or, when the page does not say, on the view's owner; for an agent's own view, as a quiet message to that
// agent. The revision is the one the host reads now; a choice
// made on a view of an earlier revision is refused rather than moved to the changed content. In a queue the item must be
// one the view offers now.
export async function choose(
  host: Host,
  {
    path,
    revision,
    option,
    item,
    note,
    task: taskId,
  }: { path: string; revision: string; option: string; item?: string; note?: string; task?: number },
) {
  const { task, agent, dir, inline, text, revision: current, ref: view } = await viewAt(host, path, taskId);
  if (current !== revision)
    throw new Error(`The instrument changed since it was loaded (now ${current}); nothing was recorded.`);
  const { chosen, asked } = await choiceSelection(host, text, inline, dir, option, item);
  const what = asked
    ? `Chose ${chosen.label} for ${asked.label} (option ${chosen.id}, item ${asked.id})`
    : `Chose ${chosen.label} (option ${chosen.id})`;
  const selection = fragment(chosen.id, asked?.id);
  const words = note?.trim() || undefined;
  const latest = previousChoice(host, path, current, asked?.id, chosen.id, words);
  if (latest) return { text: `This choice is already recorded as link:${latest.id}; nothing new was recorded.` };
  return recordChoice(host, { task, agent, dir }, view, selection, what, words);
}

async function recordChoice(
  host: Host,
  { task, agent }: Home,
  view: string,
  selection: string,
  what: string,
  words: string | undefined,
) {
  const ref = `${view}${view.includes("#") ? "&" : "#"}${selection}`;
  const link = await host.call(null, "link", { from: "human", relation: "chose", to: ref, note: words });
  const body = `${what}: ${ref}${words ? `\n\n${words}` : ""}`;
  if (agent?.id === WORKSPACE) return link;
  return host.call(
    null,
    "send",
    task
      ? { task: task.id, message: body, broadcast: true, quiet: true }
      : { to: [agent!.name], message: body, quiet: true },
  );
}

function previousChoice(
  host: Host,
  path: string,
  current: string,
  item: string | undefined,
  option: string,
  words: string | undefined,
) {
  const latest = chosenOn(host, path).findLast(
    (c) => (c.revision ?? "") === current && picked(c.fragment).item === item,
  );
  return latest && picked(latest.fragment).option === option && (latest.note ?? undefined) === words
    ? latest
    : undefined;
}

function knownFailure(host: Host, body: string, message: string) {
  // A data source's failure is reported once per revision, however its error text changes from read to read.
  const source = /^data source [\w-]+: /.exec(message)?.[0];
  const known = source ? body.slice(0, body.length - message.length) + source : body;
  return host.store
    .mentions(known)
    .messages.some((m) => m.kind === "note" && (source ? m.body.startsWith(known) : m.body === body));
}

// A view's failure on the human's page, recorded once per revision and error as a host fact to each participant of its
// task, or to the agent whose own view it is, which wakes them: the author cannot see the page. A report about a revision the file no longer has is dropped.
export async function reportViewError(
  host: Host,
  { path, revision, message, task: taskId }: { path: string; revision: string; message: string; task?: number },
) {
  const { task, agent, inline, revision: current } = await viewAt(host, path, taskId);
  if (current !== revision) return { text: `${path} is no longer at ${revision}; nothing was recorded.` };
  const body = inline
    ? `The view ${path} cannot be shown on the human's page: ${message}`
    : `The view ${path} at revision ${revision} failed on the human's page: ${message}`;
  if (knownFailure(host, body, message)) return { text: "This failure is already recorded; nothing new was recorded." };
  // A view of the shared home has no author to tell: its fact reaches no one and marks it failed.
  if (agent?.id === WORKSPACE) return (host.store.addFact(WORKSPACE, body), { text: "Recorded." });
  // A view in a message is the author's statement: it learns of the failure at its next inference.
  if (inline) return (host.store.addFact(agent!.id, body), { text: `Recorded for ${agent!.name}.` });
  const recipients = task ? host.store.participants(task.id) : [agent];
  for (const p of recipients) host.store.addFact(p.id, body, { wake: true });
  await Promise.all(recipients.map((p) => host.deliver(host.store.requireTrajectory(p.name))));
  return {
    text: recipients.length
      ? `Recorded for ${recipients.map((p) => p.name).join(", ")}.`
      : `Task ${task!.id} has no participants; nothing was recorded.`,
  };
}

// Passing hides this listing only. It is not an answer, even for a queue, and tells the author nothing.
export async function dismissChoice(host: Host, path: string, revision: string) {
  const open = (await openChoices(host)).some((view) => view.path === path && view.revision === revision);
  if (host.store.choiceDismissed(path, revision)) return { text: "Already dismissed." };
  if (!open) throw new Error("The choice changed or is no longer open; nothing was dismissed.");
  host.store.dismissChoice(path, revision);
  return { text: "Dismissed." };
}

// Each view file with a choice control the human has not answered, once: an agent's own view under that agent (the
// shared home's under the workspace), a task's under the task a choice on it records on without a named task, while
// that task is open. A control, or an item of a queue, is answered by the human's choice, on any revision of the file,
// of an option id it still offers, so a rewrite asks again only when it changes the options; a queue is listed with how
// many of its items are still open.
export async function openChoices(host: Host) {
  const listed = host.views().map(({ path }) => ({ path, name: basename(path) }));
  for (const task of host.store.tasks()) listed.push(...(await instrumentPaths(task)));
  const seen = new Set<string>();
  const found = [];
  for (const { name, path } of listed) {
    if (!name.endsWith(".json") || seen.has(path)) continue;
    seen.add(path);
    const view = await openFileChoice(host, name, path);
    if (view) found.push(view);
  }
  return [...found, ...(await openRecordChoices(host))].filter(
    ({ path, revision }) => !host.store.choiceDismissed(path, revision),
  );
}

async function openFileChoice(host: Host, name: string, path: string) {
  const home = await viewHome(host, path).catch(() => null);
  if (!home) return null;
  const { task, agent, dir } = home;
  // Use the same bytes for the questions and their dismissal key, even if a watcher has not caught up.
  const bytes = await readFile(path);
  const revision = revisionOf(bytes);
  const result = validateInstrument(bytes.toString("utf8"));
  if (!result.ok) return null;
  const questions = await openQuestions(host, result.spec, path, dir);
  return questions.length
    ? {
        task: task?.id ?? null,
        agent: agent?.name ?? null,
        title: task?.title ?? null,
        name,
        path,
        revision,
        text: null as string | null,
        questions,
        created_at: (await stat(path)).mtime.toISOString(),
      }
    : null;
}

async function openRecordChoices(host: Host) {
  const found = [];
  for (const { ref, author, text, created_at } of host.store.viewRecords()) {
    const blocks = viewBlocks(ref.startsWith("entry:") ? textOf(JSON.parse(text).message.content) : text);
    for (const [index, block] of blocks.entries()) {
      const result = /"Choice"/.test(block.text) ? validateInstrument(block.text, true) : null;
      const path = `${ref}#view=${index + 1}`;
      const questions = result?.ok ? await openQuestions(host, result.spec, path, "") : [];
      if (questions.length)
        found.push({
          task: null,
          agent: author,
          title: null,
          name: blocks.length > 1 ? path : ref,
          path,
          revision: "",
          text: block.text,
          questions,
          created_at,
        });
    }
  }
  return found;
}

// The questions of a view's choice controls the human has not answered.
async function openQuestions(host: Host, spec: View, path: string, dir: string) {
  const chosen = chosenOn(host, path).map((c) => picked(c.fragment));
  const answered = (options: Option[], item?: string) =>
    options.some((o) => chosen.some((c) => c.option === o.id && c.item === item));
  const questions = [];
  for (const { props } of choicesOf(spec)) {
    const items = await itemsOf(host, spec, props, dir).catch(() => null);
    if (props.items === undefined && !answered(props.options)) questions.push(props.question);
    const open = items?.filter((i) => !answered(props.options, i.id)).length;
    if (items && open) questions.push(`${props.question} (${open} of ${items.length} open)`);
  }
  return questions;
}
