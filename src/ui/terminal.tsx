import { useContext, useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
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

const act = (id: string, action: string, body: Record<string, unknown> = {}) => api.terminalAction(id, view, action, body);

type StateEvent = Extract<ViewerEvent, { type: "state" }>;
type TerminalEvent = TerminalRecord["events"][number];
type Span = { who: string | null; from: string; to: string | null; private: boolean };

export const shareStep = (id: string, text: string) => act(id, "share", { text });

export async function openTerminal() {
  return (await api.openTerminal(view))?.id;
}

// What the floor and the rail print about a terminal: host facts only, never its screen.
export function terminalFacts(t: TerminalInfo) {
  return [
    t.private ? "private input on" : t.controller ? `${t.controller} controls` : "nobody controls",
    `foreground ${t.foreground}`,
    `load ${t.load}`,
    t.private_requested && !t.private ? `${t.private_requested.by} waits for your private step` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

// Who held control from when to when, from the host's terminal events.
function controlSpans(events: TerminalEvent[]) {
  const spans: Span[] = [];
  for (const e of events) {
    const open = spans.at(-1);
    let who: string | null = e.actor;
    if (e.event === "released control") who = e.note?.startsWith("to ") ? e.note.slice(3) : null;
    else if (!["opened", "took control", "private step started", "private step ended", "ended"].includes(e.event)) continue;
    if (open && !open.to) open.to = e.created_at;
    if (e.event !== "ended") spans.push({ who: e.event.startsWith("private step") ? "human" : who, from: e.created_at, to: null, private: e.event === "private step started" });
  }
  return spans;
}

const lastOf = (events: TerminalEvent[], name: string) => events.findLast((e) => e.event === name);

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

// What a view that does not control sees during a private step; the same words in every such view.
function PrivateCover({ since }: { since?: string }) {
  return (
    <div className="private-cover">
      <b>Private input in another view{since && ` since ${clock(since)}`}.</b> This screen stays as it was when the step began. Nothing typed or shown since reaches this view, any agent or
      any record.
    </div>
  );
}

// The public screen exactly as any other view receives it, read through this page's second identity, row for row at
// the PTY's size.
export function usePublicScreen(id: string) {
  const [screen, setScreen] = useState<{ lines: string[]; cols: number; rows: number }>({ lines: [], cols: 80, rows: 24 });
  useEffect(() => {
    const term = new Terminal({ allowProposedApi: true });
    const read = () => {
      const buffer = term.buffer.active;
      const lines = Array.from({ length: term.rows }, (_, row) => buffer.getLine(buffer.viewportY + row)?.translateToString(true) ?? "");
      setScreen({ lines, cols: term.cols, rows: term.rows });
    };
    const abort = new AbortController();
    api.watchTerminal(
      id,
      otherView,
      (event) => {
        if (event.type === "state") (term.resize(event.terminal.cols, event.terminal.rows), read());
        else if (event.type === "reset") (term.reset(), term.write(event.screen, read));
        else if (event.type === "data") term.write(event.data, read);
      },
      abort.signal,
    );
    return () => {
      abort.abort();
      term.dispose();
    };
  }, [id]);
  return screen;
}

function OtherViews({ id, agent, since }: { id: string; agent: string | null; since?: string }) {
  const lines = [...usePublicScreen(id).lines];
  while (lines.length && !lines.at(-1)) lines.pop();
  return (
    <section className="others">
      <h2 className="label">What {agent ?? "agents"} and other views see right now</h2>
      <pre className="public-view">{lines.join("\n") || " "}</pre>
      <PrivateCover since={since} />
      {agent && (
        <p className="fact-line">
          If {agent} calls this terminal now, the host answers: “Terminal {id.slice(0, 8)} is in a private human step; it accepts no agent input and shows agents no output until the human ends
          it.”
        </p>
      )}
    </section>
  );
}

export function TerminalView({ id, onClose, onQuote }: { id: string; onClose: () => void; onQuote: (to: string | null, text: string) => void }) {
  const live = useContext(Live);
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<StateEvent>();
  const [record, setRecord] = useState<TerminalRecord>();
  const [streamEnded, setStreamEnded] = useState(false);
  const [lastFact, setLastFact] = useState<string>();
  const [stale, setStale] = useState(false);
  const [selection, setSelection] = useState("");
  const [evidence, setEvidence] = useState("");
  const you = useRef(false);
  const term = useRef<Terminal>(null);
  const fit = useRef<FitAddon>(null);
  const fontSize = useRef(0);
  const history = useRef<HTMLOListElement>(null);

  const refresh = () => api.terminalRecord(id).then(setRecord, () => {});

  // The screen is always drawn at the PTY's size, scaled down to fit this view and never reflowed. Only the view in
  // control sizes the PTY: when it gains control and when its window changes size.
  const layout = (sizePty: boolean) => {
    const terminal = term.current;
    if (!terminal || !fit.current) return;
    terminal.options.fontSize = fontSize.current;
    const fits = fit.current.proposeDimensions();
    if (!fits) return;
    if (sizePty && you.current) {
      terminal.resize(fits.cols, fits.rows);
      act(id, "resize", { cols: fits.cols, rows: fits.rows });
    } else terminal.options.fontSize = fontSize.current * Math.min(1, fits.cols / terminal.cols, fits.rows / terminal.rows);
  };
  const resizeWindow = () => layout(true);

  useEffect(() => {
    history.current?.scrollTo({ left: history.current.scrollWidth });
  }, [record]);

  useEffect(() => {
    let disposed = false;
    const abort = new AbortController();
    const resized = new ResizeObserver(() => layout(false));
    const retheme = () => term.current && box.current && (term.current.options.theme = theme(box.current));
    const themed = new MutationObserver(retheme);
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    addEventListener("resize", resizeWindow);
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    scheme.addEventListener("change", retheme);
    refresh();
    (async () => {
      const { fontFamily, fontSize: size } = face();
      fontSize.current = size;
      await document.fonts.load(`${size}px ${fontFamily}`);
      if (disposed) return;
      const el = box.current!;
      const terminal = new Terminal({ fontFamily, fontSize: size, theme: theme(el) });
      const fitAddon = new FitAddon();
      terminal.loadAddon(fitAddon);
      terminal.open(el);
      term.current = terminal;
      fit.current = fitAddon;
      terminal.onData((data) => you.current && act(id, "input", { data }));
      terminal.onSelectionChange(() => setSelection(terminal.getSelection()));
      resized.observe(el);
      let gone = false;
      // The stream reconnects while the host may come back, as the host's own stream does.
      for (;;) {
        await api.watchTerminal(
          id,
          view,
          (event) => {
            setLastFact(new Date().toISOString());
            if (event.type === "data") terminal.write(event.data);
            else if (event.type === "reset") {
              terminal.reset();
              terminal.write(event.screen);
            } else if (event.type === "gone") {
              gone = true;
              terminal.options.disableStdin = true;
              terminal.options.cursorBlink = false;
              refresh();
            } else {
              setStreamEnded(false);
              terminal.options.disableStdin = false;
              const gained = event.you && !you.current;
              if (you.current && !event.you && event.terminal.controller === "human") setStale(true);
              if (event.you) setStale(false);
              you.current = event.you;
              setState(event);
              refresh();
              terminal.resize(event.terminal.cols, event.terminal.rows);
              layout(gained);
              if (gained) terminal.focus();
            }
          },
          abort.signal,
        );
        if (abort.signal.aborted || gone) break;
        terminal.options.disableStdin = true;
        setStreamEnded(true);
        const after = await api.terminalRecord(id).catch(() => null);
        if (after) setRecord(after);
        if (after?.terminal.ended_at || abort.signal.aborted) break;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    })();
    return () => {
      disposed = true;
      resized.disconnect();
      themed.disconnect();
      scheme.removeEventListener("change", retheme);
      removeEventListener("resize", resizeWindow);
      abort.abort();
      term.current?.dispose();
    };
  }, [id]);

  const t = state?.terminal;
  const row = record?.terminal;
  const events = record?.events ?? [];
  const ended = Boolean(row?.ended_at);
  const lost = !ended && (!live || streamEnded);
  const active = Boolean(t) && !ended && !lost;
  const short = id.slice(0, 8);
  const controller = t?.controller ?? row?.controller ?? null;
  const agentController = controller && controller !== "human" ? controller : null;
  const request = t?.private_requested ?? null;
  const agent = request?.by ?? agentController ?? (row && row.opened_by !== "human" ? row.opened_by : null);
  const privateSince = lastOf(events, "private step started")?.created_at;
  const controlSince = events.findLast((e) => ["opened", "took control", "released control", "private step ended"].includes(e.event))?.created_at;
  const lastEvent = events.at(-1);
  const endedByReload = lastEvent?.event === "private step ended" && lastEvent.note?.startsWith("its view went away") ? lastEvent : null;
  const mine = Boolean(state?.you);
  const spans = controlSpans(events);
  const returnsTo = t?.returns_to?.name ?? null;

  async function beginPrivate() {
    if (!mine && !(await act(id, "take"))) return;
    if (await act(id, "private")) term.current?.focus();
  }

  async function hangUp() {
    if (await ask(`Hang up terminal ${short}?`, `On host ${t!.host}. Its shell and every process in it are killed.`, "Hang up")) act(id, "hangup");
  }

  function quote() {
    const lines = selection.trimEnd().split("\n").map((line) => `> ${line}`);
    onQuote(agent, `${lines.join("\n")}\n(copied by the human from the screen of terminal ${id}; screen text, not a host reference: the host keeps no record of a terminal's screen)\n\n`);
  }

  let strip;
  if (lost) strip = <span className="control lost">Host lost · last fact {lastFact ? clock(lastFact) : "none"} · no input</span>;
  else if (ended) strip = <span className="control ended">Ended · {row!.state} at {clock(row!.ended_at!)} · no input</span>;
  else if (!t) strip = <span className="control">Connecting</span>;
  else if (t.private && mine) strip = <span className="control you">Private input on · since {privateSince && clock(privateSince)}</span>;
  else if (t.private) strip = <span className="control">Private input in another view</span>;
  else if (mine) strip = <span className="control you">You control this terminal</span>;
  else strip = <span className="control">{controller === "human" ? "The human controls it in another view" : controller ? `${controller} controls` : "Nobody controls"}</span>;

  return (
    <section className={`terminal-view${t?.private ? " private" : ""}${lost ? " gone" : ""}`}>
      <header className="viewhead">
        <div className="titles">
          <h1 title={id}>Terminal {short}</h1>
          {(t || row) && (
            <p className="fact-line">
              <span>host {t?.host ?? row!.hostname}</span>
              <Path value={t?.cwd ?? row!.cwd} />
              <span>
                opened by <b>{row?.opened_by ?? t!.opened_by}</b>
                {row && ` at ${clock(row.created_at)}`}
              </span>
              {t && !ended && (
                <span>
                  foreground <b>{t.foreground}</b>
                </span>
              )}
              {t && !ended && <span>load {t.load}</span>}
              {ended ? (
                <span className={`exit${row!.exit_code === 0 ? "" : " bad"}`}>exit {row!.exit_code ?? "unknown"}</span>
              ) : lost ? (
                <span className="status">last known</span>
              ) : (
                t && <span className="live-fact">live</span>
              )}
            </p>
          )}
        </div>
        <div className="actions">
          <button className="btn" onClick={onClose} title="Close this view; the terminal keeps running">
            Close view
          </button>
          {active && (
            <button className="btn stop" onClick={hangUp}>
              Hang up
            </button>
          )}
        </div>
      </header>

      {events.length > 0 && (
        <ol className="control-history" aria-label="Control history" ref={history}>
          <li className="label">control</li>
          {spans.map((span) => (
            <li key={span.from} className={span.private ? "private" : span.who ? "" : "free"}>
              <span className={`g${span.private ? " hatched" : ""}`} />
              {span.private ? "human · not recorded" : (span.who ?? "nobody")} {clock(span.from)}–{span.to ? clock(span.to) : "now"}
            </li>
          ))}
        </ol>
      )}

      <div className={`term-body${active && (request || t!.private) ? "" : " solo"}`}>
        <div className={`term-wrap${t?.private && mine ? " hatched" : ""}`}>
          <div className="term-bar">
            {strip}
            {active && !t!.private && controlSince && (mine || controller) && <span className="since">since {clock(controlSince)}</span>}
            {active && mine && !t!.private && (
              <button className={`btn small${returnsTo ? " primary" : ""}`} onClick={() => act(id, "release")}>
                {returnsTo ? `Give control back to ${returnsTo}` : "Give control back"}
              </button>
            )}
            {t && <span className="size">{t.cols}×{t.rows}</span>}
          </div>
          <div className="screen">
            <div className="xterm-box" ref={box} />
            {active && !mine && (
              <div className="control-card">
                {t!.private ? (
                  <PrivateCover since={privateSince} />
                ) : (
                  <>
                    <p>
                      <b>{controller === "human" ? "Controlled by the human in another view" : controller ? `Controlled by ${controller}` : "Nobody controls this terminal"}</b>{" "}
                      {agentController ? `Taking control stops ${agentController} typing until you give it back.` : "Taking control sends your keys to the shell."}
                    </p>
                    <button className="btn primary" onClick={() => act(id, "take")}>
                      Take control
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
          {stale && active && !mine && <p className="banner">Control moved to another view{lastOf(events, "took control") && ` at ${clock(lastOf(events, "took control")!.created_at)}`}. This view now watches.</p>}
          {endedByReload && !t?.private && (
            <p className="banner">
              Your private step ended at {clock(endedByReload.created_at)} because its view went away (a reload or a closed tab). Public capture resumed on a cleared screen; nothing from the
              step was kept.
            </p>
          )}
          {t?.private && mine && (
            <p className="banner private">
              <b>Private input is on.</b> What you type and what this screen shows is not recorded, not sent to any agent and not shown in any other view until you end it. Only a marker is kept.
            </p>
          )}
          {ended && !t && <p className="banner">The host keeps no screen of an ended terminal; nothing was stored but the facts above.</p>}
          {lost && <p className="banner">The host does not answer. This screen is the last one received; it takes no input.</p>}
          {(active || ended) && (
            <div className="terminal-actions">
              {active && mine && (
                <button className="btn" onClick={() => act(id, "input", { data: "\x03" })}>
                  Send Ctrl-C
                </button>
              )}
              {active && mine && !t!.private && !request && (
                <button
                  className="btn"
                  onClick={async () =>
                    (await ask(
                      `Begin private input in terminal ${short}?`,
                      `On host ${t!.host}, foreground ${t!.foreground}. What you type and what the screen shows will not be recorded, sent to any agent, or shown in any other view until you end it.`,
                      "Begin private input",
                    )) && beginPrivate()
                  }
                >
                  Begin private input
                </button>
              )}
              {selection.trim() && !t?.private && (
                <button className="btn quote" onClick={quote}>
                  Quote selection in a message{agent ? ` to ${agent}` : ""}
                </button>
              )}
              {active && (
                <span className="presence">
                  {t!.private ? "private input" : controller === "human" ? (mine ? "you" : "the human, in another view") : (controller ?? "nobody")} · {t!.foreground}
                </span>
              )}
            </div>
          )}
        </div>

        {active && (request || t!.private) && (
          <aside className="term-side">
            {request && (
              <figure className="asked">
                <figcaption className="tab">
                  {request.by} asked · {clock(request.at)}
                </figcaption>
                <p className="prose">{request.reason}</p>
              </figure>
            )}
            {request && !t!.private && (
              <section className="begin">
                <button className="btn primary" onClick={beginPrivate}>
                  {mine ? "Begin private input" : "Take control and begin private input"}
                </button>
                <p>
                  On host {t!.host}, terminal {short}, foreground {t!.foreground}. What you type and what the screen shows will not be recorded, sent to any agent, or shown in any other view
                  until you end it.
                </p>
              </section>
            )}
            {t!.private && mine && <OtherViews id={id} agent={request?.by ?? agent} since={privateSince} />}
            {t!.private && mine && (
              <section className="end">
                <h2 className="label">End private input</h2>
                <button className="btn primary" onClick={() => act(id, "public").then(() => term.current?.focus())}>
                  Resume public capture
                </button>
                <p>
                  The screen is cleared first. {agent ?? "An agent"} sees the cleared screen the next time it looks at this terminal, and the record holds only that a private step started and
                  ended.
                </p>
                <button className="btn stop" onClick={hangUp}>
                  Hang up
                </button>
                <p>The shell and its processes are killed. {agent ?? "An agent"}’s next call to this terminal is refused with its exit code and who hung it up.</p>
              </section>
            )}
            {request && !t!.private && (
              <form
                className="share"
                onSubmit={(event) => {
                  event.preventDefault();
                  act(id, "share", { text: evidence }).then((done) => done && setEvidence(""));
                }}
              >
                <h2 className="label">After the step</h2>
                <input name="evidence" placeholder={`Nonsecret result for ${request.by}`} value={evidence} onChange={(e) => setEvidence(e.target.value)} />
                <button className="btn" disabled={!evidence.trim()}>
                  Share
                </button>
                <p>
                  Sends {request.by} only the line you write here and closes the request{returnsTo === request.by ? `; control goes back to ${request.by}` : ""}.
                </p>
              </form>
            )}
          </aside>
        )}
      </div>
    </section>
  );
}
