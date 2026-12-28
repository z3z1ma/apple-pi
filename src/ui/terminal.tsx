import { SessionActions } from "./session-actions.tsx";
import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import * as api from "./api.ts";
import { clock, type TerminalInfo, type TerminalRecord, type ViewerEvent } from "./api.ts";
import { Live } from "./facts.ts";
import { Path } from "./apps.tsx";
import { session as viewer } from "./identity.ts";
import { go, openSplit, paths, place } from "./route.ts";
import { ask } from "./shell.tsx";
import { Workspace } from "./views/host.tsx";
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
  const [waiting, setWaiting] = useState(true);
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
    api.subscribe(abort.signal, async () => {
      await api.watchTerminal(
        id,
        otherView,
        (event) => {
          if (abort.signal.aborted) return;
          if (event.type === "state") {
            term.resize(event.terminal.cols, event.terminal.rows);
            scheduleRead();
          } else if (event.type === "reset") {
            term.reset();
            term.write(event.screen, () => {
              setWaiting(false);
              scheduleRead();
            });
          } else if (event.type === "data") term.write(event.data, scheduleRead);
        },
        abort.signal,
      );
      if (!abort.signal.aborted) setWaiting(true);
    });
    return () => {
      abort.abort();
      if (frame !== undefined) cancelAnimationFrame(frame);
      term.dispose();
    };
  }, [id, emulator]);
  if (emulator instanceof Error) return { ...screen, lines: [`Terminal unavailable: ${emulator.message}`] };
  return waiting ? { ...screen, lines: ["Connecting…"] } : screen;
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

function hasLayoutSpace(box: HTMLDivElement | null) {
  return !!box?.clientWidth && !!box.clientHeight;
}

function resizePty(id: string, terminal: Terminal, { cols, rows }: { cols: number; rows: number }) {
  if (cols === terminal.cols && rows === terminal.rows) return;
  terminal.resize(cols, rows);
  act(id, "resize", { cols, rows });
}

