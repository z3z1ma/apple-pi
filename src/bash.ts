import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { Type, type Static } from "typebox";
import { DEFAULT_MAX_BYTES, defineTool, truncateTail } from "@earendil-works/pi-coding-agent";
import type { Admission } from "./admission.ts";
import { runCommand, startTime, type RunEnd } from "./shell.ts";
import type { Store, Trajectory } from "./store.ts";

export const DEFAULT_LOAD = 1;

export const bashParameters = Type.Object({
  command: Type.String({ description: "Shell command to execute with bash -c in the working directory." }),
  timeout: Type.Optional(Type.Number({ description: "Kill the command after this many seconds. No default timeout." })),
  background: Type.Optional(
    Type.Boolean({
      description:
        "Return at once with the command's id instead of waiting for its result. The command keeps running while you are idle. When it ends, its exit status and output arrive as a note that does not wake you.",
    }),
  ),
  steer_lines: Type.Optional(
    Type.Boolean({
      description:
        "Only with background: deliver each stdout line to you as a watcher message at your next inference boundary, waking you if you are idle. Stderr and the exit status are never delivered as lines.",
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

// What the bash tool needs from the trajectory that calls it.
export interface Caller {
  trajectory: Trajectory;
  groups: Set<number>;
  // Adds a note to the caller's history without waking it.
  report: (text: string, exitOfCommand: number) => Promise<void>;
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
  closed,
  env,
  changed,
}: {
  store: Store;
  hostId: string;
  admission: Admission;
  dir: string;
  deliver: (trajectory: Trajectory) => Promise<void>;
  closed: () => boolean;
  env: (trajectory: string) => NodeJS.ProcessEnv;
  changed: () => void;
}) {
  const active = new Map<number, { trajectoryId: string; controller: AbortController }>();

  async function run(caller: Caller, id: number, paths: { stdout: string; stderr: string }, params: BashParams, signal: AbortSignal, onOutput: (stdout: StreamTail, stderr: StreamTail) => void) {
    const stdout = streamTail();
    const stderr = streamTail();
    let partialLine = "";
    const steerLine = (line: string) => {
      if (closed()) return;
      store.acceptMessage(
        { send_id: null, sender_id: null, task_id: null, kind: "watcher", body: line, responder_id: null, answers: null, command_id: id },
        [{ trajectory_id: caller.trajectory.id, reason: "to", wake: true }],
      );
      deliver(caller.trajectory).catch(() => {});
    };

    let end: RunEnd = { state: "cancelled", exitCode: null };
    try {
      const release = await admission.reserve(params.load ?? DEFAULT_LOAD, signal);
      try {
        if (!closed()) {
          store.startCommand(id);
          changed();
        }
        end = await runCommand(params.command, {
          cwd: caller.trajectory.cwd,
          env: env(caller.trajectory.name),
          stdoutPath: paths.stdout,
          stderrPath: paths.stderr,
          signal,
          timeout: params.timeout,
          groups: caller.groups,
          onStart: (pgid) => {
            if (closed()) return;
            store.setCommandPgid(id, pgid);
            startTime(pgid).then((started) => closed() || store.setCommandLeaderStart(id, started));
          },
          onStdout: (text) => {
            stdout.add(text);
            if (params.steer_lines) {
              const lines = (partialLine + text).split("\n");
              partialLine = lines.pop()!;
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
    } finally {
      active.delete(id);
    }
    const mismatch = end.state === "exited" && params.expect ? (end.exitCode === 0) !== (params.expect === "success") : null;
    if (!closed()) {
      store.endCommand(id, end.state, end.exitCode, mismatch);
      changed();
    }

    const status =
      end.state === "exited"
        ? `Command ${id} exited with code ${end.exitCode}.`
        : end.state === "timed_out"
          ? `Command ${id} timed out after ${params.timeout} seconds and was killed.`
          : end.state === "failed"
            ? `Command ${id} could not start: ${end.error}.`
            : `Command ${id} aborted.`;
    const expectation =
      mismatch === null
        ? ""
        : mismatch
          ? ` It was expected to ${params.expect === "success" ? "succeed" : "fail"}: the entry holding this result is recorded as a fork point (commands.fork_entry_id of command ${id}).`
          : ` It was expected to ${params.expect === "success" ? "succeed" : "fail"}.`;
    const text = [...(params.steer_lines ? [] : streamSection("stdout", stdout, paths.stdout)), ...streamSection("stderr", stderr, paths.stderr), status + expectation].join("\n\n");
    return { end, text };
  }

  function tool(caller: Caller) {
    return defineTool({
      name: "bash",
      label: "bash",
      description:
        "Execute a bash command. Returns stdout and stderr separately with the exit code; each stream is truncated to its last 2000 lines or 50KB, and the full streams are saved to files. Every launch is a row in the commands table: its id is the command's handle, and its pgid, once running, is its process group, which `kill -- -<pgid>` ends.",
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
        mkdirSync(dirname(paths.stdout), { recursive: true });
        const controller = new AbortController();
        active.set(id, { trajectoryId: caller.trajectory.id, controller });

        if (params.background) {
          run(caller, id, paths, params, controller.signal, () => {})
            .then(({ text }) => (closed() ? undefined : caller.report(text, id)))
            .catch(() => {});
          const text = `Command ${id} is in the background. Its stdout goes to ${paths.stdout} and its stderr to ${paths.stderr}.`;
          return { content: [{ type: "text", text }], details: {} };
        }

        signal?.addEventListener("abort", () => controller.abort(), { once: true });
        const { end, text } = await run(caller, id, paths, params, controller.signal, (stdout, stderr) => {
          const live = [...streamSection("stdout", stdout, paths.stdout), ...streamSection("stderr", stderr, paths.stderr)].join("\n\n");
          onUpdate?.({ content: [{ type: "text", text: live }], details: {} });
        });
        if (end.state !== "exited" || end.exitCode !== 0) throw new Error(text);
        return { content: [{ type: "text", text }], details: {} };
      },
    });
  }

  function cancel(id: number) {
    const command = active.get(id);
    if (!command) throw new Error(`Command ${id} is not queued or running on this host.`);
    command.controller.abort();
  }

  function cancelOwned(trajectoryId: string) {
    for (const command of active.values()) if (command.trajectoryId === trajectoryId) command.controller.abort();
  }

  function cancelAll() {
    for (const command of active.values()) command.controller.abort();
  }

  return { tool, cancel, cancelOwned, cancelAll };
}
