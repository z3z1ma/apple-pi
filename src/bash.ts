import { Type, type Static } from "typebox";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, defineTool, truncateTail } from "@earendil-works/pi-coding-agent";
import type { Admission } from "./admission.ts";
import { runCommand, TRAJECTORY_MARKER, type RunEnd } from "./shell.ts";
import type { Store, Trajectory } from "./store.ts";

export const DEFAULT_LOAD = 1;

export const bashParameters = Type.Object({
  command: Type.String({ description: "Shell command to execute with bash -c in the working directory." }),
  timeout: Type.Optional(Type.Number({ description: "Kill the command after this many seconds. No default timeout." })),
  background: Type.Optional(
    Type.Boolean({
      description:
        "Return at once with the command's id instead of waiting for its result. The command keeps running while you are idle. When it ends, its exit status and output arrive at your next inference boundary as a host fact, after its stdout lines; that fact does not wake you.",
    }),
  ),
  steer_lines: Type.Optional(
    Type.Boolean({
      description:
        "Only with background: deliver each stdout line to you at your next inference boundary as \"Host: Command <id> stdout: <line>\", waking you if you are idle. Stderr and the exit status are never delivered as lines.",
    }),
  ),
  load: Type.Optional(
    Type.Number({
      minimum: 0,
      maximum: 10,
      description: `Expected host pressure from 0 to 10, fractions allowed; default ${DEFAULT_LOAD}. Every launch reserves this much of one host-wide Bash budget, waits without inference until it fits, and releases it when the command ends or is cancelled.`,
    }),
  ),
  expect: Type.Optional(
    Type.Union([Type.Literal("success"), Type.Literal("failure")], {
      description:
        "Expected outcome: success is exit code 0, failure is any other exit code. If the actual exit differs, the entry holding the result is recorded as a fork point in commands.fork_entry_id.",
    }),
  ),
});

type BashParams = Static<typeof bashParameters>;

