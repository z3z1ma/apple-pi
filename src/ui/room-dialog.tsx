import { useId, useRef, useState, type ReactNode } from "react";
import type { RoomAction } from "../core/code-room.ts";
import { CodeIcon } from "./codebase-tools.tsx";
import "./code-room-controls.css";

const actionNotices: Partial<Record<RoomAction["type"], string>> = {
  remove: "Agent access removed.",
  revoke: "Machine invite revoked.",
  invite: "Invitations sent.",
  add: "File shared with the session.",
};

export function RoomDialog<Action extends { type: RoomAction["type"] }>(props: {
  label: string;
  description: string;
  trigger: ReactNode;
  heading: string;
  className?: string;
  current: string | undefined;
  act: (action: Action) => Promise<void>;
  children: (act: (action: Action) => Promise<void>, close: () => void) => ReactNode;
  footer: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [open, show] = useState(false);
  const [pending, wait] = useState(false);
  const [error, fail] = useState("");
  const [notice, notify] = useState("");

  function close() {
    dialog.current?.close();
  }
  function launch() {
    fail("");
    notify("");
    show(true);
    dialog.current?.showModal();
  }
  async function act(action: Action) {
    wait(true);
    notify("");
    fail("");
    try {
      await props.act(action);
      const message = actionNotices[action.type];
      if (message) notify(message);
      if (action.type === "create" || (action.type === "end" && props.current)) close();
    } catch (reason) {
      fail(reason instanceof Error ? reason.message : String(reason));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <button
        className={`btn small room-control-trigger ${props.className ?? ""}`}
        aria-label={props.label}
        aria-description={props.description}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={props.description}
        onClick={launch}
      >
        <CodeIcon name="sessions" />
        {props.trigger}
      </button>
      <dialog
        className="room-controls room-sessions"
        ref={dialog}
        aria-labelledby={title}
        onClose={() => show(false)}
        onCancel={(event) => {
          if (pending) event.preventDefault();
        }}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <header>
          <h2 id={title}>{props.heading}</h2>
          <button className="btn small" disabled={pending} onClick={close}>
            Close
          </button>
        </header>
        {open && (
          <>
            <div className="room-control-body" key={props.current}>
              <fieldset disabled={pending}>{props.children(act, close)}</fieldset>
            </div>
            <footer>
              {error && <p role="alert">{error}</p>}
              <p role="status">{pending ? "Updating session…" : notice}</p>
              <p>{props.footer}</p>
            </footer>
          </>
        )}
      </dialog>
    </>
  );
}
