import { execFileSync, fork, spawn } from "node:child_process";
import {
  closeSync,
  cpSync,
  existsSync,
  lstatSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  unlinkSync,
  readSync,
  rmSync,
  statSync,
} from "node:fs";
import { hostname } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { endMarked, HOST_MARKER } from "./shell.ts";
import { isNative } from "./layout.ts";
import {
  openStore,
  recordCheckpoint,
  type CheckpointRecord,
  Refusal,
  restoreDatabase,
  type Store,
  type Trajectory,
} from "./store.ts";

// A symlink in a task directory whose target was not captured: outside every task directory, or missing.
export interface Dependency {
  task: number;
  path: string;
  target: string;
  reason: "outside the checkpoint" | "missing";
}

function revisionOf(cwd: string) {
  try {
    return execFileSync("git", ["-C", cwd, "rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

// Whether git status lists any change in cwd; null when cwd is not in a Git work tree.
function uncommittedChanges(cwd: string) {
  try {
    return (
      execFileSync("git", ["-C", cwd, "status", "--porcelain"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }) !== ""
    );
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
function captureTasks(tasks: { id: number; dir: string }[], dir: string, stateDir: string) {
  // An explicit task directory could even be the user's home. Never sweep installation
  // identity, hub state or other profile-only data into a portable backup that way.
  const profile = realpathSync(stateDir);
  for (const task of tasks) {
    if (!existsSync(task.dir)) continue;
    const root = realpathSync(task.dir);
    if (profile === root || profile.startsWith(join(root, sep)))
      throw new Refusal(`Cannot checkpoint: task ${task.id} includes the host state directory ${stateDir}.`);
  }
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
          const reason = !captured(resolve(dirname(source), target))
            ? "outside the checkpoint"
            : !existsSync(source)
              ? "missing"
              : undefined;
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

type Capture = Pick<CheckpointRecord, "id" | "host_id" | "dir" | "cwd"> & { stateDir: string };
type Answer = { record: CheckpointRecord } | { error: string; refusal: boolean };

// VACUUM pins a coherent WAL snapshot. Enumerate tasks from that cut, never from the
// advancing source. Files are observed afterwards (each task SQLite DB at its own cut);
// there is no atomic snapshot across the database, ordinary files and Git.
function capture({ path, stateDir, ...input }: Capture & { path: string }): CheckpointRecord {
  const { dir, cwd } = input;
  mkdirSync(dir, { recursive: true });
  if (readdirSync(dir).length > 0) throw new Error(`A checkpoint needs an empty directory; ${dir} is not empty.`);
  const staging = join(dir, `.${input.id}.db`);
  try {
    const source = new DatabaseSync(path, { readOnly: true, timeout: SNAPSHOT_BUSY_TIMEOUT_MS });
    const created_at = new Date().toISOString();
    try {
      source.prepare("VACUUM INTO ?").run(staging);
    } finally {
      source.close();
    }
    const copy = new DatabaseSync(staging);
    let record: CheckpointRecord;
    try {
      const tasks = copy.prepare("SELECT id, dir FROM tasks ORDER BY id").all() as { id: number; dir: string }[];
      const dependencies = captureTasks(tasks, dir, stateDir);
      record = { ...input, created_at, dependencies, revision: revisionOf(cwd), dirty: uncommittedChanges(cwd) };
      recordCheckpoint(copy, record);
    } finally {
      copy.close();
    }
    // Restore must never see a database without its task trees and checkpoint row.
    linkSync(staging, join(dir, "workspace.db"));
    return record;
  } finally {
    rmSync(staging, { force: true });
  }
}

/** @public Also called by the generated native launcher in scripts/build-native.ts. */
export function runCheckpoint() {
  process.once("message", (request: Capture & { path: string }) => {
    let answer: Answer;
    try {
      answer = { record: capture(request) };
    } catch (error) {
      answer = { error: (error as Error).message, refusal: error instanceof Refusal };
    }
    process.send!(answer);
  });
}

if (import.meta.main && !isNative) runCheckpoint();

export async function copyCheckpoint(store: Store, input: Capture, env: NodeJS.ProcessEnv, signal: AbortSignal) {
  signal.throwIfAborted();
  const record = await new Promise<CheckpointRecord>((resolve, reject) => {
    const options = { env, signal, killSignal: "SIGKILL", stdio: ["ignore", "ignore", "inherit", "ipc"] } as const;
    const child = isNative
      ? spawn(process.execPath, ["__checkpoint"], { ...options, stdio: [...options.stdio] })
      : fork(import.meta.filename, [], { ...options, execArgv: [], stdio: [...options.stdio] });
    child.once("error", reject);
    child.once("close", () => reject(new Error("Checkpoint process stopped without a result.")));
    child.once("message", (answer: Answer) => {
      if ("record" in answer) resolve(answer.record);
      else reject(answer.refusal ? new Refusal(answer.error) : new Error(answer.error));
    });
    child.send({ ...input, path: store.path });
  });
  signal.throwIfAborted();
  store.recordCheckpoint(record);
  return { id: record.id, dir: record.dir, dependencies: record.dependencies };
}

// What the trajectory had in progress on a host that ended without finishing it.
// A call it left without a result is answered by its tool result when the trajectory next activates.
function priorWork(store: Store, trajectory: Trajectory, hostId: string, inferenceEnd = "no response recorded") {
  return [
    ...store
      .openInferences(trajectory.id, hostId)
      .map((inference) => `inference ${inference.id} dispatched ${inference.created_at} (${inferenceEnd})`),
    ...store
      .openMonitors(trajectory.id, hostId)
      .map(
        (command) =>
          `command ${command.id} ${JSON.stringify(command.command)} (monitor) ${command.state === "queued" ? "was queued; never started" : "was running; not restored"}`,
      ),
  ];
}

// The interruption fact of each trajectory the host left work open for, as [trajectory id, fact].
export function interruptions(store: Store, hostId: string, how: string, inferenceEnd?: string) {
  const host = store.host(hostId);
  return store.trajectories().flatMap((trajectory): [string, string][] => {
    const work = priorWork(store, trajectory, hostId, inferenceEnd);
    const fact = `Interruption: host ${host.hostname} (host id ${hostId}, pid ${host.pid}, state directory ${host.state_dir}) stopped ${how}.`;
    return work.length ? [[trajectory.id, `${fact}\nInterrupted or unknown prior work: ${work.join("; ")}.`]] : [];
  });
}

// A host that never recorded its stop ended without a deliberate shutdown. Its processes are ended first; then
// each trajectory it left work open for gets the interruption as a fact, recorded with its stop; nothing is rerun.
export async function recoverCrashedHosts(store: Store, crashed: string[]) {
  for (const id of crashed) {
    await endMarked(HOST_MARKER, id);
    store.transaction(() => {
      for (const [trajectory, fact] of interruptions(store, id, "without a deliberate shutdown"))
        store.addFact(trajectory, fact, { kind: "interruption" });
      store.markHostStopped(id, "crash");
    });
  }
}

// Installs a checkpoint into an empty state directory; a host started on that directory continues from it.
// Each task directory is recreated at stateDir/tasks/<id>, and every trajectory gets the host change as a fact.
export function restoreCheckpoint(
  checkpointDir: string,
  stateDir: string,
  cwd: string,
  options?: { underProfileLock: true },
) {
  mkdirSync(stateDir, { recursive: true });
  const reserved = /^(installation\.json|profile-owner\.db(?:-journal|-shm|-wal)?)$/;
  if (readdirSync(stateDir).some((entry) => !options?.underProfileLock || !reserved.test(entry)))
    throw new Refusal(`Restore needs an empty state directory; ${stateDir} is not empty.`);
  if (!statSync(cwd).isDirectory()) throw new Refusal(`${cwd} is not a directory.`);
  // Never expose a partially restored copy to crash recovery (including the source host's PID).
  const path = join(stateDir, ".restore.db");
  const { checkpoint, dependencies, tasks, bases } = restoreDatabase(checkpointDir, path, cwd, join(stateDir, "tasks"));
  for (const task of tasks)
    cpSync(join(checkpointDir, "tasks", String(task.id)), task.dir, { recursive: true, verbatimSymlinks: true });
  const resolved = resolvedHere(dependencies, tasks);
  const store = openStore(path);
  let outcomes;
  try {
    const source = store.checkpointSource(checkpoint);
    const unresolved = resolved.map(
      (d) =>
        `task ${d.task} ${d.path} -> ${d.target} (${d.reason} at the checkpoint; ${d.resolves_here ? "resolves" : "does not resolve"} here)`,
    );
    const summary = `Task directories: ${tasks.map((task) => `task ${task.id} at ${task.dir} (${readdirSync(task.dir).length} entries), was ${task.source}`).join("; ") || "none"}.`;
    const repository = bases.some((base) => base.mode === "destination") ? repositoryFact(source, cwd) : undefined;
    outcomes = bases.map((base) => {
      const trajectory = store.trajectoryById(base.id)!;
      const error = store.bases.error(trajectory);
      const work = priorWork(store, trajectory, source.host_id);
      const facts = [
        `Host change: restored from checkpoint ${source.id}, taken ${source.created_at} on host ${source.hostname} (host id ${source.host_id}, state directory ${source.state_dir}).`,
        `Now on host ${hostname()}, state directory ${stateDir}.`,
        `Working directory: ${base.target} (${error ?? "verified to exist"}); at the checkpoint it was ${base.source}.`,
        `Restore directory policy: ${base.mode}.`,
        ...(repository ? [repository] : []),
        summary,
        `Unresolved dependencies: ${unresolved.join("; ") || "none"}.`,
        ...(work.length ? [`Interrupted or unknown prior work: ${work.join("; ")}.`] : []),
      ];
      store.addFact(trajectory.id, facts.join("\n"), { kind: "interruption" });
      return { ...base, error: error ?? null };
    });
  } finally {
    store.close();
  }
  linkSync(path, join(stateDir, "workspace.db"));
  unlinkSync(path);
  return { checkpoint, tasks, dependencies: resolved, bases: outcomes };
}

function repositoryFact(source: { revision: string | null; dirty: number | null }, cwd: string) {
  const revision = revisionOf(cwd);
  const dirty = uncommittedChanges(cwd);
  const changes = (changed: boolean | null) => (changed ? " with uncommitted changes" : "");
  const comparison =
    source.revision !== revision
      ? "different"
      : source.dirty || dirty
        ? "same commit; uncommitted changes are not in the checkpoint, so working files can differ"
        : "same";
  return `Repository revision: ${source.revision ?? "not a Git checkout"}${changes(source.dirty === 1)} at the checkpoint, ${revision ?? "not a Git checkout"}${changes(dirty)} here (${comparison}).`;
}

// Each dependency with whether its link resolves in the task's current directory.
const resolvedHere = (dependencies: Dependency[], tasks: { id: number; dir: string }[]) =>
  dependencies.map((dependency) => {
    const dir = tasks.find((task) => task.id === dependency.task)?.dir;
    return { ...dependency, resolves_here: dir !== undefined && existsSync(join(dir, dependency.path)) };
  });
