import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import type { TerminalInfo, ViewerEvent } from "../pty.ts";
import { post } from "./api.ts";
import { Path } from "./instruments.tsx";

// This browser view's identity as a terminal controller. It survives a reload of this tab and is shared with no one.
const view =
  sessionStorage.getItem("terminal-view") ??
  (() => {
    const id = crypto.randomUUID();
    sessionStorage.setItem("terminal-view", id);
    return id;
  })();

const act = (id: string, action: string, body: Record<string, unknown> = {}) => post(`/api/terminals/${id}/${action}`, { view, ...body });

export async function openTerminal() {
  return (await post("/api/terminals", { view }))?.id as string | undefined;
}

export function useSelectedTerminal() {
  const [id, setId] = useState(sessionStorage.getItem("terminal-selected"));
  const select = (next: string | null) => {
    if (next) sessionStorage.setItem("terminal-selected", next);
    else sessionStorage.removeItem("terminal-selected");
    setId(next);
  };
  return [id, select] as const;
}

export function controlLabel(t: TerminalInfo) {
  return t.private ? "private input" : t.controller ? `${t.controller} controls` : "free";
}

export function TerminalView({ id, onClose }: { id: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<Extract<ViewerEvent, { type: "state" }>>();
  const [gone, setGone] = useState<string>();
  const you = useRef(false);
  const term = useRef<Terminal>(null);
  const fit = useRef<FitAddon>(null);

  const fitAndResize = () => {
    if (!you.current || !fit.current) return;
    fit.current.fit();
    act(id, "resize", { cols: term.current!.cols, rows: term.current!.rows });
  };

  useEffect(() => {
    const terminal = new Terminal({
      convertEol: false,
      fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
      fontSize: 12.5,
      theme: { background: "#141414", foreground: "#e4e1da", cursor: "#e4e1da", selectionBackground: "#3a4a7a" },
    });
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.open(box.current!);
    term.current = terminal;
    fit.current = fitAddon;
    terminal.onData((data) => you.current && act(id, "input", { data }));
    const events = new EventSource(`/api/terminals/${id}/stream?view=${view}`);
    events.onmessage = (message) => {
      const event: ViewerEvent = JSON.parse(message.data);
      if (event.type === "data") terminal.write(event.data);
      else if (event.type === "reset") {
        terminal.reset();
        terminal.write(event.screen);
      } else if (event.type === "gone") {
        setGone(event.reason);
        events.close();
      } else {
        const gained = event.you && !you.current;
        you.current = event.you;
        setState(event);
        if (gained) fitAndResize();
        else if (!event.you) terminal.resize(event.terminal.cols, event.terminal.rows);
      }
    };
    const resized = new ResizeObserver(fitAndResize);
    resized.observe(box.current!);
    return () => {
      resized.disconnect();
      events.close();
      terminal.dispose();
    };
  }, [id]);

  const t = state?.terminal;
  const control = gone ? "gone" : t?.private ? "Private input active" : `Control: ${t?.controller ?? "free"}${state?.you ? " (this view)" : ""}`;
  return (
    <section className={`place terminal-view${t?.private ? " private" : ""}`}>
      <header className="place-head">
        <div className="title">
          <span className="kicker">Terminal</span>
          <h1 className="mono" title={id}>{id.slice(0, 8)}</h1>
          <span className={`control${state?.you ? " you" : ""}`}>{control}</span>
        </div>
        {t && (
          <p className="facts">
            <span>host {t.host}</span>
            <Path value={t.cwd} />
            <span>opened by {t.opened_by}</span>
            <span>foreground {state.foreground}</span>
          </p>
        )}
        <div className="actions">
          <button onClick={onClose} title="Close this view; the terminal keeps running">Close view</button>
          {t && !gone && <button className="stop" onClick={() => confirm(`Hang up terminal ${id.slice(0, 8)} on host ${t.host} and kill its processes?`) && act(id, "hangup")}>Hang up</button>}
        </div>
      </header>
      {gone && <p className="banner error">This terminal is gone: {gone}</p>}
      {t?.private && <p className="banner private">Private input. Agents, other views and records see nothing until you end it.</p>}
      {t?.private_requested && !t.private && (
        <p className="banner request">
          {t.private_requested.by} asks for a private step: {t.private_requested.reason}
        </p>
      )}
      <div className="xterm-box" ref={box} />
      {t && !gone && (
        <div className="terminal-actions">
          {state.you ? (
            <>
              <button onClick={() => act(id, "input", { data: "\x03" })}>Send Ctrl-C</button>
              {!t.private && <button onClick={() => act(id, "release")}>Give control back</button>}
              {t.private ? (
                <button className="primary" onClick={() => act(id, "public")}>End private input</button>
              ) : (
                <button
                  onClick={() =>
                    confirm(`Start private input in terminal ${id.slice(0, 8)} on host ${t.host}, foreground ${state.foreground}? Agents and other views see nothing until you end it.`) &&
                    act(id, "private").then(() => term.current?.focus())
                  }
                >
                  Start private input
                </button>
              )}
            </>
          ) : (
            <button className="primary" onClick={() => act(id, "take")}>Take control</button>
          )}
          {t.private_requested && !t.private && (
            <form
              className="share"
              onSubmit={(event) => {
                event.preventDefault();
                const input = event.currentTarget.elements.namedItem("evidence") as HTMLInputElement;
                act(id, "share", { text: input.value }).then(() => (input.value = ""));
              }}
            >
              <input name="evidence" placeholder={`Nonsecret result for ${t.private_requested.by}`} />
              <button>Share</button>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
