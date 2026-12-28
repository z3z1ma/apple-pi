import { directoryIdentity } from "./base-directory.ts";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { createWriteStream, mkdirSync, type WriteStream } from "node:fs";
import { join } from "node:path";
import { killMacPty, spawnPty, type HostPty } from "./pty-adapter.ts";
import headless from "@xterm/headless";
import { SerializeAddon } from "@xterm/addon-serialize";
import type { Admission } from "./admission.ts";
import { DEFAULT_LOAD, type TerminalParams } from "./bash.ts";
import { endMarked, TERMINAL_MARKER } from "./shell.ts";
import type { Store } from "./store.ts";
import type { TerminalInfo, ViewerEvent } from "./browser-contract.ts";
export type { TerminalInfo, ViewerEvent } from "./browser-contract.ts";

// A human controller is one browser view; its view ID is known only to that view and never stored or broadcast.
type Controller = { human: string } | { trajectory: string } | null;

interface Viewer {
  view: string | null;
  send: (event: ViewerEvent) => void;
  ready: boolean;
}

type App = { key: string; owner: string; cwd: string; check: () => Promise<void> };
type AppCall = { id?: string; input?: string | undefined; cwd?: string | undefined; close?: boolean | undefined };

interface Terminal {
  app?: string;
  id: string;
  cwd: string;
  openedBy: string;
  // The foreground program as ps names it, refreshed when the terminal's process changes and when control moves.
  foreground: string;
  commandLine: string;
  openedAt: string;
  process: string | undefined;
  probe: { timer: NodeJS.Timeout; again: boolean } | undefined;
  pty: HostPty;
  screen: headless.Terminal;
  pending: Set<() => void>;
  serializer: SerializeAddon;
  // Public output, appended in the directory of the agent that opened the terminal or first called it.
  output: { path: string; file: WriteStream } | null;
  controller: Controller;
  // The trajectory that held control before a human took it, and when; giving control back returns it there.
  previous: string | null;
  taken: string;
  ending: string | null;
  viewers: Set<Viewer>;
  exited: Promise<number>;
  prompted: Promise<void>;
}

const exec = promisify(execFile);
async function ps(field: string, pid: string) {
  const { stdout } = await exec("ps", ["-o", `${field}=`, "-p", pid], { timeout: 2000 });
  return stdout.trim();
}

function cancelProbe(t: Terminal) {
  clearTimeout(t.probe?.timer);
  t.probe = undefined;
}

const label = (controller: Controller) =>
  !controller ? null : "human" in controller ? "human" : controller.trajectory;
const held = (t: Terminal) => !!t.controller && "human" in t.controller;