function useTerminal(id: string, live: boolean) {
  const emulator = useEmulator();
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<StateEvent>();
  const [record, setRecord] = useState<TerminalRecord>();
  const [streamEnded, setStreamEnded] = useState(false);
  const [gone, setGone] = useState(false);
  const lastFact = useRef<string>(undefined);
  const [stale, setStale] = useState(false);
  const [selection, setSelection] = useState("");
  const [actualSize, setActualSize] = useState(false);
  const refit = useRef<() => void>(undefined);
  const interrupt = useRef<() => void>(undefined);
  const ended = gone || Boolean(record?.terminal.ended_at);
  const unscaled = actualSize && (!state?.you || ended);
  const available = useRef(false);
  const syncInput = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    available.current = live && !ended;
    syncInput.current?.();
  }, [live, ended]);
  // Changing the reader's scale never resizes the PTY or reconnects the stream.
  useLayoutEffect(() => {
    refit.current?.();
    box.current?.scrollTo(0, 0);
  }, [unscaled, state?.you, live, streamEnded]);

  useEffect(() => {
    if (!emulator || emulator instanceof Error) return;
    const { Terminal } = emulator;
    const abort = new AbortController();
    const reader = recordReader(id, abort.signal, setRecord);
    let terminal: Terminal | undefined;
    let you = false;
    let connected = false;
    let finished = false;
    const writable = () => you && connected && available.current && !abort.signal.aborted;
    syncInput.current = () => {
      if (terminal) terminal.options.disableStdin = !writable();
    };
    interrupt.current = () => {
      if (!writable()) return;
      act(id, "input", { data: "\x03" });
      terminal?.focus();
    };
    let fit: FitAddon;
    const { fontFamily, fontSize } = face();

    // Only the controlling view sizes the PTY. Other views scale its exact grid to fit.
    const layout = (sizePty: boolean) => {
      if (!terminal || !hasLayoutSpace(box.current)) return;
      terminal.options.fontSize = fontSize;
      if (!writable() && box.current?.hasAttribute("data-unscaled")) return;
      const fits = fit.proposeDimensions();
      if (!fits) return;
      if (sizePty && writable()) {
        resizePty(id, terminal, fits);
      } else {
        terminal.options.fontSize = fontSize * Math.min(1, fits.cols / terminal.cols, fits.rows / terminal.rows);
      }
    };
    // Fit the committed pane, including split and on-screen keyboard changes.
    refit.current = () => layout(true);
    const resized = new ResizeObserver(refit.current);
    const retheme = () => terminal && box.current && (terminal.options.theme = theme(box.current));
    const themed = new MutationObserver(retheme);
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-palette"] });
    scheme.addEventListener("change", retheme);
    reader.refresh();

    function createScreen(el: HTMLDivElement) {
      const term = new Terminal({ fontFamily, fontSize, theme: theme(el), disableStdin: true });
      fit = new FitAddon();
      term.loadAddon(fit);
      term.open(el);
      term.onData((data) => writable() && term === terminal && act(id, "input", { data }));
      term.onSelectionChange(() => {
        if (term === terminal && !you) setSelection(term.getSelection());
      });
      return term;
    }

    function updateStale(event: StateEvent) {
      if (!event.terminal.private || event.you) setStale(false);
      else if (you) setStale(true);
    }

    function receiveState(event: StateEvent) {
      if (!terminal || !box.current) return;
      setStreamEnded(false);
      const gained = event.you && !you;
      updateStale(event);
      if (you !== event.you) {
        terminal.clearSelection();
        setSelection("");
        if (you) {
          // A takeover sends no reset to the old holder. Even reset() would leave
          // queued private writes in xterm's parser, eligible for a later quote.
          connected = false;
          terminal.dispose();
          terminal = createScreen(box.current);
        }
      }
      connected = true;
      you = event.you;
      syncInput.current?.();
      setState(event);
      reader.refresh();
      terminal.resize(event.terminal.cols, event.terminal.rows);
      layout(false);
      if (gained && writable()) terminal.focus();
    }

    function receive(event: ViewerEvent) {
      if (abort.signal.aborted || finished || !terminal) return;
      const term = terminal;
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
          finished = true;
          connected = false;
          setGone(true);
          term.options.disableStdin = true;
          term.options.cursorBlink = false;
          reader.refresh();
          break;
        case "state":
          receiveState(event);
          break;
      }
    }

    async function watch() {
      while (!abort.signal.aborted && !finished) {
        await api.watchTerminal(id, view, receive, abort.signal);
        if (abort.signal.aborted || finished) return;
        connected = false;
        syncInput.current?.();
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
      terminal = createScreen(el);
      resized.observe(el);
      await watch();
    }
    open();
    return () => {
      abort.abort();
      resized.disconnect();
      refit.current = undefined;
      themed.disconnect();
      scheme.removeEventListener("change", retheme);
      interrupt.current = undefined;
      syncInput.current = undefined;
      terminal?.dispose();
    };
  }, [id, emulator]);
  return {
    error: emulator instanceof Error ? emulator : null,
    box,
    state,
    record,
    streamEnded,
    ended,
    lastFact: lastFact.current,
    stale,
    selection,
    unscaled,
    setActualSize,
    interrupt: () => interrupt.current?.(),
  };
}

type TerminalSession = ReturnType<typeof useTerminal>;

function controllerOf(t: TerminalInfo | undefined, row: TerminalRecord["terminal"] | undefined) {
  return t ? t.controller : (row?.controller ?? null);
}

// One presentation model owns interpretation of live versus persisted terminal facts.
function terminalStatus({ state, record, streamEnded, ended }: TerminalSession, live: boolean) {
  const t = state?.terminal;
  const row = record?.terminal;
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
    return <span className="control ended">Ended{row?.ended_at && ` · ${row.state} at ${clock(row.ended_at)}`}</span>;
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
    return row?.ended_at ? (
      <span className={`exit${row.exit_code === 0 ? "" : " bad"}`}>exit {row.exit_code ?? "unknown"}</span>
    ) : null;
  if (lost) return <span className="status">last known</span>;
  return t && <span className="live-fact">live</span>;
}

function LiveTerminalFacts({ status }: { status: Status }) {
  const { t, ended } = status;
  if (!t || ended) return null;
  return (
    <>
      <span>
        foreground <b>{t.foreground}</b>
      </span>
      <span>load {t.load}</span>
      {status.active && !t.private && <span className="quote-hint">Select screen text to quote</span>}
    </>
  );
}

function TerminalFactsLine({ status }: { status: Status }) {
  const { t, row } = status;
  const opened = row ?? t;
  if (!opened) return null;
  return (
    <p className="fact-line">
      <span>host {t?.host ?? row!.hostname}</span>
      <Path value={(t ?? opened).cwd} />
      <span>
        opened by <b>{opened.opened_by}</b>
        {row && ` at ${clock(row.created_at)}`}
      </span>
      <LiveTerminalFacts status={status} />
    </p>
  );
}

