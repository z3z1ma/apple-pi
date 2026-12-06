import { execFileSync } from "node:child_process";
import { closeSync, cpSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readlinkSync, readSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { restoreDatabase } from "./store.ts";

// A symlink in a task directory whose target was not captured: outside every task directory, or missing.
export interface Dependency {
  task: number;
  path: string;
  target: string;
  reason: "outside the checkpoint" | "missing";
}

export function revisionOf(cwd: string) {
  try {
    return execFileSync("git", ["-C", cwd, "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

const SQLITE_HEADER = Buffer.from("SQLite format 3\0");
// How long a snapshot waits for a task's own writer to release its lock. Chosen, not measured.
const SNAPSHOT_BUSY_TIMEOUT_MS = 5000;

function isSqlite(path: string) {
  if (!existsSync(path) || !lstatSync(path).isFile()) return false;
  const fd = openSync(path, "r");
  try {
    const head = Buffer.alloc(SQLITE_HEADER.length);
    return readSync(fd, head, 0, head.length, 0) === head.length && head.equals(SQLITE_HEADER);
  } finally {
    closeSync(fd);
  }
}

// Copies each task directory to dir/tasks/<id>: ordinary files byte for byte, SQLite databases as a
// consistent snapshot (without their -wal, -shm or -journal files), symlinks as links. Link targets
// are never read. Returns the links whose target was not captured.
export function captureTasks(tasks: { id: number; dir: string }[], dir: string) {
  const roots = tasks.map((task) => resolve(task.dir));
  const captured = (path: string) => roots.some((root) => path === root || path.startsWith(root + sep));
  const dependencies: Dependency[] = [];
  for (const task of tasks) {
    const dest = join(dir, "tasks", String(task.id));
    mkdirSync(dest, { recursive: true });
    if (!existsSync(task.dir)) {
      dependencies.push({ task: task.id, path: ".", target: task.dir, reason: "missing" });
      continue;
    }
    cpSync(task.dir, dest, {
      recursive: true,
      verbatimSymlinks: true,
      filter: (source, to) => {
        const stat = lstatSync(source);
        if (stat.isSymbolicLink()) {
          const target = readlinkSync(source);
          const reason = !captured(resolve(dirname(source), target)) ? "outside the checkpoint" : !existsSync(source) ? "missing" : undefined;
          if (reason) dependencies.push({ task: task.id, path: relative(task.dir, source), target, reason });
          return true;
        }
        if (stat.isDirectory()) return true;
        if (!stat.isFile()) return false;
        if (/-(wal|shm|journal)$/.test(source) && isSqlite(source.replace(/-(wal|shm|journal)$/, ""))) return false;
        if (!isSqlite(source)) return true;
        const db = new DatabaseSync(source, { timeout: SNAPSHOT_BUSY_TIMEOUT_MS });
        try {
          db.prepare("VACUUM INTO ?").run(to);
        } finally {
          db.close();
        }
        return false;
      },
    });
  }
  return dependencies;
}

// Installs a checkpoint into an empty state directory; a host started on that directory continues from it.
// Each task directory is recreated at stateDir/tasks/<id>.
export function restoreCheckpoint(checkpointDir: string, stateDir: string, cwd: string) {
  mkdirSync(stateDir, { recursive: true });
  if (readdirSync(stateDir).length > 0) throw new Error(`Restore needs an empty state directory; ${stateDir} is not empty.`);
  if (!statSync(cwd).isDirectory()) throw new Error(`${cwd} is not a directory.`);
  const { checkpoint, dependencies, tasks } = restoreDatabase(checkpointDir, join(stateDir, "workspace.db"), cwd, join(stateDir, "tasks"));
  for (const task of tasks) cpSync(join(checkpointDir, "tasks", String(task.id)), task.dir, { recursive: true, verbatimSymlinks: true });
  return { checkpoint, tasks, dependencies: resolvedHere(dependencies, tasks) };
}

// Each dependency with whether its link resolves in the task's current directory.
export const resolvedHere = (dependencies: Dependency[], tasks: { id: number; dir: string }[]) =>
  dependencies.map((dependency) => {
    const dir = tasks.find((task) => task.id === dependency.task)?.dir;
    return { ...dependency, resolves_here: dir !== undefined && existsSync(join(dir, dependency.path)) };
  });
