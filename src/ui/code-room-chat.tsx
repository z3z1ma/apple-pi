import { messageEnterHint, tapToSend } from "./mobile-writing.ts";
import { memo, useLayoutEffect, useMemo, useReducer, useRef } from "react";
import { roomChatCapacity, roomChatLimit, type RoomMessage } from "../core/code-room.ts";
import type { RoomClient } from "./code-room-client.ts";
import type { RoomChatState } from "./code-room-chat-state.ts";
import { CodeIcon } from "./codebase-tools.tsx";
import "./code-room-chat.css";

type Props = { client: RoomClient };

export function RoomChatToggle({ client: { chat } }: Props) {
  if (!chat.available) return null;
  return (
    <button
      className="btn small room-chat-toggle"
      aria-expanded={chat.open}
      title="Session chat"
      onClick={(event) => {
        const room = event.currentTarget.closest(".code-room");
        chat.toggle();
        if (chat.open)
          requestAnimationFrame(() => room?.querySelector<HTMLTextAreaElement>("textarea.room-chat-input")?.focus());
      }}
    >
      <CodeIcon name="chat" /> Chat
      {chat.unread > 0 && <span aria-label={`${chat.unread} unread`}>{chat.unread}</span>}
    </button>
  );
}

const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const Message = memo(function Message({
  message,
  self,
  client,
  busy,
}: Props & { message: RoomMessage; self: boolean; busy: boolean }) {
  const { name, peer, color, time, text, path, line } = message;
  return (
    <article data-message={message.id}>
      <div className="room-chat-by" title={`${name} · ${peer}`}>
        <i style={{ backgroundColor: color }} />
        <bdi>{self ? "You" : name}</bdi>
        {!self && <small>{peer}</small>}
        {time <= 8.64e15 && <time title={new Date(time).toLocaleString()}>{clock.format(time)}</time>}
      </div>
      <p dir="auto">{text}</p>
      {path && line && (
        <button
          className="room-chat-ref"
          disabled={busy}
          title={`Go to ${path}:${line}`}
          onClick={(event) => {
            const drawer = event.currentTarget.closest(".room-chat");
            if (drawer && getComputedStyle(drawer).position === "absolute") client.chat.toggle();
            client.jump(path, line);
          }}
        >
          <bdi>{path}</bdi>:{line} ↗
        </button>
      )}
    </article>
  );
});

function atBottom(node: HTMLElement) {
  return node.scrollHeight - node.clientHeight - node.scrollTop < 12;
}

// Save a message-relative position: the rolling window can trim older rows
// while the reader is scrolled up, in another tab or in a different split.
function remember(node: HTMLElement, chat: RoomChatState) {
  if (!node.clientHeight) return;
  if (atBottom(node)) {
    chat.anchor = undefined;
    if (!document.hidden) chat.read();
    return;
  }
  const top = node.scrollTop;
  for (const article of node.querySelectorAll("article")) {
    if (article.offsetTop + article.offsetHeight > top) {
      chat.anchor = { id: article.dataset.message!, offset: top - article.offsetTop };
      return;
    }
  }
}

function restorePosition(node: HTMLElement, chat: RoomChatState) {
  if (!node.clientHeight) return;
  const { anchor } = chat;
  if (anchor) {
    const article = node.querySelector<HTMLElement>(`[data-message="${anchor.id}"]`);
    node.scrollTop = article ? article.offsetTop + anchor.offset : 0;
  } else node.scrollTop = node.scrollHeight;
  remember(node, chat);
}

function History({ client }: Props) {
  const log = useRef<HTMLDivElement>(null);
  const { chat } = client;
  const { messages } = chat;
  const busy = !!client.blocked || client.switching;
  useLayoutEffect(() => {
    const node = log.current!;
    const restore = () => restorePosition(node, chat);
    restore();
    const observer = new ResizeObserver(restore);
    observer.observe(node);
    document.addEventListener("visibilitychange", restore);
    return () => {
      document.removeEventListener("visibilitychange", restore);
      observer.disconnect();
    };
  }, [chat, messages]);
  return (
    <>
      <div
        ref={log}
        role="log"
        aria-label="Session messages"
        tabIndex={0}
        onScroll={(event) => remember(event.currentTarget, chat)}
      >
        <div className="room-chat-info">
          Shared with people in this session. Up to {roomChatCapacity} recent messages, until the session ends.
        </div>
        {!messages.length && <p className="room-chat-welcome">Ask a question or attach a line from the editor.</p>}
        {messages.map((message) => (
          <Message
            key={message.id}
            message={message}
            self={message.key === client.doc?.view.key}
            client={client}
            busy={busy}
          />
        ))}
      </div>
      {chat.unread > 0 && (
        <button
          className="btn small room-chat-new"
          onClick={() => {
            chat.anchor = undefined;
            log.current!.scrollTop = log.current!.scrollHeight;
            chat.read();
          }}
        >
          ↓ {chat.unread} new
        </button>
      )}
    </>
  );
}