export async function hangUpTerminal(id: string) {
  if (
    await ask(
      `Close terminal ${id.slice(0, 8)} for everyone?`,
      "This stops its shell and all running processes. Minimize instead to leave them running.",
      "Close terminal",
    )
  )
    act(id, "hangup");
}

// Route only the chosen session. The picker uses the same host facts as the rail;
// it never opens a preview stream or reads a terminal's command line.
function matchesSession(t: TerminalInfo, query: string) {
  const text = [t.id, t.foreground, t.opened_by, t.controller, t.cwd, t.host].join(" ").toLowerCase();
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

function SessionResult({ t, current }: { t: TerminalInfo; current: boolean }) {
  const control = t.private ? "private input" : t.controller ? `${t.controller} controls` : "nobody controls";
  return (
    <>
      <span className="term-result-line">
        <bdi title={t.foreground}>{t.foreground}</bdi>
        {current && <small>Current</small>}
        <code>{t.id.slice(0, 8)}</code>
      </span>
      <span title={t.cwd} className="term-result-path">
        {t.cwd}
      </span>
      <span className="term-result-info">
        Opened by <bdi>{t.opened_by}</bdi> · {control} · {t.cols}×{t.rows}
      </span>
    </>
  );
}

type VisitSession = (id: string, split: boolean) => void;

export function SessionSearch({
  id,
  sessions,
  side,
  home,
  visit,
}: {
  id: string;
  sessions: TerminalInfo[];
  side: boolean;
  home: string | undefined;
  visit: VisitSession;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(id);
  const [split, setSplit] = useState(false);
  const listId = useId();
  const rows = sessions.filter((t) => matchesSession(t, query));
  const index = Math.max(
    0,
    rows.findIndex((t) => t.id === active),
  );
  const current = rows[index];
  useLayoutEffect(() => {
    document.getElementById(`${listId}-${index}`)?.scrollIntoView({ block: "nearest" });
  }, [listId, index, current?.id]);
  function keys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || !current) return;
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 5, PageUp: -5 }[event.key];
    if (step === undefined && event.key !== "Enter") return;
    event.preventDefault();
    if (step === undefined) visit(current.id, split || event.shiftKey);
    else setActive(rows[Math.max(0, Math.min(index + step, rows.length - 1))]!.id);
  }
  return (
    <>
      {sessions.length === 0 && !home && <p role="status">No live terminals available here</p>}
      {sessions.length > 0 && (
        <>
          <input
            role="combobox"
            aria-label="Find terminal"
            placeholder="Filter by process, owner, path or ID…"
            autoComplete="off"
            spellCheck={false}
            aria-controls={listId}
            aria-expanded="true"
            aria-autocomplete="list"
            aria-activedescendant={current ? `${listId}-${index}` : undefined}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive("");
            }}
            onKeyDown={keys}
          />
          <div id={listId} role="listbox" className="term-results" aria-label="Terminal sessions">
            {rows.map((t, i) => (
              <div
                key={t.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === index}
                aria-current={t.id === id || undefined}
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => visit(t.id, split || event.shiftKey)}
              >
                <SessionResult t={t} current={t.id === id} />
              </div>
            ))}
          </div>
          {!current && <p role="status">No matching sessions</p>}
          <div className="term-search-keys">
            <span>↑ ↓ Select · Enter to open</span>
            {!side && (
              <label>
                <input type="checkbox" checked={split} onChange={(event) => setSplit(event.target.checked)} />
                Open in split <kbd>⇧↵</kbd>
              </label>
            )}
          </div>
        </>
      )}
      {home && <NewTerminal home={home} visit={(next, shift) => visit(next, split || shift)} />}
    </>
  );
}

