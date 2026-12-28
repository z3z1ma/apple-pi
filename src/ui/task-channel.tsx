import {
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import { channelMentions } from "../core/channel-mentions.ts";
import { type HostState, operation, type TrajectoryInfo } from "./api.ts";
import { searchRoster } from "./agent-search.ts";
import { Live, primaryAgents } from "./facts.ts";
import { draftStore, EMPTY, type Message } from "./drafts.ts";
import {
  AttachmentButton,
  clipboardFiles,
  ComposerAttachments,
  useComposerAttachments,
} from "./composer-attachments.tsx";
import { messageEnterHint, tapToSend } from "./mobile-writing.ts";
import { Mark } from "./marks.tsx";
import { RefChip } from "./words.tsx";
import "./task-channel.css";

// Resolve at the edit, never on submit. Even if an agent retires and its name
// is reused while this draft is parked, keep the original identity until removed.
function edit(message: Message, text: string, agents: TrajectoryInfo[]) {
  const pinned = Object.entries(message.recipientIds ?? {}).map(([name, id]) => ({ name, id }));
  const mentions = channelMentions(text, [...agents, ...pinned]);
  const ids = new Map(pinned.map(({ name, id }) => [name, id]));
  const recipientIds = Object.fromEntries(mentions.map(({ name, id }) => [name, ids.get(name) ?? id]));
  if (!text && !message.attachments.length && !message.refs.length) return EMPTY;
  return { ...message, text, recipientIds };
}

function completion(text: string, caret: number) {
  if (caret < 0) return;
  const token = /@([\p{L}\p{N}_.-]*)$/u.exec(text.slice(0, caret));
  if (!token) return;
  const start = token.index;
  const end = caret + /^[\p{L}\p{N}_.-]*/u.exec(text.slice(caret))![0].length;
  // Let the delivery grammar decide whether this is a mention (not a URL,
  // address or code sample), even before a full name has been entered.
  const candidate = { name: "Candidate", id: "" };
  const test = text.slice(0, start) + "@Candidate" + text.slice(end);
  if (!channelMentions(test, [candidate]).some((hit) => hit.start === start)) return;
  return { start, end, query: token[1]! };
}
function usePicker(
  input: React.RefObject<HTMLTextAreaElement | null>,
  message: Message,
  agents: TrajectoryInfo[],
  members: Set<string>,
  write: (text: string) => void,
) {
  const [caret, move] = useState(-1);
  const [active, select] = useState<string>();
  const token = completion(message.text, caret);
  const options = token
    ? searchRoster(agents, token.query)
        .sort((a, b) => a.kind - b.kind || Number(members.has(b.agent.id)) - Number(members.has(a.agent.id)))
        .slice(0, 30)
    : [];
  const at = Math.max(
    0,
    options.findIndex(({ agent }) => agent.id === active),
  );
  const list = useId();
  const chosen = options[at] ? `${list}-${at}` : undefined;
  useLayoutEffect(() => {
    if (!chosen) return;
    const item = document.getElementById(chosen);
    if (!item) return;
    const box = item.parentElement!;
    box.scrollTop +=
      Math.min(0, item.getBoundingClientRect().top - box.getBoundingClientRect().top) +
      Math.max(0, item.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom);
  }, [chosen, token?.query]);
  function track(node: HTMLTextAreaElement) {
    const next = node.selectionStart === node.selectionEnd ? node.selectionStart : -1;
    if (next !== caret) select(undefined);
    move(next);
  }
  function replace(start: number, end: number, insert: string) {
    const field = input.current!;
    field.focus({ preventScroll: true });
    field.setRangeText(insert, start, end, "end");
    write(field.value);
    track(field);
  }
  function mention() {
    const field = input.current!;
    const start = field.selectionStart;
    replace(start, field.selectionEnd, start && !/\s/.test(field.value[start - 1]!) ? " @" : "@");
  }
  function pick(name: string) {
    if (token) replace(token.start, token.end, "@" + name + " ");
  }
  function key(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!token) return false;
    if (event.key === "Escape") move(-1);
    else if (!options.length || event.shiftKey) return false;
    else if (event.key === "ArrowUp" || event.key === "ArrowDown")
      select(options[(at + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length]!.agent.id);
    else if (event.key === "Enter" || event.key === "Tab") pick(options[at]!.agent.name);
    else return false;
    event.preventDefault();
    return true;
  }
  return { list, chosen, token, options, at, key, mention, track, pick, close: () => move(-1) };
}

type Source = { task: number; state: HostState; posted: () => void };
function delivery(task: number, message: Message) {
  const params = {
    task,
    broadcast: true,
    message: message.text,
    to: Object.values(message.recipientIds ?? {}),
    ...(message.refs.length && { refs: message.refs }),
    ...(message.attachments.length && { attachments: message.attachments.map((f) => f.id) }),
  };
  const payload = JSON.stringify(params);
  const id = message.deliveryCheck?.payload === payload ? message.deliveryCheck.id : undefined;
  return { params, payload, id };
}
function audienceHint({ supported, live, stale, recipients, members }: ReturnType<typeof useChannel>) {
  if (!live) return "Offline · draft only";
  if (!supported) return "Update host to post quietly";
  if (stale.length) return `Remove or retype ${stale.map(([name]) => "@" + name).join(", ")} — agent changed`;
  if (recipients.length) return `Wake ${recipients.map(([name]) => "@" + name).join(", ")}`;
  return members.size ? "Quiet · @mention to wake" : "No participants · @mention to wake";
}
function DraftAlert({ stored, error, retrying, sending }: ReturnType<typeof useChannel>) {
  if (!stored || error)
    return <p role="alert">{error || "Draft is only in memory. Free tab storage before posting."}</p>;
  if (retrying && !sending)
    return <p role="alert">Post unconfirmed. Check the channel or retry without changing the draft.</p>;
  return null;
}
function accepted(status: unknown) {
  return status === "accepted" || status === "queued";
}
function useChannel({ task, state, posted }: Source) {
  const live = useContext(Live);
  const draft = draftStore(`channel:${task}`);
  const subscribe = useCallback((listener: () => void) => draft.subscribe(listener, window), [draft]);
  const snapshot = useSyncExternalStore(subscribe, draft.snapshot);
  const { message, sending } = snapshot;
  const agents = primaryAgents(state).filter((a) => !["supervisor", "workspace"].includes(a.name.toLowerCase()));
  const members = new Set(state.tasks.find((t) => t.id === task)?.participants.map((p) => p.id));
  const recipients = Object.entries(message.recipientIds ?? {});
  const stale = recipients.filter(([name, id]) => !agents.some((a) => a.id === id && a.name === name));
  const files = useComposerAttachments(draft, snapshot, (fn) => draft.save(fn(draft.snapshot().message)));
  const [error, report] = useState("");
  const write = (text: string) => {
    report("");
    draft.save(edit(draft.snapshot().message, text, agents));
  };
  const disabled =
    !state.passiveChannel ||
    !live ||
    !!sending ||
    !!stale.length ||
    files.uploading ||
    (!message.text.trim() && !message.attachments.length);
  const request = delivery(task, message);
  async function send() {
    if (disabled) return;
    const attempt = draft.begin("sending", window, message);
    if (!attempt) return;
    const { params, payload } = request;
    try {
      const id = request.id ?? crypto.randomUUID();
      if (!draft.save({ ...message, deliveryCheck: { payload, id } }, attempt.token)) {
        draft.save(message, attempt.token);
        report("Free some tab storage to save a safe retry ID.");
        return;
      }
      const result = await operation("send", { ...params, id });
      if (result && accepted(result.status)) {
        if (draft.snapshot().sending !== attempt.token) return;
        draft.save(EMPTY, attempt.token);
        files.dismiss();
        report("");
        posted();
      }
    } catch {
      // A lost receipt is not proof of failure. Keep the idempotency key.
      report("Post unconfirmed. Check the channel before retrying.");
    } finally {
      attempt.finish();
    }
  }
  return {
    agents,
    members,
    message,
    recipients,
    stale,
    files,
    write,
    disabled,
    supported: state.passiveChannel,
    live,
    sending,
    send,
    draft,
    error,
    stored: snapshot.stored,
    retrying: !!request.id,
  };
}

export function ChannelComposer(props: Source) {
  const channel = useChannel(props);
  const { agents, members, message, files, write, disabled, live, sending, send, draft } = channel;
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = usePicker(input, message, agents, members, write);
  const hint = useId();
  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing || e.keyCode === 229 || picker.key(e)) return;
    if (e.key === "Enter" && !tapToSend && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      if (!e.repeat) void send();
    }
  }
  function add(filesToAdd: File[]) {
    if (live && !sending) void files.add(filesToAdd);
  }
  return (
    <form
      className="channel-compose"
      aria-label="Post to channel"
      onSubmit={(e) => {
        e.preventDefault();
        input.current?.focus({ preventScroll: true });
        void send();
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files.length) {
          e.preventDefault();
          add(Array.from(e.dataTransfer.files));
        }
      }}
    >
      {message.refs.map((ref) => (
        <div key={ref} className="channel-reply">
          Replying to <RefChip value={ref} />
          <button
            type="button"
            className="link"
            disabled={!!sending}
            onClick={() => draft.save({ ...message, refs: [] })}
          >
            Remove
          </button>
        </div>
      ))}
      <textarea
        ref={input}
        rows={2}
        readOnly={!!sending}
        value={message.text}
        aria-label="Message the channel"
        placeholder="Message the channel"
        enterKeyHint={messageEnterHint}
        aria-describedby={hint}
        aria-autocomplete="list"
        aria-controls={picker.chosen ? picker.list : undefined}
        aria-activedescendant={picker.chosen}
        onChange={(e) => {
          write(e.currentTarget.value);
          picker.track(e.currentTarget);
        }}
        onSelect={(e) => picker.track(e.currentTarget)}
        onBlur={picker.close}
        onKeyDown={onKey}
        onPaste={(e) => {
          const items = clipboardFiles(e.clipboardData);
          if (items.length) {
            e.preventDefault();
            add(items);
          }
        }}
      />
      <ComposerAttachments
        files={message.attachments}
        remove={(id) => draft.save({ ...message, attachments: message.attachments.filter((f) => f.id !== id) })}
        uploading={files.uploading}
        error={files.error}
        dismiss={files.dismiss}
      />
      <div className="channel-actions">
        <AttachmentButton input={input} disabled={!live || !!sending || files.uploading} add={add} />
        <button
          type="button"
          className="composer-attach"
          aria-label="Mention an agent"
          title="Mention an agent"
          disabled={!!sending}
          onMouseDown={(e) => e.preventDefault()}
          onClick={picker.mention}
        >
          @
        </button>
        <span id={hint} role="status">
          {audienceHint(channel)}
        </span>
        <button
          className="btn primary"
          type="submit"
          disabled={disabled}
          title={tapToSend ? "Post" : "Enter to post · Shift+Enter for a new line"}
        >
          {sending ? "Posting…" : "Post"}
          <svg
            width="15"
            height="15"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeLinejoin="round"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <path d="m2 2 12 6-12 6 2-6zM4 8h9" />
          </svg>
        </button>
      </div>
      <DraftAlert {...channel} />
      {picker.token && (
        <div className="channel-options" role="listbox" aria-label="Mention an agent" id={picker.list}>
          {!picker.options.length && <p role="status">No matching agent</p>}
          {picker.options.map(({ agent }, i) => (
            <button
              role="option"
              type="button"
              tabIndex={-1}
              key={agent.id}
              id={`${picker.list}-${i}`}
              aria-selected={i === picker.at}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => picker.pick(agent.name)}
            >
              <Mark state={props.state} name={agent.name} size="sm" />
              <b>{agent.name}</b>
              <span>{members.has(agent.id) ? "On task" : "Other agent"}</span>
            </button>
          ))}
        </div>
      )}
    </form>
  );
}
