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

// Like the agent composer, share synchronous snapshots through the workspace
// frame chain. A delayed storage event could otherwise resurrect a sent draft.
function registry() {
  const replies = new Map<string, Reply>();
  const listeners = new Set<() => void>();
  function read(key: string) {
    if (!replies.has(key)) replies.set(key, load(key));
    return replies.get(key)!;
  }
  function publish(key: string, next: Reply) {
    // Copy into the shell's realm so the snapshot doesn't retain a closed frame.
    const snapshot = { ...next };
    replies.set(key, snapshot);
    listeners.forEach((listener) => listener());
    return snapshot;
  }
  if (typeof window !== "undefined")
    window.addEventListener("pageshow", (event) => {
      if (!event.persisted) return;
      for (const [key, reply] of replies) if (!reply.unsaved) replies.set(key, load(key));
      listeners.forEach((listener) => listener());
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
  return { read, publish, subscribe };
}
type Shell = Window & { workspaceReplies?: ReturnType<typeof registry> };
function sharedReplies() {
  if (typeof window === "undefined") return registry();
  const parent = (pane || networkFrame) && window.frameElement ? (window.parent as Shell).workspaceReplies : undefined;
  return ((window as Shell).workspaceReplies = parent ?? registry());
}
const replies = sharedReplies();
const subscribe = (listener: () => void) => replies.subscribe(listener, window);

function edit(key: string, reply: Reply, text: string) {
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

async function deliver(key: string, row: WorkResult, reply: Reply) {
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

export function QuickReply({ row }: { row: WorkResult }) {
  const scope = JSON.stringify([session()!.sessionId, row.trajectory_id, row.run_id, row.entry_id]);
  const key = personalKey(`preview-v2:apple-pi-quick-reply:${scope}`);
  const read = () => replies.read(key);
  const reply = useSyncExternalStore(subscribe, read);
  const { text, status, busy } = reply;
  function send(event: FormEvent) {
    event.preventDefault();
    if (text.trim() && !busy && read() === reply) void deliver(key, row, reply);
  }
  return (
    <form className="catch-reply" onSubmit={send}>
      <textarea
        rows={1}
        aria-label={`Reply to ${row.agent}`}
        placeholder={`Reply to ${row.agent}…`}
        value={text}
        readOnly={busy}
        onChange={(event) => edit(key, reply, event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          if (event.key !== "Enter" || event.shiftKey) return;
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