function NewTerminal({ home, visit }: { home: string; visit: VisitSession }) {
  const live = useContext(Live);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const button = useRef<HTMLButtonElement>(null);
  async function launch(split: boolean) {
    if (!live || pending || viewer()?.person.role !== "owner") return;
    setError("");
    setPending(true);
    try {
      const id = await openTerminal(home);
      if (!button.current) return; // A dismissed picker must not navigate a later one.
      if (id) visit(id, split);
      else setError("Terminal not opened");
    } catch {
      setError("Could not confirm launch. Check the session list before retrying.");
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="term-launch">
      <button
        ref={button}
        className="btn"
        title={`Open terminal in ${home}`}
        disabled={!live || pending}
        onClick={(event) => launch(event.shiftKey)}
      >
        {pending ? "Opening…" : "New terminal"}
      </button>
      {error ? <span role="alert">{error}</span> : <code title={home}>{home}</code>}
    </div>
  );
}

function SessionPicker({ id }: { id: string }) {
  const { state } = useContext(Workspace);
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const route = place();
  const mainId = route.view === "terminal" ? route.id : undefined;
  const side = mainId !== id;
  // The panel cannot show a second instance of the main terminal. On phones it
  // also covers the main view, so never move focus behind it to that screen.
  const sessions = (state?.terminals ?? []).filter((t) => !side || t.id !== mainId);
  useLayoutEffect(() => {
    if (!open) return;
    dialog.current?.showModal();
    dialog.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
    if (!matchMedia("(pointer: coarse)").matches)
      dialog.current?.querySelector("input")?.focus({ preventScroll: true });
  }, [open]);
  function visit(next: string, split: boolean) {
    if (!dialog.current?.open) return;
    dialog.current.close();
    if (next === id) return;
    (side || split ? openSplit : go)(paths.terminal(next));
  }
  return (
    <>
      <button
        className="btn term-switch"
        aria-haspopup="dialog"
        title="Switch terminal sessions in this pane"
        onClick={() => setOpen(true)}
      >
        Sessions <span className="count">{sessions.length}</span>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2.5 4.5 6 8l3.5-3.5" stroke="currentColor" strokeWidth="1.5" fill="none" />
        </svg>
      </button>
      {open && (
        <dialog
          className="term-picker"
          ref={dialog}
          aria-label="Terminal sessions"
          onClose={() => setOpen(false)}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <div className="term-picker-head">
            <h2>Terminal sessions</h2>
            <button className="btn" onClick={() => dialog.current?.close()}>
              Done
            </button>
          </div>
          <SessionSearch
            id={id}
            sessions={sessions}
            side={side}
            visit={visit}
            home={viewer()?.person.role === "owner" ? (state?.home ?? state?.cwd) : undefined}
          />
        </dialog>
      )}
    </>
  );
}

function TerminalHeader({
  id,
  status,
  onClose,
  change,
}: {
  id: string;
  status: Status;
  onClose: () => void;
  change: (() => void) | undefined;
}) {
  const short = id.slice(0, 8);
  return (
    <header className="viewhead">
      <div className="titles">
        <h1 title={id}>
          Terminal <span>{short}</span>
        </h1>
        <LifeFact status={status} />
      </div>
      <div className="actions">
        {change ? (
          <button type="button" className="btn" onClick={change}>
            Sessions
          </button>
        ) : (
          <SessionPicker id={id} />
        )}
        <SessionActions
          kind="terminal"
          minimize={onClose}
          close={status.active ? () => hangUpTerminal(id) : undefined}
        />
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
  if (controlling && !returnsTo) return null;
  const label = controlling ? `Give control back to ${returnsTo}` : "Take control";
  return (
    <button
      className="btn term-handoff primary"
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
  session,
}: {
  id: string;
  status: Status;
  since: string | undefined;
  session: TerminalSession;
}) {
  const { active, controller, t } = status;
  return (
    <div className="term-bar">
      <div className="term-status" role="status">
        <ControlStrip status={status} lastFact={session.lastFact} />
        {active && since && controller && <span className="since">since {clock(since)}</span>}
      </div>
      {t && (
        <span className="size">
          {t.cols}×{t.rows}
        </span>
      )}
      {t && (!status.mine || status.ended) && (
        <button
          className="btn term-scale"
          aria-pressed={session.unscaled}
          title="Show the full-size grid instead of shrinking it to fit"
          onClick={() => session.setActualSize(!session.unscaled)}
        >
          Actual size
        </button>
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
  const { active, controlling, ended, t } = status;
  if (controlling) return null;
  if (stale && active)
    return <p className="banner">Control moved to another tab{lastTake && ` at ${clock(lastTake)}`}</p>;
  if (active && t?.private) return <p className="banner">Private input in another tab</p>;
  if (ended && !t) return <p className="banner">No screen kept</p>;
  return null;
}

type Quote = (to: string | null, text: string) => void;
function PrivateInputNotice({ status }: { status: Status }) {
  return (
    <p className="banner" role="status">
      Private stream. The program receives your input. Another tab can take control and see this screen.
      {status.t?.returns_to && " New output is shared after release."}
    </p>
  );
}

function TerminalActions({
  id,
  status,
  selection,
  interrupt,
  onQuote,
}: {
  id: string;
  status: Status;
  selection: string;
  interrupt: () => void;
  onQuote: Quote | undefined;
}) {
  const canInterrupt = status.controlling;
  const canQuote = !!onQuote && Boolean(selection.trim()) && !status.mine && !status.t?.private;
  if (!canInterrupt && !canQuote) return null;
  const agent = quoteRecipient(status);
  function quote() {
    const lines = selection
      .trimEnd()
      .split("\n")
      .map((line) => `> ${line}`);
    onQuote?.(agent, `${lines.join("\n")}\n(screen text from terminal ${id}; not a host record)\n\n`);
  }
  return (
    <div className="terminal-actions">
      {canInterrupt && (
        <>
          <PrivateInputNotice status={status} />
          <button className="btn" onClick={interrupt}>
            Send Ctrl-C
          </button>
        </>
      )}
      {canQuote && (
        <button className="btn quote" onClick={quote}>
          Quote{agent ? ` to ${agent}` : ""}
        </button>
      )}
    </div>
  );
}

// The host, not an app, owns this button, the immutable proposed bytes and the controller ID.
function SuggestedInput({
  id,
  input,
  status: terminal,
  focus,
}: {
  id: string;
  input: string | undefined;
  status: Status;
  focus: () => void;
}) {
  const controlling = terminal.controlling;
  const [status, setStatus] = useState<"ready" | "pending" | "sent" | "failed">("ready");
  if (!input || terminal.ended) return null;
  async function insert(input: string) {
    if (!controlling || status !== "ready") return;
    setStatus("pending");
    try {
      if (await act(id, "input", { data: input })) {
        setStatus("sent");
        focus();
      } else setStatus("failed");
    } catch {
      setStatus("failed");
    }
  }
  return (
    <div className="term-offer">
      <div>
        <span>App suggestion · sends keystrokes without Enter</span>
        <code dir="ltr">{input}</code>
      </div>
      {status === "failed" ? (
        <span role="alert">Delivery uncertain. Check the screen.</span>
      ) : (
        <button
          type="button"
          className="btn"
          disabled={!controlling || status !== "ready"}
          onClick={() => insert(input)}
        >
          {status === "sent" ? "Sent" : status === "pending" ? "Sending…" : "Send text"}
        </button>
      )}
    </div>
  );
}

type TerminalProps = { id: string; onClose: () => void } & (
  | { onQuote: Quote; panel?: never }
  | { onQuote?: never; panel: { change: () => void; input: string | undefined } }
);
export function TerminalView({ id, onClose, onQuote, panel }: TerminalProps) {
  const live = useContext(Live);
  const session = useTerminal(id, live);
  const status = terminalStatus(session, live);
  const events = session.record?.events;
  const history = useMemo(() => controlSpans(events ?? []), [events]);
  return (
    <section
      aria-label={`Terminal ${id.slice(0, 8)}`}
      className={`terminal-view${status.t?.private ? " private" : ""}${status.lost ? " gone" : ""}`}
    >
      <TerminalHeader id={id} status={status} onClose={onClose} change={panel?.change} />
      <div className="term-body">
        <div className="term-wrap">
          <TerminalBar id={id} status={status} since={history.since} session={session} />
          {session.error && <p role="alert">Terminal unavailable: {session.error.message}</p>}
          <div className="screen">
            <div
              className="xterm-box"
              ref={session.box}
              data-unscaled={session.unscaled || undefined}
              tabIndex={session.unscaled ? 0 : undefined}
              role="region"
              aria-label="Terminal screen"
            />
          </div>
          <TerminalNotices status={status} stale={session.stale} lastTake={history.lastTake} />
          <SuggestedInput
            id={id}
            input={panel?.input}
            status={status}
            focus={() => session.box.current?.querySelector("textarea")?.focus()}
          />
          <TerminalActions
            id={id}
            status={status}
            selection={session.selection}
            interrupt={session.interrupt}
            onQuote={onQuote}
          />
        </div>
      </div>
      <footer className="term-facts">
        <TerminalFactsLine status={status} />
        <ControlHistory spans={history.spans} />
      </footer>
    </section>
  );
}
