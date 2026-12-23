import { messageEnterHint, tapToSend } from "./mobile-writing.ts";
import { useSyncExternalStore, type FormEvent } from "react";
import { withReferences } from "../references.ts";
import { operation, type WorkResult } from "./api.ts";
import { personalKey, session } from "./identity.ts";
import { networkFrame, pane } from "./pane.ts";

// Only words and an optional retry ID survive refresh. The authenticated
// result, never a stored payload, supplies the recipient and reference.
type Draft = { text: string; attempt?: string };
type Reply = Draft & { status: string; busy?: boolean; unsaved?: boolean };
const empty: Reply = { text: "", status: "" };
const uncertain = "Send not confirmed. Retry unchanged. Editing starts a new message.";
function draft({ text, attempt }: Draft): Reply {
  return attempt ? { text, attempt, status: uncertain } : { text, status: text ? "Draft · this session" : "" };
}
function load(key: string): Reply {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (typeof saved?.text === "string" && (saved.attempt === undefined || typeof saved.attempt === "string"))
      return draft(saved);
  } catch {
    // Keep editing in memory if storage is unavailable.
  }
  return empty;
}
function save(key: string, { text, attempt }: Draft) {
  try {
    if (text) sessionStorage.setItem(key, JSON.stringify({ text, attempt }));
    else sessionStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export type ReplyDraft = {
  run: number;
  trajectory: string;
  entry: string | null;
  text: string;
  retry: boolean;
  busy: boolean;
};
const none: readonly ReplyDraft[] = Object.freeze([]);
// Retain the original JSON tuple [sessionId, trajectory_id, run_id, entry_id].
function replyPrefix() {
  return personalKey(`preview-v2:apple-pi-quick-reply:[${JSON.stringify(session()!.sessionId)},`);
}
function resultKey(prefix: string, trajectory: string, run: number, entry: string | null) {
  return prefix + JSON.stringify([trajectory, run, entry]).slice(1);
}
function identify(prefix: string, key: string) {
  try {
    const [trajectory, run, entry] = JSON.parse("[" + key.slice(prefix.length));
    if (typeof trajectory !== "string" || !trajectory || !Number.isSafeInteger(run) || run <= 0) return;
    if (entry !== null && typeof entry !== "string") return;
    if (key === resultKey(prefix, trajectory, run, entry)) return { trajectory, run, entry };
  } catch {
    // Ignore damaged keys, never infer an address from a partial tuple.
  }
  return;
}

// Scan storage once on first discovery, then update just the edited draft.
// The live registry wins over older stored words when a write exceeds quota.
function draftIndex(prefix: string, replies: Map<string, Reply>) {
  const entries = new Map<string, ReplyDraft>();
  let snapshot: readonly ReplyDraft[] | undefined;
  function update(key: string, reply: Reply) {
    snapshot = undefined;
    if (!reply.text) {
      entries.delete(key);
      return;
    }
    const target = identify(prefix, key);
    if (target)
      entries.set(key, { ...target, text: reply.text, busy: !!reply.busy, retry: !!reply.attempt && !reply.busy });
  }
  try {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith(prefix) && !replies.has(key)) update(key, load(key));
  } catch {
    // In-memory drafts remain discoverable even without tab storage.
  }
  for (const [key, reply] of replies) update(key, reply);
  return { update, list: () => (snapshot ??= entries.size ? [...entries.values()] : none) };
}

function scope(prefix: string, notify: () => void) {
  const replies = new Map<string, Reply>();
  let index: ReturnType<typeof draftIndex> | undefined;
  function read(key: string) {
    if (!replies.has(key)) replies.set(key, load(key));
    return replies.get(key)!;
  }
  function publish(key: string, next: Reply) {
    // Copy into the shell's realm so the snapshot doesn't retain a closed frame.
    const snapshot = { ...next };
    replies.set(key, snapshot);
    index?.update(key, snapshot);
    notify();
    return snapshot;
  }
  function resume() {
    index = undefined;
    for (const [key, reply] of replies) if (!reply.unsaved) replies.set(key, load(key));
  }
  function list() {
    index ??= draftIndex(prefix, replies);
    return index.list();
  }
  return { read, publish, resume, list };
}
type Replies = ReturnType<typeof scope>;
// Like the agent composer, share synchronous snapshots through the workspace
// frame chain. A delayed storage event could otherwise resurrect a sent draft.
function registry() {
  const scopes = new Map<string, Replies>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  function get(prefix: string) {
    if (!scopes.has(prefix)) scopes.set(prefix, scope(prefix, notify));
    return scopes.get(prefix)!;
  }
  if (typeof window !== "undefined")
    window.addEventListener("pageshow", (event) => {
      if (!event.persisted) return;
      for (const store of scopes.values()) store.resume();
      notify();
    });
  function subscribe(listener: () => void, source: Window) {
    listeners.add(listener);
    // Removing a pane need not unmount its React tree.
    function unsubscribe(event?: PageTransitionEvent) {
      if (event?.persisted) return;
      source.removeEventListener("pagehide", unsubscribe);
      listeners.delete(listener);
    }
    source.addEventListener("pagehide", unsubscribe);
    return unsubscribe;
  }
  return { get, subscribe };
}
type Shell = Window & { workspaceReplies?: ReturnType<typeof registry> };
function sharedReplies() {
  if (typeof window === "undefined") return registry();
  const parent = (pane || networkFrame) && window.frameElement ? (window.parent as Shell).workspaceReplies : undefined;
  return ((window as Shell).workspaceReplies = parent ?? registry());
}
const shared = sharedReplies();
const subscribe = (listener: () => void) => shared.subscribe(listener, window);
const disabled = () => () => {};
const noDrafts = () => none;
export function useReplyDrafts(enabled = true): readonly ReplyDraft[] {
  const store = enabled && session() ? shared.get(replyPrefix()) : undefined;
  return useSyncExternalStore(store ? subscribe : disabled, store?.list ?? noDrafts);
}

function edit(replies: Replies, key: string, reply: Reply, text: string) {
  if (reply.busy || replies.read(key) !== reply) return;
  const next = draft(reply.text.trim() === text.trim() ? { ...reply, text } : { text });
  if (!save(key, next)) {
    next.unsaved = true;
    next.status = "Changes not saved. Copy before reloading.";
  }
  replies.publish(key, next);
}

async function submit(row: WorkResult, { text, attempt }: { text: string; attempt: string }) {
  const refs = row.entry_id ? [`entry:${row.trajectory_id}/${row.entry_id}`] : [];
  const message = withReferences(text.trim(), refs);
  return (await operation("send", { id: attempt, to: [row.trajectory_id], message }))?.status;
}

async function deliver(replies: Replies, key: string, row: WorkResult, reply: Reply) {
  const attempt = reply.attempt ?? crypto.randomUUID();
  const next = { text: reply.text, attempt };
  if (!save(key, next)) {
    replies.publish(key, { ...reply, unsaved: true, status: "Not sent. Free tab storage to save the retry ID." });
    return;
  }
  const pending = replies.publish(key, { ...next, busy: true, status: "Sending…" });
  // Closing a split can abandon the fetch without settling its promise.
  function interrupted() {
    if (replies.read(key) === pending) replies.publish(key, draft(next));
  }
  window.addEventListener("pagehide", interrupted, { once: true });
  try {
    const receipt = await submit(row, next);
    if (replies.read(key) !== pending) return;
    if (receipt === "accepted" || receipt === "queued") {
      const status = receipt === "queued" ? "Queued" : "Sent";
      const cleared = save(key, empty);
      replies.publish(key, { text: "", status: cleared ? status : `${status}. Stored draft not cleared.` });
    } else interrupted();
  } catch {
    interrupted();
  } finally {
    window.removeEventListener("pagehide", interrupted);
  }
}

function inactiveNotice(reply: Reply) {
  if (reply.busy) return reply.status;
  const warning = reply.unsaved ? reply.status + " " : "";
  const uncertainSend = reply.attempt ? "Send not confirmed. " : "";
  return `${warning}${uncertainSend}Recipient unavailable. Copy your words before discarding.`;
}

export function QuickReply({ row, active = true }: { row: WorkResult; active?: boolean }) {
  const prefix = replyPrefix();
  const replies = shared.get(prefix);
  const key = resultKey(prefix, row.trajectory_id, row.run_id, row.entry_id);
  const read = () => replies.read(key);
  const reply = useSyncExternalStore(subscribe, read);
  const { text, status, busy } = reply;
  if (!active) {
    if (!text) return null;
    return (
      <div className="catch-reply">
        <textarea rows={1} aria-label={`Saved reply to ${row.agent}`} value={text} readOnly />
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => {
            if (!confirm("Discard this saved reply and any retry ID?") || read() !== reply) return;
            if (save(key, empty)) replies.publish(key, empty);
            else replies.publish(key, { ...reply, unsaved: true, status: "Couldn’t clear the stored draft." });
          }}
        >
          Discard
        </button>
        <span role="status">{inactiveNotice(reply)}</span>
      </div>
    );
  }
  function send(event: FormEvent) {
    event.preventDefault();
    if (text.trim() && !busy && read() === reply) void deliver(replies, key, row, reply);
  }
  return (
    <form className="catch-reply" onSubmit={send}>
      <textarea
        rows={1}
        aria-label={`Reply to ${row.agent}`}
        placeholder={`Reply to ${row.agent}…`}
        enterKeyHint={messageEnterHint}
        value={text}
        readOnly={busy}
        onChange={(event) => edit(replies, key, reply, event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          if (tapToSend || event.key !== "Enter" || event.shiftKey) return;
          event.preventDefault();
          if (!event.repeat) event.currentTarget.form?.requestSubmit();
        }}
      />
      <button className="btn primary" title={`Send to ${row.agent}`} disabled={busy || !text.trim()}>
        {reply.attempt && !busy ? "Retry" : "Send"}
      </button>
      {status && (
        <span
          role="status"
          title={text ? "Saved drafts survive refresh in this tab, not a new sign-in or host restart." : undefined}
        >
          {status}
        </span>
      )}
    </form>
  );
}