function canSend(client: RoomClient) {
  const { chat } = client;
  if (chat.sending || !chat.draft.trim() || client.ended) return false;
  return !chat.place || (!client.switching && !client.blocked && chat.place.path === client.doc?.view.path);
}

function Composer({ client }: Props) {
  const { chat } = client;
  const input = useRef<HTMLTextAreaElement>(null);
  const [, redraw] = useReducer((n) => n + 1, 0);
  function edit(text: string, place: RoomChatState["place"]) {
    chat.edit(text, place);
    redraw();
  }
  function submit() {
    if (!canSend(client)) return;
    input.current?.focus();
    void chat.send((outgoing) => client.sendChat(outgoing));
  }
  return (
    <div className="room-chat-compose">
      {chat.error && <p role="alert">{chat.error}</p>}
      <textarea
        className="room-chat-input"
        enterKeyHint={messageEnterHint}
        ref={input}
        rows={2}
        aria-label="Message everyone in the session"
        placeholder="Message everyone…"
        readOnly={chat.sending}
        maxLength={roomChatLimit}
        value={chat.draft}
        onChange={(event) => edit(event.target.value, chat.place)}
        onKeyDown={(event) => {
          if (
            tapToSend ||
            event.key !== "Enter" ||
            event.shiftKey ||
            event.nativeEvent.isComposing ||
            event.keyCode === 229
          )
            return;
          event.preventDefault();
          submit();
        }}
      />
      <div>
        <Attach
          client={client}
          change={(place) => {
            edit(chat.draft, place);
            input.current?.focus();
          }}
        />
        <button
          className="btn small primary"
          title={tapToSend ? undefined : "Enter to send · Shift+Enter for a new line"}
          disabled={!canSend(client)}
          onClick={submit}
        >
          {chat.sending ? "Sending…" : chat.error ? "Retry" : "Send"}
        </button>
      </div>
      {chat.place && chat.place.path !== client.doc?.view.path && (
        <p>Reopen the attached file or remove the link to send.</p>
      )}
      {chat.draft.length >= roomChatLimit - 100 && (
        <p role="status">{roomChatLimit - chat.draft.length} characters left</p>
      )}
    </div>
  );
}

function Attach({ client, change }: Props & { change: (place: RoomChatState["place"]) => void }) {
  const { chat, doc, selection } = client;
  const text = doc?.buffer.text ?? "";
  const line = useMemo(() => text.slice(0, selection.head).split("\n").length, [text, selection.head]);
  const place = chat.place ?? { path: doc?.view.path, line };
  const path = place.path;
  if (!path) return null;
  const label = `${chat.place ? "Remove" : "Attach"} ${path}:${place.line}`;
  return (
    <button
      className="room-chat-ref"
      aria-label={label}
      title={label}
      aria-pressed={!!chat.place}
      disabled={chat.sending}
      onClick={() => change(chat.place ? undefined : { path, line })}
    >
      <CodeIcon name="attach" /> <bdi>{path.split("/").at(-1)}</bdi>:{place.line}
      {chat.place && " ×"}
    </button>
  );
}

export function RoomChat({ client }: Props) {
  const { chat } = client;
  const drawer = useRef<HTMLElement>(null);
  function close() {
    drawer.current?.closest(".code-room")?.querySelector<HTMLButtonElement>(".room-chat-toggle")?.focus();
    chat.toggle();
  }
  if (!chat.available || !chat.open) return null;
  return (
    <aside
      className="room-chat"
      aria-label="Session chat"
      ref={drawer}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.stopPropagation();
        close();
      }}
    >
      <header>
        <strong>Session chat</strong>
        <button className="btn small" aria-label="Close session chat" title="Close (Esc)" onClick={close}>
          ×
        </button>
      </header>
      <History client={client} />
      <Composer client={client} />
    </aside>
  );
}
