import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { AgentMenuTrigger } from "./agent-menu.tsx";
import { togglePin } from "./attention.ts";
import { focusOf } from "./facts.ts";
import { InertProse } from "./inert-prose.tsx";
import { Mark } from "./marks.tsx";
import type { Conversation, ConversationFilter } from "./mobile-rows.ts";
import { wordsOf } from "./record-facts.ts";
import { useSharedRecord } from "./remote-transcript.ts";
import { summary } from "./reply-summary.ts";
import { go } from "./route.ts";
import { When } from "./time.tsx";
import "./mobile-conversations.css";

function preview(row: Conversation) {
  if (row.peer && !row.live) return "Machine unavailable";
  if (row.record?.last_text) return summary(row.record.last_text) || "View latest reply";
  if (row.shared === "contact") return "Message only";
  if (row.shared) return summary(row.hint || "") || "Shared conversation";
  return fallback(row);
}

function fallback(row: Conversation) {
  const task = row.state && focusOf(row.state, row.name);
  return summary(row.record?.purpose || task?.title || row.hint || "") || row.cwd?.split("/").at(-1) || "No reply yet";
}

function Badge({ row }: { row: Conversation }) {
  if (!row.unread) return null;
  return (
    <span className="conversation-unread" role="img" aria-label={`${row.unread} unread`}>
      {row.unread > 99 ? "99+" : row.unread}
    </span>
  );
}

function useHold(peek: () => void, path: string) {
  const press = useRef<{ stop: () => void; x: number; y: number }>(undefined);
  const held = useRef(false);
  function cancel() {
    press.current?.stop();
    press.current = undefined;
  }
  useEffect(() => cancel, []);
  return {
    onPointerDown(event: PointerEvent) {
      cancel();
      held.current = false;
      if (!event.isPrimary || event.button !== 0) return;
      const timer = window.setTimeout(() => {
        cancel();
        held.current = true;
        peek();
      }, 460);
      window.addEventListener("blur", cancel);
      function stop() {
        clearTimeout(timer);
        window.removeEventListener("blur", cancel);
      }
      press.current = { stop, x: event.clientX, y: event.clientY };
    },
    onPointerMove(event: PointerEvent) {
      const start = press.current;
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 9) cancel();
    },
    onPointerLeave: cancel,
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onContextMenu(event: React.MouseEvent) {
      event.preventDefault();
      cancel();
      if (!held.current) {
        held.current = true;
        peek();
      }
    },
    onClick(event: React.MouseEvent) {
      // Some touch browsers synthesize a click on release, even after contextmenu.
      if (!event.detail || !held.current) go(path);
    },
  };
}

function ConversationCopy({ row }: { row: Conversation }) {
  const at = row.record?.last_text_at ?? row.record?.created_at;
  return (
    <span className="conversation-copy">
      <span>
        <bdi>{row.name}</bdi>
        {row.peer && <small>{row.machine}</small>}
        {row.archived && <small>On leave</small>}
        {at && <When at={at} />}
      </span>
      <span>
        <span dir="auto">{preview(row)}</span>
        {row.needs && <strong>Needs me</strong>}
        <Badge row={row} />
      </span>
    </span>
  );
}

function ConversationRow({ row }: { row: Conversation }) {
  const [peeking, setPeeking] = useState(false);
  const canPeek = !!row.record || (row.live && row.shared === "readable");
  const hold = useHold(() => setPeeking(true), row.path);
  return (
    <div className="mobile-conversation" data-unread={!!row.unread} data-agent-key={row.key}>
      <button
        className="conversation-open"
        disabled={!!row.peer && !row.live}
        {...(canPeek ? hold : { onClick: () => go(row.path) })}
      >
        <Mark state={row.state} name={row.name} id={row.markId} needs={row.needs} />
        <ConversationCopy row={row} />
      </button>
      {canPeek && (
        <AgentMenuTrigger id={`conversation-${row.key}`} name={row.name}>
          {(close) => (
            <>
              <button
                role="menuitem"
                onClick={() => {
                  close();
                  setPeeking(true);
                }}
              >
                Peek
              </button>
              {row.record && (
                <button
                  role="menuitem"
                  disabled={!row.live}
                  onClick={() => {
                    close();
                    void togglePin(row.record!, row.peer);
                  }}
                >
                  {row.pinned ? "Unpin" : "Pin"}
                </button>
              )}
            </>
          )}
        </AgentMenuTrigger>
      )}
      {/* Moving a row in the DOM would evict a nested dialog from the top layer. */}
      {canPeek && peeking && createPortal(<Peek row={row} close={() => setPeeking(false)} />, document.body)}
    </div>
  );
}

