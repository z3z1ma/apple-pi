import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import * as api from "./api.ts";
import { clock, type TerminalInfo, type TerminalRecord, type ViewerEvent } from "./api.ts";
import { Live } from "./facts.ts";
import { Path } from "./instruments.tsx";
import { ask } from "./shell.tsx";
import "./terminal.css";

// This page load's identity as a terminal controller, held only in memory: a reload or a duplicated tab is a new view.
const view = crypto.randomUUID();
// A second identity of this page that never controls, so it receives exactly what every other view receives.
const otherView = crypto.randomUUID();

const act = (id: string, action: string, body: Record<string, unknown> = {}) =>
  api.terminalAction(id, view, action, body);

type StateEvent = Extract<ViewerEvent, { type: "state" }>;
type TerminalEvent = TerminalRecord["events"][number];
type Span = { who: string | null; from: string; to: string | null };

export async function openTerminal(root: string) {
  return (await api.openTerminal(view, root))?.id;
}

// What the floor and the rail print about a terminal: host facts only, never its screen.
export function terminalFacts(t: TerminalInfo) {
  return [
    t.private ? "private input on" : t.controller ? `${t.controller} controls` : "nobody controls",
    `foreground ${t.foreground}`,
    `load ${t.load}`,
  ].join(" · ");
}

// The actor is the new holder except on release, where the note names its successor.
function nextHolder(e: TerminalEvent): string | null | undefined {
  switch (e.event) {
    case "opened":
    case "took control":
      return e.actor;
    case "released control":
      return e.note?.startsWith("to ") ? e.note.slice(3) : null;
    default:
      return undefined;
  }
}

// Who held control from when to when, from the host's terminal events.
function controlSpans(events: TerminalEvent[]) {
  const spans: Span[] = [];
  let open: Span | undefined;
  let since: string | undefined;
  let lastTake: string | undefined;
  for (const e of events) {
    const who = nextHolder(e);
    if (e.event === "ended") {
      if (open) open.to = e.created_at;
      open = undefined;
    }
    if (who === undefined) continue;
    since = e.created_at;
    if (e.event === "took control") lastTake = e.created_at;
    if (open?.who === who) continue;
    if (open) open.to = e.created_at;
    open = { who, from: e.created_at, to: null };
    spans.push(open);
  }
  return { spans, since, lastTake };
}

// A color from the token sheet, resolved inside the terminal's box, which is always dark.
function token(box: HTMLElement, name: string) {
  const probe = document.createElement("span");
  probe.style.color = `var(${name})`;
  box.append(probe);
  const channels = getComputedStyle(probe).color.match(/\d+/g)!.slice(0, 3);
  probe.remove();
  return `#${channels.map((c) => Number(c).toString(16).padStart(2, "0")).join("")}`;
}

function face() {
  const root = getComputedStyle(document.documentElement);
  return { fontFamily: root.getPropertyValue("--f-mono"), fontSize: parseInt(root.getPropertyValue("--mono-l")) };
}

const theme = (box: HTMLElement) => ({
  background: token(box, "--term-bg"),
  foreground: token(box, "--term-fg"),
  cursor: token(box, "--term-fg"),
  selectionBackground: token(box, "--line-2"),
  brightBlack: token(box, "--fg-3"),
  red: token(box, "--fail"),
  green: token(box, "--ok"),
  yellow: token(box, "--attn"),
});

// Rail and floor facts don't need the emulator. Both kinds of screen share the
// same on-demand module, and neither starts its stream until the grid is ready.
function useEmulator() {
  const [emulator, setEmulator] = useState<typeof import("@xterm/xterm") | Error>();
  useEffect(() => {
    let active = true;
    import("@xterm/xterm").then(
      (module) => active && setEmulator(module),
      (error: Error) => active && setEmulator(error),
    );
    return () => {
      active = false;
    };
  }, []);
  return emulator;
}

