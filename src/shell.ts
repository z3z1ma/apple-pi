import { execFile, spawn, type ChildProcessByStdio } from "node:child_process";
import { promisify } from "node:util";
import { createWriteStream, mkdirSync, openSync, type WriteStream } from "node:fs";
import { dirname } from "node:path";
import type { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import { constants } from "node:os";

// Waits this long after the shell exits for pipes held by its background descendants to fall quiet.
const EXIT_OUTPUT_GRACE_MS = 100;

const execFileAsync = promisify(execFile);

export function killGroup(pgid: number) {
  try {
    process.kill(-pgid, "SIGKILL");
  } catch {
    // The group has already exited.
  }
}

// Environment entries every process the host starts carries: the host's id, and for a Bash command its trajectory's id.
export const HOST_MARKER = "APPLE_PI_HOST";
export const TRAJECTORY_MARKER = "APPLE_PI_TRAJECTORY";

// Kills every process of this user whose environment holds name=value, and the process group of each such
// group leader, until none is left. Each process keeps the environment it inherited, so this finds work
// that left its process group, for example with setsid or a double fork.
export async function endMarked(name: string, value: string) {
  const entry = new RegExp(`\\s${name}=${value}(\\s|$)`);
  for (;;) {
    const { stdout } = await execFileAsync("ps", ["eww", "-A", "-o", "pid=,pgid=,command="], { maxBuffer: Infinity });
    const found = stdout
      .split("\n")
      .filter((line) => entry.test(line))
      .map((line) => line.trim().split(/\s+/, 2).map(Number))
      .filter(([pid]) => pid !== process.pid);
    if (!found.length) return;
    for (const [pid, pgid] of found) {
      if (pid === pgid) killGroup(pgid);
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Already exited.
      }
    }
  }
}

function groupAlive(pgid: number) {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch {
    return false;
  }
}

export interface RunOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdoutPath: string;
  stderrPath: string;
  signal: AbortSignal;
  timeout?: number;
  groups: Set<number>;
  onStart: (pgid: number) => void;
  onStdout: (text: string) => void;
  onStderr: (text: string) => void;
}

export type RunEnd = { state: "exited"; exitCode: number } | { state: "cancelled" | "timed_out"; exitCode: null } | { state: "failed"; exitCode: null; error: string };

// Runs a command as its own process group with stdout and stderr kept apart, each also written to its file.
// The group stays in `groups` after the shell exits while any member (for example `cmd &`) is alive, so
// stopping the owner can still kill it.
export async function runCommand(command: string, options: RunOptions): Promise<RunEnd> {
  const { signal, timeout, groups } = options;
  if (signal.aborted) return { state: "cancelled", exitCode: null };
  const files: WriteStream[] = [];
  let child: ChildProcessByStdio<null, Readable, Readable>;
  try {
    mkdirSync(dirname(options.stdoutPath), { recursive: true });
    for (const path of [options.stdoutPath, options.stderrPath]) files.push(createWriteStream(path, { fd: openSync(path, "w") }));
    child = spawn("bash", ["-c", command], { cwd: options.cwd, env: options.env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    files.forEach((file) => file.destroy());
    return { state: "failed", exitCode: null, error: `could not start: ${(error as Error).message}` };
  }
  const [stdoutFile, stderrFile] = files;
  const end = await new Promise<RunEnd>((resolve) => {
    const pgid = child.pid;
    if (pgid === undefined) return child.once("error", (error) => resolve({ state: "failed", exitCode: null, error: `could not start: ${error.message}` }));
    groups.add(pgid);
    options.onStart(pgid);

    let timedOut = false;
    const kill = () => killGroup(pgid);
    const timer = timeout ? setTimeout(() => ((timedOut = true), kill()), timeout * 1000) : undefined;
    signal.addEventListener("abort", kill, { once: true });
    for (const file of files) file.on("error", kill);

    let exitCode: number | null = null;
    let quiet: NodeJS.Timeout | undefined;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(quiet);
      clearTimeout(timer);
      signal.removeEventListener("abort", kill);
      child.stdout.destroy();
      child.stderr.destroy();
      if (!groupAlive(pgid)) groups.delete(pgid);
      if (signal.aborted) resolve({ state: "cancelled", exitCode: null });
      else if (timedOut) resolve({ state: "timed_out", exitCode: null });
      else resolve({ state: "exited", exitCode: exitCode! });
    };
    const armQuiet = () => {
      clearTimeout(quiet);
      quiet = setTimeout(finish, EXIT_OUTPUT_GRACE_MS);
    };
    const stream = (from: NodeJS.ReadableStream, file: NodeJS.WritableStream, onText: (text: string) => void) => {
      from.setEncoding("utf8");
      from.on("data", (text: string) => {
        file.write(text);
        onText(text);
        if (exitCode !== null) armQuiet();
      });
    };
    stream(child.stdout, stdoutFile, options.onStdout);
    stream(child.stderr, stderrFile, options.onStderr);
    child.once("exit", (code, signalName) => {
      exitCode = code ?? 128 + (signalName ? constants.signals[signalName] : 0);
      armQuiet();
    });
    child.once("close", finish);
  });
  stdoutFile.end();
  stderrFile.end();
  const failed = (await Promise.allSettled([finished(stdoutFile), finished(stderrFile)])).find((result) => result.status === "rejected");
  return failed ? { state: "failed", exitCode: null, error: `failed writing its output: ${failed.reason.message}` } : end;
}