// Do not mount the record, live room or interactive views. For a collaborator,
// only a deliberate Peek fetches a shared transcript; a refusal removes it.
function SharedReply({ peer, id }: { peer: string; id: string }) {
  const { entries, error } = useSharedRecord({ peer, id }, false);
  if (!entries) return <p role="status">{error ? "Preview unavailable" : "Loading preview…"}</p>;
  for (let i = entries.length - 1; i >= 0; i--) {
    const { entry } = entries[i]!;
    if (entry.type !== "message" || entry.message.role !== "assistant") continue;
    const text = wordsOf(entry.message);
    if (text)
      return (
        <>
          <When at={entry.timestamp} />
          <InertProse text={text} />
        </>
      );
  }
  return <p>No reply in the latest shared entries.</p>;
}

function Peek({ row, close }: { row: Conversation; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  // Chrome can deliver the long press's synthetic click to the *new* button
  // under the finger. Only accept pointer clicks that started in this dialog.
  const pressed = useRef(false);
  useLayoutEffect(() => {
    dialog.current!.showModal();
  }, []);
  return (
    <dialog
      className="conversation-peek"
      ref={dialog}
      aria-label={`Peek at ${row.name}`}
      onClose={close}
      onPointerDownCapture={() => {
        pressed.current = true;
      }}
      onClickCapture={(event) => {
        if (event.detail && !pressed.current) {
          event.preventDefault();
          event.stopPropagation();
        }
        pressed.current = false;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
    >
      <header>
        <Mark state={row.state} name={row.name} id={row.markId} />
        <div>
          <bdi>{row.name}</bdi>
          <p>{[row.cwd?.split("/").at(-1), row.peer && row.machine].filter(Boolean).join(" · ")}</p>
        </div>
        {row.record?.last_text_at && <When at={row.record.last_text_at} />}
        <button aria-label="Close preview" onClick={() => dialog.current?.close()}>
          ×
        </button>
      </header>
      <div className="conversation-reply" tabIndex={0}>
        {row.shared && row.peer ? (
          <SharedReply peer={row.peer} id={row.id} />
        ) : row.record?.last_text ? (
          <InertProse text={row.record.last_text} />
        ) : (
          <p>No reply yet.</p>
        )}
      </div>
      <footer>
        <button
          className="btn primary"
          disabled={!!row.peer && !row.live}
          onClick={() => {
            dialog.current?.close();
            go(row.path);
          }}
        >
          Open conversation
        </button>
        <p>Preview · Unread status preserved</p>
      </footer>
    </dialog>
  );
}

export function MobileConversations({
  rows,
  query,
  filter,
}: {
  rows: Conversation[];
  query: string;
  filter: ConversationFilter;
}) {
  if (!rows.length)
    return query.trim() ? null : (
      <p className="empty" role="status">
        {filter === "needs"
          ? "No agents need you right now."
          : filter === "unread"
            ? "No unread conversations."
            : "No conversations yet."}
      </p>
    );
  return (
    <div className="mobile-conversations">
      {rows.map((row, index) => (
        <div key={row.key}>
          {index === 0 && query.trim() ? (
            <h2>Agents</h2>
          ) : (
            !query.trim() && rows[index - 1]?.pinned !== row.pinned && <h2>{row.pinned ? "Pinned" : "Recent"}</h2>
          )}
          <ConversationRow row={row} />
        </div>
      ))}
    </div>
  );
}
