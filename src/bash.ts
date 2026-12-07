import { join } from "node:path";
import { Type, type Static } from "typebox";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, defineTool, truncateTail } from "@earendil-works/pi-coding-agent";
import type { Admission } from "./admission.ts";
import { coerce } from "./operations.ts";
import type { createTerminals } from "./pty.ts";
import { runCommand, TRAJECTORY_MARKER, type RunEnd } from "./shell.ts";
import type { Store, Trajectory } from "./store.ts";

export const DEFAULT_LOAD = 1;
const HUMAN_CANCEL = "by the human";

const bashParameters = Type.Object({
  command: Type.String(),
  timeout: Type.Optional(Type.Number({ description: "Seconds before the command is killed, background or not. No default." })),
  background: Type.Optional(
    Type.Boolean({ description: "Return at once with the command's id. Its exit code and output arrive as a host fact and wake you if idle." }),
  ),
  steer_lines: Type.Optional(
    Type.Boolean({ description: 'With background: each stdout line arrives at your next inference as "Host: Command <id> stdout: <line>" and wakes you if idle.' }),
  ),
  load: Type.Optional(
    Type.Number({
      minimum: 0,
      maximum: 10,
      description: `Share of the host-wide Bash budget it holds; default ${DEFAULT_LOAD}. A launch waits for room without inference.`,
    }),
  ),
  expect: Type.Optional(Type.Enum(["success", "failure"], { description: "Expected outcome; a mismatch is recorded as a fork point." })),
  terminal: Type.Optional(
    Type.String({
      description:
        '"new" opens a host-owned bash PTY that a human can watch and take over; a terminal ID addresses a live one. `command` is typed as is: \\n is Enter, \\u0003 Ctrl-C, empty sends nothing.',
    }),
  ),
  foreground: Type.Optional(Type.Number({ description: "Foreground process group you last saw; needed to type into an existing terminal." })),
  wait: Type.Optional(Type.Number({ description: "Seconds to collect output; without it the call returns at once with the current screen." })),
  hangup: Type.Optional(Type.Boolean({ description: "End the terminal and kill its processes." })),
  release: Type.Optional(Type.Boolean({ description: "Give up control of the terminal." })),
  private_step: Type.Optional(Type.String({ description: "Ask the human to do this step privately; you never see its input or output." })),
});

export type BashParams = Static<typeof bashParameters>;
type Launch = BashParams & { cwd?: string; args?: string[]; input?: string; env?: Record<string, string> };

