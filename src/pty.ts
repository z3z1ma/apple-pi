import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { spawn, type IPty } from "node-pty";
import headless from "@xterm/headless";
import { SerializeAddon } from "@xterm/addon-serialize";
import { truncateTail } from "@earendil-works/pi-coding-agent";
import type { Admission } from "./admission.ts";
import { DEFAULT_LOAD, type TerminalParams } from "./bash.ts";
import { endMarked, TERMINAL_MARKER } from "./shell.ts";
import type { Store, Trajectory } from "./store.ts";

// A human controller is one browser view; its view ID is known only to that view and never stored or broadcast.
type Controller = { human: string } | { trajectory: string } | null;

export type ViewerEvent =
  | { type: "state"; terminal: TerminalInfo; you: boolean }
  | { type: "reset"; screen: string }
  | { type: "data"; data: string }
  | { type: "gone"; reason: string };

interface Viewer {
  view: string;
  send: (event: ViewerEvent) => void;
  ready: boolean;
}

interface Terminal {
  id: string;
  cwd: string;
  openedBy: string;
  load: number;
  // The foreground program as ps names it, refreshed when public output shows the terminal's process changed and when
  // the human takes control or starts or ends a private step.
  foreground: string;
  commandLine: string;
  openedAt: string;
  process: string;
  pty: IPty;
  screen: headless.Terminal;
  serializer: SerializeAddon;
  controller: Controller;
  // The trajectory that held control before a human took it, and when; releasing gives control back to it.
  previous: string | null;
  taken: string;
  private: boolean;
  request: { by: string; reason: string; at: string } | null;
  ending: string | null;
  viewers: Set<Viewer>;
  observers: Set<(data: string) => void>;
  exited: Promise<number>;
  prompted: Promise<void>;
}

export type TerminalInfo = ReturnType<ReturnType<typeof createTerminals>["list"]>[number];

const label = (controller: Controller) => (!controller ? null : "human" in controller ? "human" : controller.trajectory);

const stripControls = (text: string) =>
  text.replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-_]|\r/g, "");