// The public screen exactly as any other view receives it, read through this page's second identity, row for row at
// the PTY's size.
export function usePublicScreen(id: string) {
  const emulator = useEmulator();
  const [screen, setScreen] = useState<{ lines: string[]; cols: number; rows: number }>({
    lines: [],
    cols: 80,
    rows: 24,
  });
  useEffect(() => {
    if (!emulator || emulator instanceof Error) return;
    const term = new emulator.Terminal({ allowProposedApi: true });
    let frame: number | undefined;
    const abort = new AbortController();
    const read = () => {
      frame = undefined;
      const buffer = term.buffer.active;
      const lines = Array.from(
        { length: term.rows },
        (_, row) => buffer.getLine(buffer.viewportY + row)?.translateToString(true) ?? "",
      );
      setScreen({ lines, cols: term.cols, rows: term.rows });
    };
    // Many output chunks may arrive within one display frame; read the grid once.
    const scheduleRead = () => {
      if (!abort.signal.aborted) frame ??= requestAnimationFrame(read);
    };
    api.watchTerminal(
      id,
      otherView,
      (event) => {
        if (abort.signal.aborted) return;
        if (event.type === "state") {
          term.resize(event.terminal.cols, event.terminal.rows);
          scheduleRead();
        } else if (event.type === "reset") {
          term.reset();
          term.write(event.screen, scheduleRead);
        } else if (event.type === "data") term.write(event.data, scheduleRead);
      },
      abort.signal,
    );
    return () => {
      abort.abort();
      if (frame !== undefined) cancelAnimationFrame(frame);
      term.dispose();
    };
  }, [id, emulator]);
  return emulator instanceof Error ? { ...screen, lines: [`Terminal unavailable: ${emulator.message}`] } : screen;
}

// Serialize record requests; bursts of stream state changes need only the latest record,
// and an older response must never overwrite a newer one or update an unmounted view.
function recordReader(id: string, signal: AbortSignal, publish: (record: TerminalRecord) => void) {
  let pending: Promise<void> | undefined;
  let dirty = false;
  let latest: TerminalRecord | undefined;
  async function drain() {
    while (dirty && !signal.aborted) {
      dirty = false;
      const record = await api.terminalRecord(id).catch(() => undefined);
      if (record && !signal.aborted) {
        latest = record;
        publish(record);
      }
    }
  }
  function refresh() {
    dirty = true;
    return (pending ??= drain().finally(() => {
      pending = undefined;
    }));
  }
  return { refresh, ended: () => Boolean(latest?.terminal.ended_at) };
}

