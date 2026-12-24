import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { Type, type Static } from "typebox";
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  defineTool,
  truncateTail,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { Admission } from "./admission.ts";
import { coerce } from "./operations.ts";
import type { createTerminals } from "./pty.ts";
import { killGroup, runCommand, TRAJECTORY_MARKER, type RunEnd } from "./shell.ts";
import type { Store, Trajectory } from "./store.ts";

export const DEFAULT_LOAD = 1;
const HUMAN_CANCEL = "by the human";
// Fixed window from the first notification, not a debounce that could starve continuous output.
const MONITOR_BATCH_MS = 3000;

const timeout = Type.Optional(Type.Number({ description: "Seconds before the command is killed. No default." }));
const load = (description: string) => Type.Optional(Type.Number({ minimum: 0, description }));
const commandLoad = load(
  `Units of the host's Bash budget, shown in the host line, that the command holds while it runs; default ${DEFAULT_LOAD}. A heavy command can hold more, so fewer commands run beside it. It waits for room at no cost to you.`,
);
const strict = { additionalProperties: false };

const bashParameters = Type.Object(
  {
    command: Type.String(),
    timeout,
    load: commandLoad,
    expect: Type.Optional(
      Type.Enum(["success", "failure"], {
        description:
          "What you predict, success (exit 0) or failure, recorded before the command runs. On a mismatch the result says so and its entry is recorded as a point to fork from.",
      }),
    ),
  },
  strict,
);

const monitorParameters = Type.Object(
  {
    command: Type.String(),
    wake: Type.Optional(
      Type.Enum(["exit", "event", "lines"], {
        description:
          'Default exit: wake only on completion. Event: also wake on complete stdout JSON lines with a nonempty string "event" field (at most 50KB each). Lines: also notify on every stdout line. Notifications are batched over 3 seconds or until command completion.',
      }),
    ),
    timeout,
    load: load(
      `Units of the host's Bash budget it holds while it runs; default ${DEFAULT_LOAD}. It waits for room at no cost to you.`,
    ),
  },
  strict,
);

const terminalParameters = Type.Object(
  {
    id: Type.Optional(Type.String({ description: "A terminal ID." })),
    input: Type.Optional(Type.String({ description: "Typed as is: \\n is Enter, \\u0003 Ctrl-C." })),
  },
  strict,
);

export type TerminalParams = Static<typeof terminalParameters>;
type Launch = Static<typeof bashParameters> & {
  background?: boolean;
  steer_lines?: boolean;
  wake?: Static<typeof monitorParameters>["wake"];
  cwd?: string;
  args?: string[];
  input?: string;
  env?: Record<string, string>;
};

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
  let shown: ReturnType<typeof truncateTail> | undefined;
  const tail = { text: "", lines: 1, dropped: false };
  return Object.assign(tail, {
    shown: () => (shown ??= truncateTail(tail.text)),
    add(chunk: string) {
      shown = undefined;
      for (let i = chunk.indexOf("\n"); i !== -1; i = chunk.indexOf("\n", i + 1)) tail.lines++;
      tail.text += chunk;
      if (tail.text.length > 2 * DEFAULT_MAX_BYTES) {
        tail.text = tail.text.slice(-DEFAULT_MAX_BYTES);
        tail.dropped = true;
      }
    },
  });
}

type StreamTail = ReturnType<typeof streamTail>;

