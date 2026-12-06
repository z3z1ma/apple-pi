import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import * as api from "./api.ts";
import type { TerminalInfo, ViewerEvent } from "./api.ts";
import { Path } from "./instruments.tsx";
import { ask } from "./shell.tsx";
import "./terminal.css";

// This page load's identity as a terminal controller, held only in memory: a reload or a duplicated tab is a new view.
const view = crypto.randomUUID();

const act = (id: string, action: string, body: Record<string, unknown> = {}) => api.terminalAction(id, view, action, body);

export async function openTerminal() {
  return (await api.openTerminal(view))?.id;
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
      fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
      fontSize: 13,
      theme: { background: "#0e1217", foreground: "#ced8e2", cursor: "#ced8e2", selectionBackground: "#2e3a48" },
    });
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.open(box.current!);
    term.current = terminal;
    fit.current = fitAddon;
    terminal.onData((data) => you.current && act(id, "input", { data }));
    const abort = new AbortController();
    api.watchTerminal(id, view, (event) => {
      if (event.type === "data") terminal.write(event.data);
      else if (event.type === "reset") {
        terminal.reset();
        terminal.write(event.screen);
      } else if (event.type === "gone") {
        setGone(event.reason);
        abort.abort();
      } else {
        const gained = event.you && !you.current;
        you.current = event.you;
        setState(event);
        if (gained) fitAndResize();
        else if (!event.you) terminal.resize(event.terminal.cols, event.terminal.rows);
      }
    }, abort.signal);
    const resized = new ResizeObserver(fitAndResize);
    resized.observe(box.current!);
    return () => {
      resized.disconnect();
      abort.abort();
      terminal.dispose();
    };
  }, [id]);

  const t = state?.terminal;
  const control = gone ? "gone" : t?.private ? "Private input active" : `Control: ${t?.controller ?? "free"}${state?.you ? " (this view)" : ""}`;
  return (
    <section className={`terminal-view${t?.private ? " private" : ""}`}>
      <header className="viewhead">
        <div className="titles">
          <h1 title={id}>Terminal {id.slice(0, 8)}</h1>
        {t && (
          <p className="fact-line">
            <span>host {t.host}</span>
            <Path value={t.cwd} />
            <span>opened by {t.opened_by}</span>
            <span>foreground {state.foreground}</span>
          </p>
        )}
        </div>
        <div className="actions">
          <button className="btn" onClick={onClose} title="Close this view; the terminal keeps running">Close view</button>
          {t && !gone && (
            <button
              className="btn stop"
              onClick={async () => (await ask(`Hang up terminal ${id.slice(0, 8)}?`, `On host ${t.host}. Its shell and every process in it are killed.`, "Hang up")) && act(id, "hangup")}
            >
              Hang up
            </button>
          )}
        </div>
      </header>
      <div className="term-wrap">
      <div className="term-bar">
        <span className={`control${state?.you ? " you" : ""}`}>{control}</span>
        {t && <span>{t.cols}×{t.rows}</span>}
      </div>
      {gone && <p className="banner error">This terminal is gone: {gone}</p>}
      {t?.private && <p className="banner private">Private input is on. No agent, view or record sees what you type or what appears here; only a marker is kept.</p>}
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
              <button className="btn" onClick={() => act(id, "input", { data: "\x03" })}>Send Ctrl-C</button>
              {!t.private && <button className="btn" onClick={() => act(id, "release")}>Give control back</button>}
              {t.private ? (
                <button className="btn primary" onClick={() => act(id, "public")}>End private input</button>
              ) : (
                <button
                  className="btn"
                  onClick={async () =>
                    (await ask(`Start private input in terminal ${id.slice(0, 8)}?`, `Host ${t.host}, foreground ${state.foreground}. Agents and other views see nothing until you end it.`, "Start private input")) &&
                    act(id, "private").then(() => term.current?.focus())
                  }
                >
                  Start private input
                </button>
              )}
            </>
          ) : (
            <button className="btn primary" onClick={() => act(id, "take")}>Take control</button>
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
              <button className="btn">Share</button>
            </form>
          )}
        </div>
      )}
      </div>
    </section>
  );
}
