import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import type { TerminalInfo, ViewerEvent } from "../pty.ts";

// This browser view's identity as a terminal controller. It survives a reload of this tab and is shared with no one.
const view =
  sessionStorage.getItem("terminal-view") ??
  (() => {
    const id = crypto.randomUUID();
    sessionStorage.setItem("terminal-view", id);
    return id;
  })();

async function act(id: string, action: string, body: Record<string, unknown> = {}) {
  const response = await fetch(`/api/terminals/${id}/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ view, ...body }),
  });
  if (!response.ok) alert((await response.json()).error);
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

export function TerminalList({ terminals, selected, onSelect }: { terminals: TerminalInfo[]; selected: string | null; onSelect: (id: string) => void }) {
  async function openTerminal() {
    const response = await fetch("/api/terminals", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ view }) });
    const result = await response.json();
    if (!response.ok) return alert(result.error);
    onSelect(result.id);
  }
  return (
    <>
      <p className="label">Terminals</p>
      {terminals.map((t) => (
        <button key={t.id} className={`terminal ${t.id === selected ? "selected" : ""}`} onClick={() => onSelect(t.id)}>
          {t.id.slice(0, 8)} · {t.private ? "private" : `control ${t.controller ?? "free"}`}
        </button>
      ))}
      <button onClick={openTerminal}>Open terminal</button>
    </>
  );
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
    const terminal = new Terminal({ convertEol: false });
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
    window.addEventListener("resize", fitAndResize);
    return () => {
      window.removeEventListener("resize", fitAndResize);
      events.close();
      terminal.dispose();
    };
  }, [id]);

  const t = state?.terminal;
  return (
    <section className="terminal-view">
      <div className="bar">
        <b>Terminal {id}</b>
        {t && (
          <span className="label">
            host {t.host} ({t.host_id}) · opened in {t.cwd} by {t.opened_by} · foreground {state.foreground}
          </span>
        )}
        <span className="control">
          {gone ? "gone" : t?.private ? "PRIVATE INPUT ACTIVE" : `control: ${t?.controller ?? "free"}${state?.you ? " (this view)" : ""}`}
        </span>
        <button onClick={onClose}>Close view</button>
      </div>
      {gone && <p className="error">{gone}</p>}
      {t?.private_requested && !t.private && (
        <p className="request">
          {t.private_requested.by} asks for a private step: {t.private_requested.reason}
        </p>
      )}
      <div className="xterm-box" ref={box} />
      {t && !gone && (
        <div className="bar">
          {state.you ? (
            <>
              <button onClick={() => act(id, "input", { data: "\x03" })}>Send Ctrl-C</button>
              {!t.private && <button onClick={() => act(id, "release")}>Give control back</button>}
              {t.private ? (
                <button onClick={() => act(id, "public")}>End private input</button>
              ) : (
                <button
                  onClick={() =>
                    confirm(`Start private input in terminal ${id} on host ${t.host}, foreground ${state.foreground}? Agents and other views see nothing until you end it.`) &&
                    act(id, "private").then(() => term.current?.focus())
                  }
                >
                  Start private input
                </button>
              )}
            </>
          ) : (
            <button onClick={() => act(id, "take")}>Take control</button>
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
              <input name="evidence" placeholder={`nonsecret completion evidence for ${t.private_requested.by}`} />
              <button>Share</button>
            </form>
          )}
          <button onClick={() => confirm(`Hang up terminal ${id} and kill its processes?`) && act(id, "hangup")}>Hang up</button>
        </div>
      )}
    </section>
  );
}