function structuredEvent(line: string) {
  // Ordinary logs are not events. Avoid throwing a parser exception per line.
  if (!/^[ \t\r]*\{/.test(line) || Buffer.byteLength(line) > DEFAULT_MAX_BYTES) return undefined;
  try {
    const parsed: unknown = JSON.parse(line);
    if (
      parsed &&
      typeof parsed === "object" &&
      "event" in parsed &&
      typeof parsed.event === "string" &&
      parsed.event.trim()
    ) {
      return JSON.stringify(parsed);
    }
  } catch {
    // Raw logs need not be valid JSON and are retained independently.
  }
  return undefined;
}

// Each event must be a complete newline-terminated JSON object. Discard oversized lines as a whole, not
// just their prefix: a valid JSON suffix inside a log line must not be mistaken for an event.
function eventReader(emit: (lines: string[]) => void) {
  let partial = "";
  let oversized = false;
  return (chunk: string) => {
    const pieces = chunk.split("\n");
    const events: string[] = [];
    for (const [i, piece] of pieces.entries()) {
      if (partial.length + piece.length > DEFAULT_MAX_BYTES) oversized = true;
      if (!oversized) partial += piece;
      if (i === pieces.length - 1) break;
      const event = oversized ? undefined : structuredEvent(partial);
      if (event !== undefined) events.push(event);
      partial = "";
      oversized = false;
    }
    emit(events);
  };
}

function streamSection(name: string, tail: StreamTail, path: string) {
  if (!tail.text) return [];
  const shown = tail.shown();
  const note =
    shown.truncated || tail.dropped
      ? `\n[showing the last ${shown.outputLines} of ${tail.lines} lines; the full ${name} is in ${path}]`
      : "";
  return [`${name}:\n${shown.content}${note}`];
}

function commandOutput(
  params: Launch,
  pid: number | undefined,
  paths: { stdout: string; stderr: string },
  stdout: StreamTail,
  stderr: StreamTail,
) {
  return params.background && pid !== undefined && !params.steer_lines
    ? [`Stdout: ${paths.stdout}\nStderr: ${paths.stderr}`]
    : [
        ...(params.steer_lines ? [] : streamSection("stdout", stdout, paths.stdout)),
        ...streamSection("stderr", stderr, paths.stderr),
      ];
}

function shownOutput(stdout: StreamTail, stderr: StreamTail) {
  return { stdout: stdout.shown().content, stderr: stderr.shown().content };
}

// Coalesce before truncating and sending SDK updates. Show the first chunk immediately;
// a pending preview reads the latest tails even when a burst ends in silence.
function outputPreview(show: (stdout: StreamTail, stderr: StreamTail) => void) {
  let next = 0;
  let timer: NodeJS.Timeout | undefined;
  function publish(stdout: StreamTail, stderr: StreamTail) {
    timer = undefined;
    next = performance.now() + 33;
    show(stdout, stderr);
  }
  return {
    onOutput(stdout: StreamTail, stderr: StreamTail) {
      if (timer) return;
      const wait = next - performance.now();
      if (wait <= 0) publish(stdout, stderr);
      else timer = setTimeout(publish, wait, stdout, stderr);
    },
    cancel: () => clearTimeout(timer),
  };
}

async function withAdmission(
  admission: Admission,
  load: number,
  signal: AbortSignal,
  execute: () => Promise<void>,
): Promise<RunEnd | undefined> {
  const { total } = admission.reading();
  if (total > 0 && load > total)
    return {
      state: "failed",
      exitCode: null,
      error: `was refused: its load ${load} is more than the host's whole Bash budget of ${total}`,
    };
  try {
    const release = await admission.reserve(load, signal);
    try {
      await execute();
    } finally {
      release();
    }
  } catch (error) {
    if ((error as Error).message !== "aborted") throw error;
  }
  return undefined;
}

function commandStatus(name: string, end: RunEnd, timeout: number | undefined, signal: AbortSignal) {
  switch (end.state) {
    case "exited":
      return `${name} exited with code ${end.exitCode}.`;
    case "timed_out":
      return `${name} timed out after ${timeout} seconds and was killed.`;
    case "failed":
      return `${name} ${end.error}.`;
    case "cancelled":
      return `${name} was cancelled ${signal.reason}.`;
  }
}

function expectationMismatch(end: RunEnd, expect: Launch["expect"]) {
  return end.state === "exited" && expect ? (end.exitCode === 0) !== (expect === "success") : null;
}

function reportMonitor(params: Launch, pid: number | undefined, signal: AbortSignal) {
  return params.background && pid !== undefined && (!signal.aborted || signal.reason === HUMAN_CANCEL);
}

function expectationText(id: number, expect: Launch["expect"], mismatch: boolean | null) {
  if (mismatch === null) return "";
  const prediction = ` It was expected to ${expect === "success" ? "succeed" : "fail"}`;
  return mismatch
    ? `${prediction}: the entry holding this result is recorded as a fork point (commands.fork_entry_id of command ${id}).`
    : `${prediction}.`;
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
  const active = new Map<
    number,
    { generation: string; trajectoryId: string; controller: AbortController; ran: Promise<unknown> }
  >();
  const outputDir = (trajectory: Trajectory) => join(root, trajectory.id, "commands");

  type Hooks = { onOutput?: (stdout: StreamTail, stderr: StreamTail) => void; onStart?: (pid: number) => void };

  async function run(
    trajectory: Trajectory,
    id: number,
    paths: { stdout: string; stderr: string },
    params: Launch,
    signal: AbortSignal,
    hooks: Hooks,
  ) {
    const stdout = streamTail();
    const stderr = streamTail();
    let partialLine = "";
    let pid: number | undefined;
    let pending: string[] = [];
    let batchTimer: ReturnType<typeof setTimeout> | undefined;
    // Keep individual durable watcher records, but publish a whole batch atomically so a select or
    // inference cannot observe just the first line of a burst. The raw logs are unaffected.
    const flush = () => {
      clearTimeout(batchTimer);
      batchTimer = undefined;
      const lines = pending;
      pending = [];
      if (!lines.length) return false;
      store.transaction(() => {
        for (const line of lines)
          store.acceptMessage(
            {
              send_id: null,
              sender_id: trajectory.id,
              task_id: null,
              kind: "watcher",
              body: line,
              is_request: false,
              responder_id: null,
              answers: null,
              command_id: id,
            },
            [{ trajectory_id: trajectory.id, reason: "to", wake: !signal.aborted }],
          );
      });
      return true;
    };
    const steer = (lines: string[]) => {
      if (!lines.length) return;
      for (const line of lines) pending.push(line);
      batchTimer ??= setTimeout(() => {
        if (flush()) {
          deliver(trajectory).catch(() => {});
          changed();
        }
      }, MONITOR_BATCH_MS);
    };
    const readEvents = params.wake === "event" ? eventReader(steer) : undefined;

    let end: RunEnd = { state: "cancelled", exitCode: null };
    async function execute() {
      store.startCommand(id);
      changed();
      // A queued Bash command can outlive the directory checked at admission.
      const error = params.cwd === undefined && store.bases.error(trajectory);
      if (error) {
        end = { state: "failed", exitCode: null, error: `could not start: ${error}` };
        return;
      }
      end = await runCommand(params.command, {
        cwd: params.cwd ?? trajectory.cwd,
        ...(params.args === undefined ? {} : { args: params.args }),
        ...(params.input === undefined ? {} : { input: params.input }),
        env: { ...env(trajectory.name), ...params.env, [TRAJECTORY_MARKER]: trajectory.id },
        stdoutPath: paths.stdout,
        stderrPath: paths.stderr,
        signal,
        ...(params.timeout === undefined ? {} : { timeout: params.timeout }),
        onStart: (pgid) => {
          pid = pgid;
          store.setCommandPgid(id, pgid);
          hooks.onStart?.(pgid);
        },
        onStdout: (text) => {
          if (!params.background && !params.steer_lines) stdout.add(text);
          if (params.steer_lines) {
            const lines = (partialLine + text).split("\n");
            partialLine = lines.pop()!;
            for (; partialLine.length >= DEFAULT_MAX_BYTES; partialLine = partialLine.slice(DEFAULT_MAX_BYTES))
              lines.push(partialLine.slice(0, DEFAULT_MAX_BYTES));
            steer(lines);
          }
          readEvents?.(text);
          hooks.onOutput?.(stdout, stderr);
        },
        onStderr: (text) => {
          if (!params.background || params.steer_lines) stderr.add(text);
          hooks.onOutput?.(stdout, stderr);
        },
      });
      if (partialLine) steer([partialLine]);
      if (params.background && pid !== undefined) killGroup(pid);
    }

    const refused = await withAdmission(admission, params.load ?? DEFAULT_LOAD, signal, execute);
    if (refused) end = refused;
    const mismatch = expectationMismatch(end, params.expect);
    const name = params.background && pid !== undefined ? `Process ${pid}` : `Command ${id}`;
    const status = commandStatus(name, end, params.timeout, signal);
    const expectation = expectationText(id, params.expect, mismatch);
    const output = commandOutput(params, pid, paths, stdout, stderr);
    const text = [...output, status + expectation].join("\n\n");
    // A monitor that ran reports its end to its trajectory as a waking fact, after its notifications, unless a stop
    // ended it: the stop's own fact names it. One that never ran ends its call with the result.
    const report = reportMonitor(params, pid, signal);
    const notified = store.transaction(() => {
      const notified = flush();
      store.endCommand(id, end.state, end.exitCode, mismatch);
      if (report)
        store.addFact(trajectory.id, [status + expectation, ...output].join("\n\n"), { command: id, wake: true });
      return notified;
    });
    if (report || notified) deliver(trajectory).catch(() => {});
    changed();
    return { end, text, shown: shownOutput(stdout, stderr) };
  }

  function launch(
    trajectory: Trajectory,
    id: number,
    paths: { stdout: string; stderr: string },
    params: Launch,
    hooks: Hooks = {},
  ) {
    const controller = new AbortController();
    const ran = run(trajectory, id, paths, params, controller.signal, hooks).finally(() => active.delete(id));
    active.set(id, { generation: randomUUID(), trajectoryId: trajectory.id, controller, ran });
    return { controller, ran };
  }

  const add = (trajectory: Trajectory, callId: string, params: Launch) =>
    store.addCommand({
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

  const result = (text: string, details: BashDetails, isError = false) => ({
    content: [{ type: "text" as const, text }],
    details,
    isError,
  });

  function tools(trajectory: Trajectory) {
    const bash = defineTool({
      name: "bash",
      label: "bash",
      description: `Run a command with bash -c in your working directory, stdin closed, and wait for it to end. Returns stdout and stderr, each cut to its last ${DEFAULT_MAX_LINES} lines or ${DEFAULT_MAX_BYTES / 1024}KB with the whole stream in a file named in the result, and the exit code.`,
      parameters: bashParameters,
      prepareArguments: (args) => coerce(bashParameters, args),
      execute: async (callId, params, signal, onUpdate) => {
        const { id, ...paths } = add(trajectory, callId, params);
        const preview = outputPreview((stdout, stderr) => {
          const live = commandOutput(params, undefined, paths, stdout, stderr).join("\n\n");
          onUpdate?.({
            content: [{ type: "text", text: live }],
            details: { command: id, state: "running", exitCode: null, ...shownOutput(stdout, stderr) },
          });
        });
        const { controller, ran } = launch(trajectory, id, paths, params, onUpdate ? preview : {});
        signal?.addEventListener("abort", () => controller.abort("because its call was aborted"), { once: true });
        const { end, text, shown } = await ran.finally(preview.cancel);
        return result(
          text,
          { command: id, state: end.state, exitCode: end.exitCode, ...shown },
          end.state !== "exited" || end.exitCode !== 0,
        );
      },
    });

    const monitor = defineTool({
      name: "monitor",
      label: "monitor",
      description:
        "Start a command with bash -c in your working directory, stdin closed, and return with its process ID when it starts. By default only its end wakes you, with its exit status and log paths. With wake:event, complete stdout JSON lines with an event name also reach you; with wake:lines every stdout line does, as a Host: Process <pid> stdout: <line> fact. Notifications wake you in batches after 3 seconds or on completion. Both raw streams always go to files. `kill <pid>` ends it. Its commands row is identified by command ID (also in its log paths); pgid is the pid.",
      parameters: monitorParameters,
      prepareArguments: (args) => coerce(monitorParameters, args),
      execute: async (callId, params, signal) => {
        const launched = { ...params, background: true, steer_lines: params.wake === "lines" };
        const { id, ...paths } = add(trajectory, callId, launched);
        const started = Promise.withResolvers<number>();
        const { controller, ran } = launch(trajectory, id, paths, launched, { onStart: started.resolve });
        const abort = () => controller.abort("because its call was aborted");
        signal?.addEventListener("abort", abort, { once: true });
        const pid = await Promise.race([started.promise, ran.then(() => null)]);
        signal?.removeEventListener("abort", abort);
        const details: BashDetails = { command: id, state: "background", exitCode: null, stdout: "", stderr: "" };
        if (pid === null) {
          const { end, text } = await ran;
          return result(text, { ...details, state: end.state }, true);
        }
        ran.catch(() => {});
        return result(
          `Process ${pid} runs. Its stdout goes to ${paths.stdout} and its stderr to ${paths.stderr}.${params.wake === "lines" ? "" : ` Command ${id}; wake:${params.wake ?? "exit"}.`}`,
          details,
        );
      },
    });

    const terminal = defineTool({
      name: "terminal",
      label: "terminal",
      description:
        "A bash terminal (PTY) the host owns, for a program that needs a terminal or a human at the keys. Without `id` it opens one; `input` is typed into it. Returns at once with the screen, its process ID and the file its output is appended to. A human can take it over; what happens while they hold it never reaches you. `kill <pid>` ends it.",
      parameters: terminalParameters,
      prepareArguments: (args) => coerce(terminalParameters, args),
      execute: async (_callId, params, signal) => {
        if (!params.id) store.bases.checkedPath(trajectory);
        return {
          content: [{ type: "text", text: await terminalCall(trajectory.name, params, trajectory.cwd, signal) }],
          details: {},
        };
      },
    });

    return [bash, monitor, terminal] as ToolDefinition[];
  }

  const generation = (id: number) => active.get(id)?.generation;

  function cancel(id: number, expected: string) {
    // Compare and abort the same controller without yielding, even if this view's row gets reused.
    const command = active.get(id);
    if (!command || command.generation !== expected || command.controller.signal.aborted) {
      changed(); // Refresh a stale snapshot; ordinary view starts and exits don't broadcast.
      return false;
    }
    command.controller.abort(HUMAN_CANCEL);
    return true;
  }

  // Stops the trajectory's commands and resolves with their ids once each has ended; the reason ends the text
  // "Command <id> was cancelled" of a foreground command's result.
  async function cancelOwned(trajectoryId: string, reason: string) {
    const owned = [...active].filter(([, command]) => command.trajectoryId === trajectoryId);
    for (const [, command] of owned) command.controller.abort(reason);
    await Promise.allSettled(owned.map(([, command]) => command.ran));
    return owned.map(([id]) => id);
  }

  // Task cancellation uses immutable command IDs, not the trajectory's other work.
  async function cancelIds(ids: number[], reason: string) {
    const selected = ids.flatMap((id) => {
      const command = active.get(id);
      return command ? [command] : [];
    });
    for (const command of selected) command.controller.abort(reason);
    await Promise.allSettled(selected.map((command) => command.ran));
  }

  const owns = (trajectoryId: string) => [...active.values()].some((command) => command.trajectoryId === trajectoryId);

  // A view's command: run as the trajectory like its own Bash, in cwd with args as $1, $2…, on the one commands row of its
  // view source (key), which each run resets. Only the page that shows the view reads it, so it holds no Bash budget and
  // is no host change; Stop ends it like the trajectory's other commands.
  async function view(
    trajectory: Trajectory,
    key: string,
    { command, args, cwd }: { command: string; args: string[]; cwd: string },
    signal: AbortSignal,
    onStdout?: (text: string) => void,
  ) {
    const { id, ...paths } = store.viewCommand({
      trajectory_id: trajectory.id,
      host_id: hostId,
      call_id: key,
      command,
      args,
      dir: outputDir(trajectory),
    });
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
    active.set(id, { generation: randomUUID(), trajectoryId: trajectory.id, controller, ran });
    const end = await ran;
    signal.removeEventListener("abort", abort);
    store.endCommand(id, end.state, end.exitCode, null);
    if (controller.signal.reason === HUMAN_CANCEL) changed();
    return { end, ...paths };
  }

  // A program an agent made, run as its owner like the owner's own Bash, with the Bash budget's default load: an
  // operation's call, its input on stdin, or a service, whose stdout lines reach the owner in legacy line-steering mode. Its record is a commands row; Stop ends it like the owner's other commands.
  function script(
    trajectory: Trajectory,
    run: { callId: string; command: string; cwd: string; input?: string; env?: Record<string, string>; steer: boolean },
    signal: AbortSignal,
  ) {
    const launched = {
      command: run.command,
      cwd: run.cwd,
      ...(run.input === undefined ? {} : { input: run.input }),
      ...(run.env === undefined ? {} : { env: run.env }),
      steer_lines: run.steer,
    };
    const { id, ...paths } = add(trajectory, run.callId, launched);
    const { controller, ran } = launch(trajectory, id, paths, launched);
    signal.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
    return { id, ...paths, ran };
  }

  return { tools, generation, cancel, cancelIds, cancelOwned, owns, view, script };
}
