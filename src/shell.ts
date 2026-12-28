import { execFile, spawn, spawnSync, type ChildProcess, type ChildProcessByStdio } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, createWriteStream, mkdirSync, openSync, type WriteStream } from "node:fs";
import { dirname, join } from "node:path";
import type { Socket } from "node:net";
import type { Writable } from "node:stream";
import { finished } from "node:stream/promises";
import { constants } from "node:os";

const execFileAsync = promisify(execFile);

// Prefer Git for Windows over System32's WSL launcher: a Linux guest cannot
// inherit a native PATH or the host-private browser launcher reliably.
function bashExecutable() {
  if (process.platform !== "win32") return "bash";
  for (const base of [
    process.env.ProgramFiles,
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Programs"),
  ]) {
    const file = base && join(base, "Git", "bin", "bash.exe");
    if (file && existsSync(file)) return file;
  }
  return "bash";
}

function killRunning(child: ChildProcess) {
  if (!child.pid) return;
  if (process.platform !== "win32") return killGroup(child.pid);
  if (child.exitCode !== null || child.signalCode !== null) return;
  // taskkill can walk only a live process tree, never a saved POSIX group ID.
  const root = process.env.SystemRoot;
  if (
    root &&
    spawnSync(join(root, "System32", "taskkill.exe"), ["/T", "/F", "/PID", String(child.pid)], {
      windowsHide: true,
      timeout: 5000,
    }).status === 0
  )
    return;
  child.kill("SIGKILL");
}

export function killGroup(pgid: number) {
  if (process.platform === "win32") return;
  try {
    process.kill(-pgid, "SIGKILL");
  } catch {
    // The group has already exited.
  }
}

// Environment entries every process the host starts carries: the host's id, for a Bash command its trajectory's
// id, and for a terminal's shell the terminal's id.
export const HOST_MARKER = "APPLE_PI_HOST";
export const TRAJECTORY_MARKER = "APPLE_PI_TRAJECTORY";
export const TERMINAL_MARKER = "APPLE_PI_TERMINAL";

// Share each process listing among stops ready in the same turn. A large branch
// otherwise launches a concurrent `ps eww -A` (and buffers every environment) per agent.
// Close the batch before starting ps: later arrivals must see a fresh snapshot.
const sweeps = new Map<string, { values: Set<string>; result: Promise<Set<string>> }>();
function sweep(name: string, value: string) {
  let batch = sweeps.get(name);
  if (!batch) {
    const values = new Set<string>();
    const result = new Promise<void>((ready) => setImmediate(ready)).then(() => {
      sweeps.delete(name);
      return endMatching(name, values);
    });
    batch = { values, result };
    sweeps.set(name, batch);
  }
  batch.values.add(value);
  return batch.result;
}

function signalMarked(pid: number, pgid: number) {
  if (pid === pgid) killGroup(pgid);
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // Already exited.
  }
}

async function endMatching(name: string, values: Set<string>) {
  const { stdout } = await execFileAsync("ps", ["eww", "-A", "-o", "pid=,pgid=,command="], { maxBuffer: Infinity });
  const entry = new RegExp(`\\s${name}=(\\S+)`, "g");
  const found = new Set<string>();
  for (const line of stdout.split("\n")) {
    if (!line.includes(name)) continue;
    const [pid, pgid] = line.trim().split(/\s+/, 2).map(Number);
    if (pid === undefined || pgid === undefined || pid === process.pid) continue;
    let matched = false;
    for (const match of line.matchAll(entry)) {
      const value = match[1]!;
      if (!values.has(value)) continue;
      found.add(value);
      matched = true;
    }
    if (matched) signalMarked(pid, pgid);
  }
  return found;
}

// Kill matching processes and their groups until none remain, including
// detached descendants. Each marker retries only while it was still present.
export async function endMarked(name: string, value: string) {
  // Windows lacks ps environment enumeration. Active commands are cancelled
  // separately; detached descendants cannot be safely rediscovered by PID.
  if (process.platform === "win32") return;
  while ((await sweep(name, value)).has(value)) {
    // Check again after signalling.
  }
}

export interface RunOptions {
  worker?: boolean;
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdoutPath: string;
  stderrPath: string;
  signal: AbortSignal;
  timeout?: number;
  // The positional parameters $1, $2… of the command.
  args?: string[];
  // Text written to its stdin, which is otherwise closed.
  input?: string;
  onStart: (pgid: number) => void;
  onStdout: (text: string) => void;
  onStderr: (text: string) => void;
}

export type RunEnd =
  | { state: "exited"; exitCode: number }
  | { state: "cancelled" | "timed_out"; exitCode: null }
  | { state: "failed"; exitCode: null; error: string };

// A background job can keep either pipe open after the shell exits. In that case
// queue a barrier behind the writes already received, without waiting for EOF.
function flushOutput(file: WriteStream) {
  if (file.writableEnded || file.destroyed) return finished(file);
  return new Promise<void>((resolve, reject) => {
    file.write("", (error) => (error ? reject(error) : resolve()));
  });
}

