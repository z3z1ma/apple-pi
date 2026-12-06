import { execFile, spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { finished } from "node:stream/promises";
import { constants } from "node:os";

// Waits this long after the shell exits for pipes held by its background descendants to fall quiet.
const EXIT_OUTPUT_GRACE_MS = 100;

export function killGroup(pgid: number) {
  try {
    process.kill(-pgid, "SIGKILL");
  } catch {
    // The group has already exited.
  }
}

// When the process started, as ps reports it in a fixed locale and zone, or null if it does not exist.
export function startTime(pid: number) {
  return new Promise<string | null>((resolve) =>
    execFile("ps", ["-o", "lstart=", "-p", String(pid)], { env: { ...process.env, LC_ALL: "C", TZ: "UTC" } }, (error, stdout) => resolve(error ? null : stdout.trim())),
  );
}

// Kills a process group that a host which is no longer running owned. A group's ID is its leader's pid, so the
// group is still the recorded one only if that pid runs with the recorded start time. A group whose leader has
// exited cannot be told apart from an unrelated group that reused the ID, so it is left alone.
export async function killOrphanGroup(pgid: number, leaderStart: string) {
  if ((await startTime(pgid)) === leaderStart) killGroup(pgid);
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
  const child = spawn("bash", ["-c", command], { cwd: options.cwd, env: options.env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  const stdoutFile = createWriteStream(options.stdoutPath);
  const stderrFile = createWriteStream(options.stderrPath);
  const end = await new Promise<RunEnd>((resolve) => {
    const pgid = child.pid;
    if (pgid === undefined) return child.once("error", (error) => resolve({ state: "failed", exitCode: null, error: error.message }));
    groups.add(pgid);
    options.onStart(pgid);

    let timedOut = false;
    const kill = () => killGroup(pgid);
    const timer = timeout ? setTimeout(() => ((timedOut = true), kill()), timeout * 1000) : undefined;
    signal.addEventListener("abort", kill, { once: true });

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
  await Promise.all([finished(stdoutFile), finished(stderrFile)]);
  return end;
}