export function createTerminals({
  store,
  host,
  cwd: hostCwd,
  root,
  reserve,
  changed,
  env,
  hostEnv,
  stopping,
}: {
  store: Store;
  host: { id: string; hostname: string };
  cwd: string;
  root: string;
  reserve: Admission["reserve"];
  changed: () => void;
  env: (trajectory: string) => NodeJS.ProcessEnv;
  hostEnv: NodeJS.ProcessEnv;
  stopping: () => boolean;
}) {
  const live = new Map<string, Terminal>();

  const info = (t: Terminal): TerminalInfo => ({
    id: t.id,
    host: host.hostname,
    host_id: host.id,
    cwd: t.cwd,
    opened_by: t.openedBy,
    opened_at: t.openedAt,
    controller: label(t.controller),
    returns_to: t.previous && held(t) ? { name: t.previous, since: t.taken } : null,
    private: held(t),
    foreground: t.foreground,
    command_line: t.commandLine,
    load: DEFAULT_LOAD,
    cols: t.pty.cols,
    rows: t.pty.rows,
  });

  // Control changes take their snapshot synchronously. Invalidate any public
  // output probe, including one still awaiting ps, before crossing the boundary.
  function refreshForeground(t: Terminal) {
    cancelProbe(t);
    t.process = t.pty.process;
    try {
      const pgid = execFileSync("ps", ["-o", "tpgid=", "-p", String(t.pty.pid)], { encoding: "utf8" }).trim();
      t.foreground = execFileSync("ps", ["-o", "comm=", "-p", pgid], { encoding: "utf8" }).trim();
      t.commandLine = execFileSync("ps", ["-o", "args=", "-p", pgid], { encoding: "utf8" }).trim();
    } catch {
      // The shell or the group's leader has exited.
    }
  }

  // A burst of PTY fragments should never launch a pair of blocking ps processes
  // per fragment. Sample only after public output, at most one probe at a time.
  function scheduleProbe(t: Terminal) {
    if (t.probe) {
      t.probe.again = true;
      return;
    }
    const timer = setTimeout(async () => {
      const probe = t.probe!;
      probe.again = false;
      try {
        await sampleForeground(t, probe);
      } finally {
        if (t.probe === probe) {
          t.probe = undefined;
          if (probe.again) scheduleProbe(t);
        }
      }
    }, 200);
    t.probe = { timer, again: false };
  }

  async function sampleForeground(t: Terminal, probe: NonNullable<Terminal["probe"]>) {
    try {
      const hint = t.pty.process;
      if (hint !== undefined && hint === t.process) return;
      const group = await ps("tpgid", String(t.pty.pid));
      if (t.probe !== probe) return;
      const foreground = await ps("comm", group);
      if (t.probe !== probe || (hint === undefined && foreground === t.foreground)) return;
      const commandLine = await ps("args", group);
      if (t.probe !== probe) return;
      Object.assign(t, { process: hint, foreground, commandLine });
    } catch {
      // The shell or its foreground process may already have exited.
      return;
    }
    publish(t);
  }

  const isView = (t: Terminal, view: string | null) =>
    view !== null && held(t) && (t.controller as { human: string }).human === view;
  const isTrajectory = (t: Terminal, name: string) =>
    !!t.controller && "trajectory" in t.controller && t.controller.trajectory === name;

  function event(t: Terminal, actor: string, name: string, note: string | null = null) {
    store.addTerminalEvent({ terminal_id: t.id, actor, event: name, note });
  }

  function publish(t: Terminal) {
    store.setTerminal(t.id, label(t.controller), held(t) ? "private" : "live");
    const terminal = info(t);
    for (const viewer of t.viewers)
      if (viewer.ready) viewer.send({ type: "state", terminal, you: isView(t, viewer.view) });
    changed();
  }

  // Waits until every byte written to the screen so far has been parsed.
  const flushed = (t: Terminal) =>
    new Promise<void>((resolve) => {
      t.pending.add(resolve);
      t.screen.write("", () => {
        t.pending.delete(resolve);
        resolve();
      });
    });

  // A handoff or exit may discard queued writes, including their callbacks.
  function disposeScreen(t: Terminal) {
    t.screen.dispose();
    for (const finish of t.pending) finish();
    t.pending.clear();
  }

  function newScreen(t: Terminal) {
    if (t.screen) disposeScreen(t);
    t.screen = new headless.Terminal({ cols: t.pty.cols, rows: t.pty.rows, allowProposedApi: true });
    t.serializer = new SerializeAddon();
    t.screen.loadAddon(t.serializer);
  }

  // What a view is shown when it attaches or gains control: while a human holds the terminal, only that view sees the screen.
  const screenFor = (t: Terminal, view: string | null) => (held(t) && !isView(t, view) ? "" : t.serializer.serialize());

  function setOutput(t: Terminal, trajectory: string) {
    const path = join(root, store.requireTrajectory(trajectory).id, "terminals", t.id);
    mkdirSync(join(path, ".."), { recursive: true });
    t.output = { path, file: createWriteStream(path, { flags: "a" }) };
  }

  // A live terminal holds one unit of the Bash budget until it exits; typing and extra views reserve nothing more.
  async function open(by: NonNullable<Controller>, cwd: string, signal?: AbortSignal, app?: App) {
    const identity = directoryIdentity(cwd);
    const release = await reserve(DEFAULT_LOAD, signal);
    // Admission may have waited behind another command. A moved folder or
    // retargeted symlink must not send an already requested PTY elsewhere.
    const id = randomUUID();
    let pty: HostPty;
    try {
      if (app) await app.check();
      if (directoryIdentity(cwd) !== identity) throw new Error(`Directory changed: ${cwd}. No terminal was opened.`);
      if (stopping()) {
        throw new Error("The host is stopping; no terminal was opened.");
      }
      // An interactive bash ignores SIGTERM; the non-interactive one above it makes `kill <pid>` end the terminal.
      pty = spawnPty("bash", ["--noprofile", "--norc", "-c", "bash --noprofile --norc; exit $?"], {
        cwd,
        cols: 80,
        rows: 24,
        env: {
          ...("trajectory" in by ? env(by.trajectory) : hostEnv),
          [TERMINAL_MARKER]: id,
          TERM: "xterm-256color",
          HISTFILE: "",
        },
      });
    } catch (error) {
      release();
      throw error;
    }
    const t = {
      id,
      cwd,
      // Before exec on Linux, pty.process can still identify the parent Node binary.
      foreground: "bash",
      commandLine: "bash",
      openedAt: new Date().toISOString(),
      process: pty.process,
      pty,
      output: null,
      controller: by,
      previous: null,
      ending: null,
      viewers: new Set(),
      pending: new Set(),
    } as unknown as Terminal;
    t.openedBy = label(by)!;
    newScreen(t);
    if (app) t.app = app.key;
    else if ("trajectory" in by) setOutput(t, by.trajectory);
    t.prompted = new Promise((resolve) => {
      const first = pty.onData(() => (first.dispose(), resolve()));
    });
    pty.onData((data) => {
      t.screen.write(data);
      for (const viewer of t.viewers)
        if (viewer.ready && (!held(t) || isView(t, viewer.view))) viewer.send({ type: "data", data });
      if (held(t)) return;
      t.output?.file.write(data);
      scheduleProbe(t);
    });
    t.exited = new Promise((resolve) =>
      pty.onExit(({ exitCode, signal }) => {
        const code = signal ? 128 + signal : exitCode;
        cancelProbe(t);
        live.delete(id);
        release();
        t.output?.file.end();
        store.endTerminal(id, t.ending ?? (signal ? `killed by signal ${signal}` : "exited"), code);
        const reason = `Terminal ${id} ${t.ending ?? "exited"}; its shell exited with code ${code}.`;
        t.viewers.forEach((viewer) => viewer.send({ type: "gone", reason }));
        disposeScreen(t);
        changed();
        endMarked(TERMINAL_MARKER, id).finally(() => resolve(code));
      }),
    );
    live.set(id, t);
    store.addTerminal({ id, host_id: host.id, cwd, opened_by: t.openedBy });
    event(t, t.openedBy, "opened", `bash in ${cwd}`);
    changed();
    return t;
  }

  function liveTerminal(id: string) {
    const t = live.get(id);
    if (t) return t;
    const row = store.terminal(id);
    if (!row) throw new Error(`No terminal ${id} exists.`);
    if (row.host_id !== host.id)
      throw new Error(
        `Terminal ${id} belonged to host ${row.hostname} (${row.host_id}), not this host (${host.id}); it is not live and no other terminal answers to its ID.`,
      );
    throw new Error(
      `Terminal ${id} is not live (${row.state} at ${row.ended_at}, exit code ${row.exit_code}); no other terminal answers to its ID.`,
    );
  }

  async function hangup(t: Terminal, reason: string) {
    t.ending = reason;
    if (process.platform === "win32") t.pty.kill();
    if (process.platform === "darwin") {
      const { stdout } = await exec("/bin/ps", ["-A", "-o", "pid=,ppid=,pgid="], { timeout: 2000 });
      if (live.has(t.id)) killMacPty(t.pty.pid, stdout);
    }
    await endMarked(TERMINAL_MARKER, t.id);
    return t.exited;
  }

  function claimForInput(t: Terminal, caller: string) {
    if (t.controller && !isTrajectory(t, caller))
      throw new Error(
        `Terminal ${t.id} is controlled by ${label(t.controller)}; nothing was sent. Only the controller can type.`,
      );
    if (!t.controller) {
      t.controller = { trajectory: caller };
      event(t, caller, "took control");
      publish(t);
    }
  }

  function screenLines(t: Terminal) {
    const buffer = t.screen.buffer.active;
    const lines = Array.from(
      { length: t.pty.rows },
      (_, row) => buffer.getLine(buffer.baseY + row)?.translateToString(true) ?? "",
    );
    while (lines.length && !lines.at(-1)) lines.pop();
    return lines.join("\n");
  }

  function checkPublic(t: Terminal) {
    if (held(t)) throw new Error(`The human holds terminal ${t.id}; wait until they give it back.`);
  }

  async function describeScreen(t: Terminal, head: string) {
    if (live.has(t.id)) await flushed(t);
    if (!live.has(t.id))
      return `${head}\nThe terminal's shell exited with code ${await t.exited}; the terminal is gone.`;
    checkPublic(t);
    const buffer = t.screen.buffer.active;
    return [
      head,
      `Cursor: row ${buffer.cursorY + 1}, column ${buffer.cursorX + 1} of ${t.pty.rows}x${t.pty.cols}.`,
      `Screen:\n${screenLines(t)}`,
    ].join("\n");
  }

  async function agentCall(caller: string, params: TerminalParams, cwd: string, signal?: AbortSignal) {
    const t = params.id === undefined ? await open({ trajectory: caller }, cwd, signal) : liveTerminal(params.id);
    if (held(t))
      throw new Error(
        `The human holds terminal ${t.id}; nothing was sent, and you see nothing of it until they give it back.`,
      );
    if (!t.output) setOutput(t, caller);
    const input = (params.input ?? "").replaceAll("\n", "\r");
    if (input && params.id !== undefined) claimForInput(t, caller);
    if (params.id === undefined) await Promise.race([t.prompted, t.exited]);
    checkPublic(t);
    if (input && live.has(t.id)) t.pty.write(input);
    return describeScreen(t, describeTerminal(t, input));
  }

  async function appCall(app: App, params: AppCall, signal: AbortSignal) {
    const t = params.id
      ? liveTerminal(params.id)
      : await open({ trajectory: app.owner }, params.cwd ?? app.cwd, signal, app);
    if (t.app !== app.key) throw new Error("This terminal belongs to another app or revision.");
    if (!params.id) await Promise.race([t.prompted, t.exited]);
    const snapshot = (closed: boolean) => ({
      id: t.id,
      cols: t.pty.cols,
      rows: t.pty.rows,
      closed,
      screen: closed ? "" : screenLines(t),
    });
    if (!live.has(t.id)) return snapshot(true);
    if (!isTrajectory(t, app.owner) || t.ending) throw new Error(`Terminal ${t.id} is not under the app's control.`);
    if (params.close) {
      await hangup(t, "closed by its app");
      return snapshot(true);
    }
    if (params.input) t.pty.write(params.input.replaceAll("\n", "\r"));
    await flushed(t);
    checkPublic(t);
    return snapshot(!live.has(t.id));
  }

  function describeTerminal(t: Terminal, input: string) {
    return `Terminal ${t.id} on host ${host.hostname}, process ${t.pty.pid}, in ${t.cwd}; its output is appended to ${t.output!.path}. Control: ${label(t.controller) ?? "nobody"}.${input ? ` Typed ${Buffer.byteLength(input)} bytes.` : ""}`;
  }

  function attach(id: string, view: string | null, send: (event: ViewerEvent) => void) {
    const t = liveTerminal(id);
    const viewer: Viewer = { view, send, ready: false };
    t.viewers.add(viewer);
    flushed(t).then(() => {
      if (!live.has(t.id) || !t.viewers.has(viewer)) return;
      viewer.ready = true;
      send({ type: "state", terminal: info(t), you: isView(t, view) });
      send({ type: "reset", screen: screenFor(t, view) });
    });
    return () => t.viewers.delete(viewer);
  }

  function requireControl(t: Terminal, view: string) {
    if (!isView(t, view)) throw new Error(`This view does not control terminal ${t.id}; take control first.`);
  }

  async function takeControl(t: Terminal, view: string) {
    if (t.controller && "trajectory" in t.controller)
      [t.previous, t.taken] = [t.controller.trajectory, new Date().toISOString()];
    if (!held(t)) refreshForeground(t);
    t.controller = { human: view };
    event(t, "human", "took control");
    publish(t);
    await flushed(t);
    if (!live.has(t.id)) return;
    for (const viewer of t.viewers)
      if (viewer.ready && viewer.view !== null && viewer.view === view)
        viewer.send({ type: "reset", screen: screenFor(t, view) });
  }

  // What the screen showed while the human held the terminal is dropped; agents and other views see only what follows.
  function releaseControl(t: Terminal, view: string) {
    requireControl(t, view);
    t.controller = t.previous ? { trajectory: t.previous } : null;
    t.previous = null;
    refreshForeground(t);
    newScreen(t);
    event(t, "human", "released control", t.controller ? `to ${label(t.controller)}` : null);
    for (const viewer of t.viewers) if (viewer.ready) viewer.send({ type: "reset", screen: "" });
    publish(t);
  }

  async function humanAction(
    id: string,
    view: string,
    action: string,
    body: { data?: string; cols?: number; rows?: number },
  ) {
    const t = liveTerminal(id);
    switch (action) {
      case "input":
        requireControl(t, view);
        t.pty.write(body.data ?? "");
        return;
      case "resize":
        requireControl(t, view);
        t.pty.resize(body.cols!, body.rows!);
        t.screen.resize(body.cols!, body.rows!);
        return publish(t);
      case "take":
        return takeControl(t, view);
      case "release":
        return releaseControl(t, view);
      case "hangup":
        event(t, "human", "hangup");
        await hangup(t, "hung up by the human");
        return;
      default:
        throw new Error(`Unknown terminal action ${action}.`);
    }
  }

  store.endForeignTerminals(host.id);

  // A terminal's recorded facts and control events, live or ended; never its bytes.
  function record(id: string) {
    const row = store.terminal(id);
    if (!row) throw Object.assign(new Error(`No terminal ${id} exists.`), { status: 404 });
    return { terminal: row, events: store.terminalEvents(id) };
  }

  return {
    list: () => [...live.values()].map(info),
    record,
    openForHuman: async (view: string, cwd = hostCwd) => (await open({ human: view }, cwd)).id,
    attach,
    humanAction,
    appCall,
    agentCall,
    stop: () => Promise.all([...live.values()].map((t) => hangup(t, "ended with its host"))),
  };
}