async function outputError(files: WriteStream[]): Promise<Error | undefined> {
  const results = await Promise.allSettled(files.map(flushOutput));
  let error: Error | undefined;
  for (const result of results) if (result.status === "rejected") error ??= result.reason;
  return error;
}

// A worker command must not outlive its invocation. A host crash closes fd 3
// even on macOS where ps hides the environment of system binaries from the
// marker sweep. A sibling in the same group holds its group ID live until it
// signals that group. Never signal a saved PID from a previous host.
// Exec preserves bash's stdin, positional arguments and exit status; close the
// lifeline in bash so neither the command nor its children can consume it.
const guard = `(read -r line <&3; kill -KILL "-$$") </dev/null >/dev/null 2>&1 &
exec "$@" 3<&-`;
function spawnCommand(command: string, options: RunOptions) {
  const guarded = options.worker && process.platform !== "win32";
  const args = ["-c", command, "bash", ...(options.args ?? [])];
  const stdin = options.input === undefined ? "ignore" : "pipe";
  const child = spawn(
    guarded ? "/bin/sh" : bashExecutable(),
    guarded ? ["-c", guard, "sh", bashExecutable(), ...args] : args,
    {
      cwd: options.cwd,
      env: options.env,
      detached: process.platform !== "win32",
      windowsHide: true,
      stdio: guarded ? [stdin, "pipe", "pipe", "pipe"] : [stdin, "pipe", "pipe"],
    },
  );
  const lifeline = child.stdio[3];
  if (lifeline) child.once("exit", () => lifeline.destroy());
  return child;
}

// Runs a command as its own process group with stdout and stderr kept apart, each also written to its file.
// The result ends when the shell exits. A job it left running (`cmd &`) keeps writing to the files until it
// closes the pipes, without keeping the host's event loop alive.
export async function runCommand(command: string, options: RunOptions): Promise<RunEnd> {
  const { signal, timeout } = options;
  if (signal.aborted) return { state: "cancelled", exitCode: null };
  const files: WriteStream[] = [];
  let stdoutFile: WriteStream;
  let stderrFile: WriteStream;
  let child: ChildProcessByStdio<Writable | null, Socket, Socket>;
  try {
    mkdirSync(dirname(options.stdoutPath), { recursive: true });
    stdoutFile = createWriteStream(options.stdoutPath, { fd: openSync(options.stdoutPath, "w") });
    files.push(stdoutFile);
    stderrFile = createWriteStream(options.stderrPath, { fd: openSync(options.stderrPath, "w") });
    files.push(stderrFile);
    child = spawnCommand(command, options) as typeof child;
    // A command that exits without reading its stdin closes the pipe; that is no error.
    child.stdin?.on("error", () => {}).end(options.input);
  } catch (error) {
    files.forEach((file) => file.destroy());
    return { state: "failed", exitCode: null, error: `could not start: ${(error as Error).message}` };
  }
  let writeError: Error | undefined;
  const end = await new Promise<RunEnd>((resolve) => {
    const pgid = child.pid;
    if (pgid === undefined) {
      files.forEach((file) => file.end());
      child.once("error", (error) =>
        resolve({ state: "failed", exitCode: null, error: `could not start: ${error.message}` }),
      );
      return;
    }
    options.onStart(pgid);

    let timedOut = false;
    const kill = () => killRunning(child);
    const timer = timeout ? setTimeout(() => ((timedOut = true), kill()), timeout * 1000) : undefined;
    signal.addEventListener("abort", kill, { once: true });
    for (const file of files) file.on("error", (error) => ((writeError ??= error), kill()));

    let exitCode: number | null = null;
    let exited = false;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", kill);
      child.stdout.unref();
      child.stderr.unref();
      if (signal.aborted) resolve({ state: "cancelled", exitCode: null });
      else if (timedOut) resolve({ state: "timed_out", exitCode: null });
      else resolve({ state: "exited", exitCode: exitCode! });
    };
    // Reading waits for a file that falls behind, except between the shell's exit and the result's end: what the
    // shell left in the pipes is read then, by the event loop's next poll.
    const stream = (from: Socket, file: WriteStream, onText: (text: string) => void) => {
      from.setEncoding("utf8");
      from.on("data", (text: string) => {
        if (!file.write(text) && (!exited || done)) {
          from.pause();
          file.once("drain", () => from.resume());
        }
        done || onText(text);
      });
      from.once("end", () => file.end());
    };
    stream(child.stdout, stdoutFile, options.onStdout);
    stream(child.stderr, stderrFile, options.onStderr);
    child.once("exit", (code, signalName) => {
      exitCode = code ?? 128 + (signalName ? constants.signals[signalName] : 0);
      exited = true;
      child.stdout.resume();
      child.stderr.resume();
      setImmediate(() => setImmediate(finish));
    });
    child.once("close", finish);
  });
  const fileError = await outputError(files);
  writeError ??= fileError;
  return writeError
    ? { state: "failed", exitCode: null, error: `failed writing its output: ${writeError.message}` }
    : end;
}