// What a bash tool result says about its command, beside the text the model reads. stdout and stderr are the
// shown tails of each stream.
export interface BashDetails {
  command: number;
  state: RunEnd["state"] | "running" | "background";
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

// The end of a stream, enough for the truncated view the model sees, and the stream's line count.
// The whole stream is only in its file.
function streamTail() {
  const tail = { text: "", lines: 1, dropped: false };
  return Object.assign(tail, {
    add(chunk: string) {
      tail.lines += chunk.split("\n").length - 1;
      tail.text += chunk;
      if (tail.text.length > 2 * DEFAULT_MAX_BYTES) {
        tail.text = tail.text.slice(-DEFAULT_MAX_BYTES);
        tail.dropped = true;
      }
    },
  });
}

type StreamTail = ReturnType<typeof streamTail>;

function streamSection(name: string, tail: StreamTail, path: string) {
  if (!tail.text) return [];
  const shown = truncateTail(tail.text);
  const note = shown.truncated || tail.dropped ? `\n[showing the last ${shown.outputLines} of ${tail.lines} lines; the full ${name} is in ${path}]` : "";
  return [`${name}:\n${shown.content}${note}`];
}

export function createCommands({
  store,
  hostId,
  admission,
  root,
  deliver,
  env,
  changed,
  terminalCall,
}: {
  store: Store;
  hostId: string;
  admission: Admission;
  root: string;
  deliver: (trajectory: Trajectory) => Promise<void>;
  env: (trajectory: string) => NodeJS.ProcessEnv;
  changed: () => void;
  terminalCall: ReturnType<typeof createTerminals>["agentCall"];
}) {
  const active = new Map<number, { trajectoryId: string; controller: AbortController; ran: Promise<unknown> }>();
  const outputDir = (trajectory: Trajectory) => join(root, trajectory.id, "commands");

  async function run(trajectory: Trajectory, id: number, paths: { stdout: string; stderr: string }, params: Launch, signal: AbortSignal, onOutput: (stdout: StreamTail, stderr: StreamTail) => void) {
    const stdout = streamTail();
    const stderr = streamTail();
    let partialLine = "";
    const steer = (lines: string[]) => {
      if (!lines.length) return;
      store.transaction(() => {
        for (const line of lines)
          store.acceptMessage(
            { send_id: null, sender_id: trajectory.id, task_id: null, kind: "watcher", body: line, is_request: false, responder_id: null, answers: null, command_id: id },
            [{ trajectory_id: trajectory.id, reason: "to", wake: !signal.aborted }],
          );
      });
      deliver(trajectory).catch(() => {});
    };

    let end: RunEnd = { state: "cancelled", exitCode: null };
    try {
      const release = await admission.reserve(params.load ?? DEFAULT_LOAD, signal);
      try {
        store.startCommand(id);
        changed();
        end = await runCommand(params.command, {
          cwd: params.cwd ?? trajectory.cwd,
          args: params.args,
          input: params.input,
          env: { ...env(trajectory.name), ...params.env, [TRAJECTORY_MARKER]: trajectory.id },
          stdoutPath: paths.stdout,
          stderrPath: paths.stderr,
          signal,
          timeout: params.timeout,
          onStart: (pgid) => store.setCommandPgid(id, pgid),
          onStdout: (text) => {
            stdout.add(text);
            if (params.steer_lines) {
              const lines = (partialLine + text).split("\n");
              partialLine = lines.pop()!;
              for (; partialLine.length >= DEFAULT_MAX_BYTES; partialLine = partialLine.slice(DEFAULT_MAX_BYTES)) lines.push(partialLine.slice(0, DEFAULT_MAX_BYTES));
              steer(lines);
            }
            onOutput(stdout, stderr);
          },
          onStderr: (text) => {
            stderr.add(text);
            onOutput(stdout, stderr);
          },
        });
        if (partialLine) steer([partialLine]);
      } finally {
        release();
      }
    } catch (error) {
      if ((error as Error).message !== "aborted") throw error;
    }
    const mismatch = end.state === "exited" && params.expect ? (end.exitCode === 0) !== (params.expect === "success") : null;
    const status =
      end.state === "exited"
        ? `Command ${id} exited with code ${end.exitCode}.`
        : end.state === "timed_out"
          ? `Command ${id} timed out after ${params.timeout} seconds and was killed.`
          : end.state === "failed"
            ? `Command ${id} ${end.error}.`
            : `Command ${id} was cancelled ${signal.reason}.`;
    const expectation =
      mismatch === null
        ? ""
        : mismatch
          ? ` It was expected to ${params.expect === "success" ? "succeed" : "fail"}: the entry holding this result is recorded as a fork point (commands.fork_entry_id of command ${id}).`
          : ` It was expected to ${params.expect === "success" ? "succeed" : "fail"}.`;
    const output = [...(params.steer_lines ? [] : streamSection("stdout", stdout, paths.stdout)), ...streamSection("stderr", stderr, paths.stderr)];
    const text = [...output, status + expectation].join("\n\n");
    // A background command's result reaches its trajectory as a waking fact, after its stdout lines, unless a stop
    // ended it: the stop's own fact names it. The fact opens with its outcome, which names the command.
    const report = params.background && (!signal.aborted || signal.reason === HUMAN_CANCEL);
    store.transaction(() => {
      store.endCommand(id, end.state, end.exitCode, mismatch);
      if (report) store.addFact(trajectory.id, [status + expectation, ...output].join("\n\n"), { command: id, wake: true });
    });
    if (report) deliver(trajectory).catch(() => {});
    changed();
    return { end, text };
  }

  function launch(trajectory: Trajectory, id: number, paths: { stdout: string; stderr: string }, params: Launch, onOutput: (stdout: StreamTail, stderr: StreamTail) => void) {
    const controller = new AbortController();
    const ran = run(trajectory, id, paths, params, controller.signal, onOutput).finally(() => active.delete(id));
    active.set(id, { trajectoryId: trajectory.id, controller, ran });
    return { controller, ran };
  }

  function tool(trajectory: Trajectory) {
    return defineTool({
      name: "bash",
      label: "bash",
      description:
        `Run a command with bash -c in your working directory, stdin closed. Returns stdout and stderr, each cut to its last ${DEFAULT_MAX_LINES} lines or ${DEFAULT_MAX_BYTES / 1024}KB with the whole stream in a file named in the result, and the exit code. ` +
        "Each launch is a row in the commands table; `kill -- -<pgid>` ends a running one.",
      parameters: bashParameters,
      prepareArguments: (args) => coerce(bashParameters, args),
      execute: async (callId, params, signal, onUpdate) => {
        if (params.terminal) return { content: [{ type: "text", text: await terminalCall(trajectory.name, params, trajectory.cwd, signal) }], details: {} };
        if (params.steer_lines && !params.background) throw new Error("steer_lines needs background.");
        const { id, ...paths } = store.addCommand({
          trajectory_id: trajectory.id,
          host_id: hostId,
          call_id: callId,
          command: params.command,
          background: params.background ?? false,
          steer_lines: params.steer_lines ?? false,
          load: params.load ?? DEFAULT_LOAD,
          expect: params.expect ?? null,
          dir: outputDir(trajectory),
        });
        if (params.background) {
          launch(trajectory, id, paths, params, () => {}).ran.catch(() => {});
          const text = `Command ${id} is in the background. Its stdout goes to ${paths.stdout} and its stderr to ${paths.stderr}.`;
          const details: BashDetails = { command: id, state: "background", exitCode: null, stdout: "", stderr: "" };
          return { content: [{ type: "text", text }], details };
        }

        let shown = { stdout: "", stderr: "" };
        const { controller, ran } = launch(trajectory, id, paths, params, (stdout, stderr) => {
          shown = { stdout: truncateTail(stdout.text).content, stderr: truncateTail(stderr.text).content };
          const live = [...streamSection("stdout", stdout, paths.stdout), ...streamSection("stderr", stderr, paths.stderr)].join("\n\n");
          const details: BashDetails = { command: id, state: "running", exitCode: null, ...shown };
          onUpdate?.({ content: [{ type: "text", text: live }], details });
        });
        signal?.addEventListener("abort", () => controller.abort("because its call was aborted"), { once: true });
        const { end, text } = await ran;
        const details: BashDetails = { command: id, state: end.state, exitCode: end.exitCode, ...shown };
        return { content: [{ type: "text", text }], details, isError: end.state !== "exited" || end.exitCode !== 0 };
      },
    });
  }

  function cancel(id: number) {
    const command = active.get(id);
    if (!command) throw new Error(`Command ${id} is not queued or running on this host.`);
    command.controller.abort(HUMAN_CANCEL);
  }

  // Stops the trajectory's commands and resolves with their ids once each has ended; the reason ends the text
  // "Command <id> was cancelled" of a foreground command's result.
  async function cancelOwned(trajectoryId: string, reason: string) {
    const owned = [...active].filter(([, command]) => command.trajectoryId === trajectoryId);
    for (const [, command] of owned) command.controller.abort(reason);
    await Promise.allSettled(owned.map(([, command]) => command.ran));
    return owned.map(([id]) => id);
  }

  const owns = (trajectoryId: string) => [...active.values()].some((command) => command.trajectoryId === trajectoryId);

  // A view's command: run as the trajectory like its own Bash, in cwd with args as $1, $2…, on the one commands row of its
  // view source (key), which each run resets. Only the page that shows the view reads it, so it holds no Bash budget and
  // is no host change; Stop ends it like the trajectory's other commands.
  async function view(trajectory: Trajectory, key: string, { command, args, cwd }: { command: string; args: string[]; cwd: string }, signal: AbortSignal, onStdout?: (text: string) => void) {
    const { id, ...paths } = store.viewCommand({ trajectory_id: trajectory.id, host_id: hostId, call_id: key, command, args, dir: outputDir(trajectory) });
    const controller = new AbortController();
    const abort = () => controller.abort(signal.reason);
    if (signal.aborted) abort();
    signal.addEventListener("abort", abort, { once: true });
    store.startCommand(id);
    const ran = runCommand(command, {
      cwd,
      args,
      env: { ...env(trajectory.name), [TRAJECTORY_MARKER]: trajectory.id },
      stdoutPath: paths.stdout,
      stderrPath: paths.stderr,
      signal: controller.signal,
      onStart: (pgid) => store.setCommandPgid(id, pgid),
      onStdout: onStdout ?? (() => {}),
      onStderr: () => {},
    }).finally(() => active.delete(id));
    active.set(id, { trajectoryId: trajectory.id, controller, ran });
    const end = await ran;
    signal.removeEventListener("abort", abort);
    store.endCommand(id, end.state, end.exitCode, null);
    return { end, ...paths };
  }

  // A program an agent made, run as its owner like the owner's own Bash, with the Bash budget's default load: an
  // operation's call, its input on stdin, or a service, whose stdout lines reach the owner as a steer_lines
  // command's do. Its record is a commands row; Stop ends it like the owner's other commands.
  function script(trajectory: Trajectory, run: { callId: string; command: string; cwd: string; input?: string; env?: Record<string, string>; steer: boolean }, signal: AbortSignal) {
    const { id, ...paths } = store.addCommand({ trajectory_id: trajectory.id, host_id: hostId, call_id: run.callId, command: run.command, background: false, steer_lines: run.steer, load: DEFAULT_LOAD, expect: null, dir: outputDir(trajectory) });
    const { controller, ran } = launch(trajectory, id, paths, { command: run.command, cwd: run.cwd, input: run.input, env: run.env, steer_lines: run.steer }, () => {});
    signal.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
    return { id, ...paths, ran };
  }

  return { tool, cancel, cancelOwned, owns, view, script };
}
