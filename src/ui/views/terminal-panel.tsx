import { useContext, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { terminalRequest } from "../../apps/components/terminals.ts";
import type { TerminalInfo } from "../api.ts";
import { Live } from "../facts.ts";
import { session } from "../identity.ts";
import { SessionSearch, TerminalView } from "../terminal.tsx";
import { launchRoot } from "../view-root.ts";
import type { PanelProps } from "./app-panel.tsx";
import { Workspace } from "./host.tsx";

type Request = typeof terminalRequest._zod.output;

function Target({
  matches,
  change,
  connect,
}: {
  matches: TerminalInfo[];
  change: () => void;
  connect: (id: string) => void;
}) {
  const selected = matches.length === 1 ? matches[0] : undefined;
  return (
    <>
      {selected ? (
        <div className="term-target">
          <b>
            {selected.foreground} · {selected.id.slice(0, 8)}
          </b>
          <code>{selected.cwd}</code>
          <p>
            Opened by {selected.opened_by} · {selected.private ? "private input" : "public screen"}
          </p>
        </div>
      ) : (
        <p role="status">{matches.length ? "Ambiguous terminal ID" : "Terminal not live"}</p>
      )}
      <div className="term-picker-head">
        <button type="button" className="btn" onClick={change}>
          Other sessions
        </button>
        {selected && (
          <button type="button" className="btn primary" onClick={() => connect(selected.id)}>
            Connect
          </button>
        )}
      </div>
    </>
  );
}

function Picker({
  proposal,
  change,
  connect,
}: {
  proposal: Request;
  change: () => void;
  connect: (id: string) => void;
}) {
  const { state } = useContext(Workspace);
  const live = useContext(Live);
  const sessions = state?.terminals ?? [];
  const home = proposal.cwd ?? launchRoot(state);
  const target = proposal.id;
  return (
    <>
      <p>
        Minimize to return only the session ID and leave it running. The program in the terminal can read what you type.
      </p>
      {proposal.input && (
        <div className="term-offer">
          <div>
            <span>App suggestion · not sent automatically</span>
            <code dir="ltr">{proposal.input}</code>
          </div>
        </div>
      )}
      {!live ? (
        <p role="status">Host disconnected</p>
      ) : target ? (
        <Target matches={sessions.filter((t) => t.id.startsWith(target))} change={change} connect={connect} />
      ) : (
        <SessionSearch id="" sessions={sessions} home={home} side visit={connect} />
      )}
    </>
  );
}

// A frame may ask to show the picker, never to attach as this tab. Even a named session
// needs a human press here before mounting a controller (which can focus and resize).
export default function TerminalPanel({ request, close }: PanelProps) {
  const [proposal, setProposal] = useState(() => terminalRequest.safeParse(request).data);
  const [id, setId] = useState<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  const owner = session()?.person.role === "owner";
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  function change() {
    // Switching sessions also discards the app's proposal for the first one.
    setProposal({});
    setId(undefined);
  }
  const dismiss = () => dialog.current?.close();
  const open = owner && proposal && id;
  return createPortal(
    <dialog
      ref={dialog}
      className={open ? "term-panel" : "term-picker term-panel-picker"}
      aria-label="Host terminal"
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" && event.shiftKey) dismiss();
      }}
      onCancel={(event) => {
        if (document.activeElement?.closest(".xterm")) event.preventDefault();
      }}
      onClose={() => {
        if (!dialog.current?.open) close(id);
      }}
    >
      {open ? (
        <TerminalView key={id} id={id} onClose={dismiss} panel={{ change, input: proposal.input }} />
      ) : (
        <>
          <div className="term-picker-head">
            <h2>Host terminal</h2>
            <button type="button" className="btn" onClick={dismiss}>
              Cancel
            </button>
          </div>
          {owner && proposal ? (
            <Picker proposal={proposal} change={change} connect={setId} />
          ) : (
            <p role="alert">{owner ? "Invalid terminal request." : "Only an owner can use host terminals."}</p>
          )}
        </>
      )}
    </dialog>,
    document.body,
  );
}