function useTerminal(id: string) {
  const emulator = useEmulator();
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<StateEvent>();
  const [record, setRecord] = useState<TerminalRecord>();
  const [streamEnded, setStreamEnded] = useState(false);
  const lastFact = useRef<string>(undefined);
  const [stale, setStale] = useState(false);
  const [selection, setSelection] = useState("");

  useEffect(() => {
    if (!emulator || emulator instanceof Error) return;
    const { Terminal } = emulator;
    const abort = new AbortController();
    const reader = recordReader(id, abort.signal, setRecord);
    let terminal: Terminal | undefined;
    let you = false;
    let gone = false;
    const fit = new FitAddon();
    const { fontFamily, fontSize } = face();

    // Only the controlling view sizes the PTY. Other views scale its exact grid to fit.
    const layout = (sizePty: boolean) => {
      if (!terminal) return;
      terminal.options.fontSize = fontSize;
      const fits = fit.proposeDimensions();
      if (!fits) return;
      if (sizePty && you) {
        terminal.resize(fits.cols, fits.rows);
        act(id, "resize", { cols: fits.cols, rows: fits.rows });
      } else {
        terminal.options.fontSize = fontSize * Math.min(1, fits.cols / terminal.cols, fits.rows / terminal.rows);
      }
    };
    const resizeWindow = () => layout(true);
    const resized = new ResizeObserver(() => layout(false));
    const retheme = () => terminal && box.current && (terminal.options.theme = theme(box.current));
    const themed = new MutationObserver(retheme);
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    addEventListener("resize", resizeWindow);
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-palette"] });
    scheme.addEventListener("change", retheme);
    reader.refresh();

    function receiveState(event: StateEvent, term: Terminal) {
      setStreamEnded(false);
      term.options.disableStdin = false;
      const gained = event.you && !you;
      if (you && !event.you && event.terminal.controller === "human") setStale(true);
      if (event.you) setStale(false);
      if (you !== event.you) {
        term.clearSelection();
        setSelection("");
      }
      you = event.you;
      setState(event);
      reader.refresh();
      term.resize(event.terminal.cols, event.terminal.rows);
      layout(gained);
      if (gained) term.focus();
    }

    function receive(event: ViewerEvent, term: Terminal) {
      if (abort.signal.aborted) return;
      // Byte-stream traffic is drawn by xterm, not React. The time is only displayed on loss.
      lastFact.current = new Date().toISOString();
      switch (event.type) {
        case "data":
          term.write(event.data);
          break;
        case "reset":
          term.clearSelection();
          setSelection("");
          term.reset();
          term.write(event.screen);
          break;
        case "gone":
          gone = true;
          term.options.disableStdin = true;
          term.options.cursorBlink = false;
          reader.refresh();
          break;
        case "state":
          receiveState(event, term);
          break;
      }
    }

    async function watch(term: Terminal) {
      while (!abort.signal.aborted && !gone) {
        await api.watchTerminal(id, view, (event) => receive(event, term), abort.signal);
        if (abort.signal.aborted || gone) return;
        term.options.disableStdin = true;
        setStreamEnded(true);
        await reader.refresh();
        if (reader.ended()) return;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }

    async function open() {
      await document.fonts.load(`${fontSize}px ${fontFamily}`);
      if (abort.signal.aborted || !box.current) return;
      const el = box.current;
      terminal = new Terminal({ fontFamily, fontSize, theme: theme(el) });
      terminal.loadAddon(fit);
      terminal.open(el);
      terminal.onData((data) => you && act(id, "input", { data }));
      terminal.onSelectionChange(() => setSelection(terminal?.getSelection() ?? ""));
      resized.observe(el);
      await watch(terminal);
    }
    open();
    return () => {
      abort.abort();
      resized.disconnect();
      themed.disconnect();
      scheme.removeEventListener("change", retheme);
      removeEventListener("resize", resizeWindow);
      terminal?.dispose();
    };
  }, [id, emulator]);
  return {
    error: emulator instanceof Error ? emulator : null,
    box,
    state,
    record,
    streamEnded,
    lastFact: lastFact.current,
    stale,
    selection,
  };
}

type TerminalSession = ReturnType<typeof useTerminal>;

function controllerOf(t: TerminalInfo | undefined, row: TerminalRecord["terminal"] | undefined) {
  return t?.controller ?? row?.controller ?? null;
}

// One presentation model owns interpretation of live versus persisted terminal facts.
function terminalStatus({ state, record, streamEnded }: TerminalSession, live: boolean) {
  const t = state?.terminal;
  const row = record?.terminal;
  const ended = Boolean(row?.ended_at);
  const lost = !ended && (!live || streamEnded);
  const active = Boolean(t) && !ended && !lost;
  const mine = Boolean(state?.you);
  return { t, row, ended, lost, active, mine, controller: controllerOf(t, row), controlling: active && mine };
}
type Status = ReturnType<typeof terminalStatus>;

function quoteRecipient({ t, row, controller }: Status) {
  if (controller && controller !== "human") return controller;
  return t?.returns_to?.name ?? (row && row.opened_by !== "human" ? row.opened_by : null);
}

function ControlStrip({ status, lastFact }: { status: Status; lastFact: string | undefined }) {
  const { lost, ended, t, row, mine, controller } = status;
  if (lost) return <span className="control lost">Host lost · last fact {lastFact ? clock(lastFact) : "none"}</span>;
  if (ended)
    return (
      <span className="control ended">
        Ended · {row!.state} at {clock(row!.ended_at!)}
      </span>
    );
  if (!t) return <span className="control">Connecting</span>;
  if (mine) return <span className="control you">You control this terminal</span>;
  return (
    <span className="control">
      {controller === "human"
        ? "You control it in another tab"
        : controller
          ? `${controller} controls`
          : "Nobody controls"}
    </span>
  );
}

function LifeFact({ status }: { status: Status }) {
  const { ended, lost, row, t } = status;
  if (ended)
    return <span className={`exit${row!.exit_code === 0 ? "" : " bad"}`}>exit {row!.exit_code ?? "unknown"}</span>;
  if (lost) return <span className="status">last known</span>;
  return t && <span className="live-fact">live</span>;
}

function TerminalFactsLine({ status }: { status: Status }) {
  const { t, row, ended } = status;
  const opened = row ?? t;
  if (!opened) return null;
  return (
    <p className="fact-line">
      <span>host {t?.host ?? row!.hostname}</span>
      <Path value={t?.cwd ?? row!.cwd} />
      <span>
        opened by <b>{opened.opened_by}</b>
        {row && ` at ${clock(row.created_at)}`}
      </span>
      {t && !ended && (
        <>
          <span>
            foreground <b>{t.foreground}</b>
          </span>
          <span>load {t.load}</span>
        </>
      )}
      <LifeFact status={status} />
    </p>
  );
}

export async function hangUpTerminal(id: string) {
  if (await ask(`Hang up terminal ${id.slice(0, 8)}?`, "Its shell and every process in it are killed.", "Hang up"))
    act(id, "hangup");
}

function TerminalHeader({ id, status, onClose }: { id: string; status: Status; onClose: () => void }) {
  const short = id.slice(0, 8);
  return (
    <header className="viewhead">
      <div className="titles">
        <h1 title={id}>Terminal {short}</h1>
        <TerminalFactsLine status={status} />
      </div>
      <div className="actions">
        <button className="btn" onClick={onClose}>
          Close
        </button>
        {status.active && (
          <button className="btn stop" onClick={() => hangUpTerminal(id)}>
            Hang up
          </button>
        )}
      </div>
    </header>
  );
}

function ControlHistory({ spans }: { spans: Span[] }) {
  if (!spans.length) return null;
  return (
    <ol className="control-history" aria-label="Control history">
      <li className="label">control</li>
      {spans.map((span) => (
        <li key={span.from} className={span.who === "human" ? "private" : span.who ? "" : "free"}>
          <span className={`g${span.who === "human" ? " hatched" : ""}`} />
          {span.who === "human" ? "you · not recorded" : (span.who ?? "nobody")} {clock(span.from)}–
          {span.to ? clock(span.to) : "now"}
        </li>
      ))}
    </ol>
  );
}

function TerminalHandoff({ id, status }: { id: string; status: Status }) {
  if (!status.active) return null;
  const { controlling, t } = status;
  const returnsTo = t?.returns_to?.name;
  const label = controlling ? (returnsTo ? `Give control back to ${returnsTo}` : "Give control back") : "Take control";
  return (
    <button
      className={`btn term-handoff${!controlling || returnsTo ? " primary" : ""}`}
      title={label}
      onClick={() => act(id, controlling ? "release" : "take")}
    >
      <span>{label}</span>
    </button>
  );
}

function TerminalBar({
  id,
  status,
  since,
  lastFact,
}: {
  id: string;
  status: Status;
  since: string | undefined;
  lastFact: string | undefined;
}) {
  const { active, controller, t } = status;
  return (
    <div className="term-bar">
      <div className="term-status" role="status">
        <ControlStrip status={status} lastFact={lastFact} />
        {active && since && controller && <span className="since">since {clock(since)}</span>}
      </div>
      {t && (
        <span className="size">
          {t.cols}×{t.rows}
        </span>
      )}
      <TerminalHandoff id={id} status={status} />
    </div>
  );
}

function TerminalNotices({
  status,
  stale,
  lastTake,
}: {
  status: Status;
  stale: boolean;
  lastTake: string | undefined;
}) {
  const { active, mine, ended, t } = status;
  if (mine) return <p className="banner">Not recorded · not sent to agents · not shown in other tabs</p>;
  if (stale && active)
    return <p className="banner">Control moved to another tab{lastTake && ` at ${clock(lastTake)}`}</p>;
  if (active && t?.private) return <p className="banner">Private input in another tab</p>;
  if (ended && !t) return <p className="banner">No screen kept</p>;
  return null;
}

type Quote = (to: string | null, text: string) => void;
function TerminalActions({
  id,
  status,
  selection,
  onQuote,
}: {
  id: string;
  status: Status;
  selection: string;
  onQuote: Quote;
}) {
  const canInterrupt = status.controlling;
  const canQuote = Boolean(selection.trim()) && !status.t?.private;
  if (!canInterrupt && !canQuote) return null;
  const agent = quoteRecipient(status);
  function quote() {
    const lines = selection
      .trimEnd()
      .split("\n")
      .map((line) => `> ${line}`);
    onQuote(agent, `${lines.join("\n")}\n(screen text from terminal ${id}; not a host record)\n\n`);
  }
  return (
    <div className="terminal-actions">
      {canInterrupt && (
        <button className="btn" onClick={() => act(id, "input", { data: "\x03" })}>
          Send Ctrl-C
        </button>
      )}
      {canQuote && (
        <button className="btn quote" onClick={quote}>
          Quote{agent ? ` to ${agent}` : ""}
        </button>
      )}
    </div>
  );
}

export function TerminalView({ id, onClose, onQuote }: { id: string; onClose: () => void; onQuote: Quote }) {
  const live = useContext(Live);
  const session = useTerminal(id);
  const status = terminalStatus(session, live);
  const events = session.record?.events;
  const history = useMemo(() => controlSpans(events ?? []), [events]);
  return (
    <section className={`terminal-view${status.t?.private ? " private" : ""}${status.lost ? " gone" : ""}`}>
      <TerminalHeader id={id} status={status} onClose={onClose} />
      <ControlHistory spans={history.spans} />
      <div className="term-body">
        <div className="term-wrap">
          <TerminalBar id={id} status={status} since={history.since} lastFact={session.lastFact} />
          {session.error && <p role="alert">Terminal unavailable: {session.error.message}</p>}
          <div className="screen">
            <div className="xterm-box" ref={session.box} />
          </div>
          <TerminalNotices status={status} stale={session.stale} lastTake={history.lastTake} />
          <TerminalActions id={id} status={status} selection={session.selection} onQuote={onQuote} />
        </div>
      </div>
    </section>
  );
}