// What a bash tool result says about its command, beside the text the model reads. stdout and stderr are the
// shown tails of each stream.
export interface BashDetails {
  command: number;
  state: RunEnd["state"] | "running" | "background";
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

// What the bash tool needs from the trajectory that calls it.
export interface Caller {
  trajectory: Trajectory;
  groups: Set<number>;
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
  dir,
  deliver,
  env,
  changed,
}: {
  store: Store;
  hostId: string;
  admission: Admission;
  dir: string;
  deliver: (trajectory: Trajectory) => Promise<void>;
  env: (trajectory: string) => NodeJS.ProcessEnv;
  changed: () => void;
}) {
  const active = new Map<number, { trajectoryId: string; controller: AbortController; ran: Promise<unknown> }>();

  async function run(caller: Caller, id: number, paths: { stdout: string; stderr: string }, params: BashParams, signal: AbortSignal, onOutput: (stdout: StreamTail, stderr: StreamTail) => void) {
    const stdout = streamTail();
    const stderr = streamTail();
    let partialLine = "";
    const steerLine = (line: string) => {
      store.acceptMessage(
        { send_id: null, sender_id: caller.trajectory.id, task_id: null, kind: "watcher", body: line, is_request: false, responder_id: null, answers: null, command_id: id },
        [{ trajectory_id: caller.trajectory.id, reason: "to", wake: true }],
      );
      deliver(caller.trajectory).catch(() => {});
    };

    let end: RunEnd = { state: "cancelled", exitCode: null };
    try {
      const release = await admission.reserve(params.load ?? DEFAULT_LOAD, signal);
      try {
        store.startCommand(id);
        changed();
        end = await runCommand(params.command, {
          cwd: caller.trajectory.cwd,
          env: { ...env(caller.trajectory.name), [TRAJECTORY_MARKER]: caller.trajectory.id },
          stdoutPath: paths.stdout,
          stderrPath: paths.stderr,
          signal,
          timeout: params.timeout,
          groups: caller.groups,
          onStart: (pgid) => store.setCommandPgid(id, pgid),
          onStdout: (text) => {
            stdout.add(text);
            if (params.steer_lines) {
              const lines = (partialLine + text).split("\n");
              partialLine = lines.pop()!;
              for (; partialLine.length >= DEFAULT_MAX_BYTES; partialLine = partialLine.slice(DEFAULT_MAX_BYTES)) lines.push(partialLine.slice(0, DEFAULT_MAX_BYTES));
              lines.forEach(steerLine);
            }
            onOutput(stdout, stderr);
          },
          onStderr: (text) => {
            stderr.add(text);
            onOutput(stdout, stderr);
          },
        });
        if (partialLine) steerLine(partialLine);
      } finally {
        release();
      }
    } catch (error) {
      if ((error as Error).message !== "aborted") throw error;
    }
    const mismatch = end.state === "exited" && params.expect ? (end.exitCode === 0) !== (params.expect === "success") : null;
    store.endCommand(id, end.state, end.exitCode, mismatch);
    changed();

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
    // A background command's result reaches its trajectory as a fact at its next inference boundary, after its stdout
    // lines. The fact opens with its outcome, which names the command.
    if (params.background) store.addFact(caller.trajectory.id, [status + expectation, ...output].join("\n\n"), { command: id });
    return { end, text };
  }

  function launch(caller: Caller, id: number, paths: { stdout: string; stderr: string }, params: BashParams, onOutput: (stdout: StreamTail, stderr: StreamTail) => void) {
    const controller = new AbortController();
    const ran = run(caller, id, paths, params, controller.signal, onOutput).finally(() => active.delete(id));
    active.set(id, { trajectoryId: caller.trajectory.id, controller, ran });
    return { controller, ran };
  }

  function tool(caller: Caller) {
    return defineTool({
      name: "bash",
      label: "bash",
      description:
        `Execute a bash command. Returns stdout and stderr separately with the exit code; each stream is truncated to its last ${DEFAULT_MAX_LINES} lines or ${DEFAULT_MAX_BYTES / 1024}KB, and the full streams are saved to files. ` +
        "Every launch is a row in the commands table, with the id given in the result. Once running, its pgid is its process group, which `kill -- -<pgid>` ends. A queued launch has no pgid yet.",
      parameters: bashParameters,
      execute: async (callId, params, signal, onUpdate) => {
        if (params.steer_lines && !params.background) throw new Error("steer_lines needs background.");
        const { id, ...paths } = store.addCommand({
          trajectory_id: caller.trajectory.id,
          host_id: hostId,
          call_id: callId,
          command: params.command,
          background: params.background ?? false,
          steer_lines: params.steer_lines ?? false,
          load: params.load ?? DEFAULT_LOAD,
          expect: params.expect ?? null,
          dir,
        });
        if (params.background) {
          launch(caller, id, paths, params, () => {}).ran.catch(() => {});
          const text = `Command ${id} is in the background. Its stdout goes to ${paths.stdout} and its stderr to ${paths.stderr}.`;
          const details: BashDetails = { command: id, state: "background", exitCode: null, stdout: "", stderr: "" };
          return { content: [{ type: "text", text }], details };
        }

        let shown = { stdout: "", stderr: "" };
        const { controller, ran } = launch(caller, id, paths, params, (stdout, stderr) => {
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
    command.controller.abort("by the human");
  }

  // Cancels the commands and resolves once each has ended; the reason ends the text "Command <id> was cancelled".
  async function cancelWhere(owned: (trajectoryId: string) => boolean, reason: string) {
    const commands = [...active.values()].filter((command) => owned(command.trajectoryId));
    for (const command of commands) command.controller.abort(reason);
    await Promise.allSettled(commands.map((command) => command.ran));
  }

  const cancelOwned = (trajectoryId: string, reason: string) => cancelWhere((owner) => owner === trajectoryId, reason);
  const cancelAll = (reason: string) => cancelWhere(() => true, reason);

  return { tool, cancel, cancelOwned, cancelAll };
}