export function createTerminals({
  store,
  host,
  cwd: hostCwd,
  reserve,
  changed,
  share,
  deliver,
  env,
  hostEnv,
  stopping,
}: {
  store: Store;
  host: { id: string; hostname: string };
  cwd: string;
  reserve: Admission["reserve"];
  changed: () => void;
  share: (trajectory: string, text: string) => Promise<unknown>;
  deliver: (trajectory: Trajectory) => Promise<void>;
  env: (trajectory: string) => NodeJS.ProcessEnv;
  hostEnv: NodeJS.ProcessEnv;
  stopping: () => boolean;
}) {
  const live = new Map<string, Terminal>();

  const info = (t: Terminal) => ({
    id: t.id,
    host: host.hostname,
    host_id: host.id,
    cwd: t.cwd,
    opened_by: t.openedBy,
    opened_at: t.openedAt,
    controller: label(t.controller),
    returns_to: t.previous && t.controller && "human" in t.controller ? { name: t.previous, since: t.taken } : null,
    private: t.private,
    private_requested: t.request,
    foreground: t.foreground,
    command_line: t.commandLine,
    load: t.load,
    cols: t.pty.cols,
    rows: t.pty.rows,
  });

  function foreground(t: Terminal) {
    try {
      const pgid = Number(execFileSync("ps", ["-o", "tpgid=", "-p", String(t.pty.pid)], { encoding: "utf8" }).trim());
      let command = "unknown";
      let args = "unknown";
      try {
        command = execFileSync("ps", ["-o", "comm=", "-p", String(pgid)], { encoding: "utf8" }).trim();
        args = execFileSync("ps", ["-o", "args=", "-p", String(pgid)], { encoding: "utf8" }).trim();
      } catch {
        // The group's leader has exited while the group remains.
      }
      return { pgid, command, args };
    } catch {
      return { pgid: -1, command: "none", args: "none" };
    }
  }

  function refreshForeground(t: Terminal) {
    t.process = t.pty.process;
    const now = foreground(t);
    t.foreground = now.command;
    t.commandLine = now.args;
  }

  const isView = (t: Terminal, view: string) => !!t.controller && "human" in t.controller && t.controller.human === view;
  const isTrajectory = (t: Terminal, name: string) => !!t.controller && "trajectory" in t.controller && t.controller.trajectory === name;

  function event(t: Terminal, actor: string, name: string, note: string | null = null) {
    store.addTerminalEvent({ terminal_id: t.id, actor, event: name, note });
  }

  function publish(t: Terminal) {
    store.setTerminal(t.id, label(t.controller), t.private ? "private" : "live");
    const terminal = info(t);
    for (const viewer of t.viewers) if (viewer.ready) viewer.send({ type: "state", terminal, you: isView(t, viewer.view) });
    changed();
  }

  // Waits until every byte written to the public screen so far has been parsed.
  const flushed = (t: Terminal) => new Promise<void>((resolve) => t.screen.write("", resolve));

  function newScreen(t: Terminal) {
    t.screen?.dispose();
    t.screen = new headless.Terminal({ cols: t.pty.cols, rows: t.pty.rows, allowProposedApi: true });
    t.serializer = new SerializeAddon();
    t.screen.loadAddon(t.serializer);
  }

  // A live terminal holds its Bash load reservation until it exits; typing and extra views reserve nothing more.
  async function open(by: NonNullable<Controller>, cwd: string, load: number, signal?: AbortSignal) {
    const release = await reserve(load, signal);
    if (stopping()) {
      release();
      throw new Error("The host is stopping; no terminal was opened.");
    }
    const id = randomUUID();
    const pty = spawn("bash", ["--noprofile", "--norc"], {
      cwd,
      cols: 80,
      rows: 24,
      env: { ...("trajectory" in by ? env(by.trajectory) : hostEnv), [TERMINAL_MARKER]: id, TERM: "xterm-256color", HISTFILE: "" },
    });
    const t = { id, cwd, load, foreground: pty.process, commandLine: pty.process, openedAt: new Date().toISOString(), process: pty.process, pty, controller: by, previous: null, private: false, request: null, ending: null, viewers: new Set(), observers: new Set() } as unknown as Terminal;
    t.openedBy = label(by)!;
    newScreen(t);
    t.prompted = new Promise((resolve) => {
      const first = pty.onData(() => (first.dispose(), resolve()));
    });
    pty.onData((data) => {
      if (t.private) {
        for (const viewer of t.viewers) if (viewer.ready && isView(t, viewer.view)) viewer.send({ type: "data", data });
        return;
      }
      t.screen.write(data);
      t.observers.forEach((observe) => observe(data));
      for (const viewer of t.viewers) if (viewer.ready) viewer.send({ type: "data", data });
      if (pty.process !== t.process) {
        refreshForeground(t);
        publish(t);
      }
    });
    t.exited = new Promise((resolve) =>
      pty.onExit(({ exitCode }) => {
        live.delete(id);
        release();
        store.endTerminal(id, t.ending ?? "exited", exitCode);
        // A private step that ends with its terminal ends without Share; its requester learns only that.
        if (t.request && !stopping() && t.ending !== `hung up by ${t.request.by}`) {
          const requester = store.requireTrajectory(t.request.by);
          store.addFact(requester.id, `The private step you asked for in terminal ${id} on host ${host.hostname} ended with the terminal; nothing was shared.`, { wake: true });
          deliver(requester).catch(() => {});
        }
        const reason = `Terminal ${id} ${t.ending ?? "exited"}; its shell exited with code ${exitCode}.`;
        t.viewers.forEach((viewer) => viewer.send({ type: "gone", reason }));
        t.screen.dispose();
        changed();
        resolve(exitCode);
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
      throw new Error(`Terminal ${id} belonged to host ${row.hostname} (${row.host_id}), not this host (${host.id}); it is not live and no other terminal answers to its ID.`);
    throw new Error(`Terminal ${id} is not live (${row.state} at ${row.ended_at}, exit code ${row.exit_code}); no other terminal answers to its ID.`);
  }

  async function hangup(t: Terminal, reason: string) {
    t.ending = reason;
    await endMarked(TERMINAL_MARKER, t.id);
    return t.exited;
  }

  async function agentCall(caller: string, params: TerminalParams, cwd: string, signal?: AbortSignal) {
    const opened = params.id === "new";
    const t = opened ? await open({ trajectory: caller }, cwd, params.load ?? DEFAULT_LOAD, signal) : liveTerminal(params.id);
    if (t.private) throw new Error(`Terminal ${t.id} is in a private human step; it accepts no agent input and shows agents no output until the human ends it.`);
    if (params.hangup) {
      if (t.controller && !isTrajectory(t, caller)) throw new Error(`Terminal ${t.id} is controlled by ${label(t.controller)}; only the controller or a human can hang it up.`);
      event(t, caller, "hangup");
      const code = await hangup(t, `hung up by ${caller}`);
      return `Hung up terminal ${t.id} on host ${host.hostname}; its processes were killed and its shell exited with code ${code}.`;
    }
    if (params.release) {
      if (!isTrajectory(t, caller)) throw new Error(`Terminal ${t.id} is controlled by ${label(t.controller) ?? "nobody"}, not you; nothing was released.`);
      t.controller = null;
      event(t, caller, "released control");
      publish(t);
      return `Released control of terminal ${t.id} on host ${host.hostname}; anyone can take it now.`;
    }
    if (params.private_step) {
      t.request = { by: caller, reason: params.private_step, at: new Date().toISOString() };
      event(t, caller, "private step requested", params.private_step);
      publish(t);
      return `Asked the human for a private step in terminal ${t.id} on host ${host.hostname}: ${params.private_step}. You will not see that step's input or output; the human may send you selected completion evidence afterwards.`;
    }

    const input = (params.input ?? "").replaceAll("\n", "\r");
    if (input && !opened) {
      if (t.controller && !isTrajectory(t, caller))
        throw new Error(`Terminal ${t.id} is controlled by ${label(t.controller)}; nothing was sent. Only the controller can type.`);
      const now = foreground(t);
      if (params.foreground !== now.pgid)
        throw new Error(
          `Nothing was sent: terminal ${t.id}'s foreground is process group ${now.pgid} (${now.command}), not ${params.foreground ?? "the unstated one"}. Pass foreground: ${now.pgid} to type into it.`,
        );
      if (!t.controller) {
        t.controller = { trajectory: caller };
        event(t, caller, "took control");
        publish(t);
      }
    }

    let output = "";
    let exitCode: number | undefined;
    const observe = (data: string) => (output += data);
    t.observers.add(observe);
    if (opened) await Promise.race([t.prompted, t.exited]);
    if (input) t.pty.write(input);
    const wait = (params.wait ?? 0) * 1000;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, wait);
      signal?.addEventListener("abort", () => resolve(), { once: true });
      t.exited.then((code) => {
        exitCode = code;
        clearTimeout(timer);
        resolve();
      });
    });
    t.observers.delete(observe);

    const head = [
      `Terminal ${t.id} on host ${host.hostname} (host id ${host.id}), opened in ${t.cwd}. Control: ${label(t.controller) ?? "nobody"}.`,
      opened ? `Opened a new bash PTY.` : "",
      input ? `Accepted ${Buffer.byteLength(input)} bytes of input.` : "Sent no input.",
      `Output received in ${wait / 1000}s:\n${truncateTail(stripControls(output)).content || "(none)"}`,
    ].filter(Boolean);
    if (exitCode !== undefined) return [...head, `The terminal's shell exited with code ${exitCode}; the terminal is gone.`].join("\n");
    await flushed(t);
    const buffer = t.screen.buffer.active;
    const lines = Array.from({ length: t.pty.rows }, (_, row) => buffer.getLine(buffer.baseY + row)?.translateToString(true) ?? "");
    while (lines.length && !lines.at(-1)) lines.pop();
    const fg = foreground(t);
    return [
      ...head,
      `Foreground: process group ${fg.pgid} (${fg.command}). Pass foreground: ${fg.pgid} to type into it.`,
      `Cursor: row ${buffer.cursorY + 1}, column ${buffer.cursorX + 1} of ${t.pty.rows}x${t.pty.cols}.`,
      `Screen:\n${lines.join("\n")}`,
    ].join("\n");
  }

  function attach(id: string, view: string, send: (event: ViewerEvent) => void) {
    const t = liveTerminal(id);
    const viewer: Viewer = { view, send, ready: false };
    t.viewers.add(viewer);
    flushed(t).then(() => {
      if (!t.viewers.has(viewer)) return;
      viewer.ready = true;
      send({ type: "state", terminal: info(t), you: isView(t, view) });
      // During a private step the public screen stays as it was when the step began.
      send({ type: "reset", screen: t.serializer.serialize() });
    });
    return () => {
      t.viewers.delete(viewer);
      // A private step lasts only while the view that controls it is open.
      if (live.has(t.id) && t.private && isView(t, view) && ![...t.viewers].some((other) => other.view === view)) endPrivate(t, "its view went away");
    };
  }

  // Public capture resumes on a cleared screen, so nothing typed or shown during the private step can be replayed.
  function endPrivate(t: Terminal, why: string) {
    t.private = false;
    refreshForeground(t);
    newScreen(t);
    event(t, "human", "private step ended", `${why}; public capture resumed on a cleared screen`);
    for (const viewer of t.viewers) if (viewer.ready) viewer.send({ type: "reset", screen: "" });
    publish(t);
  }

  function requireControl(t: Terminal, view: string) {
    if (!isView(t, view)) throw new Error(`This view does not control terminal ${t.id}; take control first.`);
  }

  async function humanAction(id: string, view: string, action: string, body: { data?: string; cols?: number; rows?: number; text?: string }) {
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
        if (t.private) throw new Error(`Terminal ${t.id} is in a private step; its controller must end it first.`);
        if (t.controller && "trajectory" in t.controller) [t.previous, t.taken] = [t.controller.trajectory, new Date().toISOString()];
        t.controller = { human: view };
        refreshForeground(t);
        event(t, "human", "took control");
        return publish(t);
      case "release":
        requireControl(t, view);
        if (t.private) throw new Error("End the private step before giving control away.");
        t.controller = t.previous ? { trajectory: t.previous } : null;
        t.previous = null;
        event(t, "human", "released control", t.controller ? `to ${label(t.controller)}` : null);
        return publish(t);
      case "private":
        requireControl(t, view);
        refreshForeground(t);
        t.private = true;
        event(t, "human", "private step started", `foreground ${t.foreground}`);
        return publish(t);
      case "public":
        requireControl(t, view);
        return endPrivate(t, "ended by the human");
      case "share": {
        if (t.private) throw new Error("End the private step before sharing completion evidence.");
        if (!t.request) throw new Error(`No agent asked for a private step in terminal ${t.id}; send a message instead.`);
        if (!body.text?.trim()) throw new Error(`Write the nonsecret result to share with ${t.request.by}; nothing was sent.`);
        const to = t.request.by;
        t.request = null;
        event(t, "human", "shared completion evidence", `to ${to}`);
        // Sharing ends the step the agent asked for, so control goes back to it if the human took it from that agent.
        const returned = !!t.controller && "human" in t.controller && t.previous === to;
        if (returned) {
          t.controller = { trajectory: to };
          t.previous = null;
          event(t, "human", "released control", `to ${to}`);
        }
        publish(t);
        await share(to, `The human shared completion evidence from terminal ${t.id} on host ${host.hostname} after a private step:\n${body.text ?? ""}${returned ? "\nControl of the terminal is back with you." : ""}`);
        return;
      }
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
    openForHuman: async (view: string) => (await open({ human: view }, hostCwd, DEFAULT_LOAD)).id,
    attach,
    humanAction,
    agentCall,
    stop: () => Promise.all([...live.values()].map((t) => hangup(t, "ended with its host"))),
  };
}
