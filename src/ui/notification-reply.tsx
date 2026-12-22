import { useSyncExternalStore, type FormEvent } from "react";
import { withReferences } from "../references.ts";
import { operation, type WorkResult } from "./api.ts";

// The bell and feed may mount, disappear and return during the same send.
// Keep one snapshot per run, independent of the workspace composer.
type Reply = {
  text: string;
  status: string;
  busy?: boolean;
  attempt?: { id: string; to: string[]; message: string };
};
const replies = new Map<string, Reply>();
const listeners = new Set<() => void>();
const empty: Reply = { text: "", status: "" };
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function publish(id: string, next: Reply) {
  if (next === empty) replies.delete(id);
  else replies.set(id, next);
  listeners.forEach((listener) => listener());
}

function replyAttempt(row: WorkResult, reply: Reply) {
  const refs = row.entry_id ? [`entry:${row.trajectory_id}/${row.entry_id}`] : [];
  const message = withReferences(reply.text.trim(), refs);
  // A lost response may hide an accepted send. Retry only an identical payload with its original ID.
  if (reply.attempt?.to[0] === row.trajectory_id && reply.attempt.message === message) return reply.attempt;
  return { id: crypto.randomUUID(), to: [row.trajectory_id], message };
}

export function QuickReply({ row }: { row: WorkResult }) {
  const id = JSON.stringify([row.trajectory_id, row.run_id, row.entry_id]);
  const read = () => replies.get(id) ?? empty;
  const reply = useSyncExternalStore(subscribe, read);
  const { text, status, busy } = reply;
  async function send(event: FormEvent) {
    event.preventDefault();
    if (!text.trim() || busy || read() !== reply) return;
    const attempt = replyAttempt(row, reply);
    const pending = { text, status: "Sending…", busy: true, attempt };
    publish(id, pending);
    let receipt;
    try {
      receipt = (await operation("send", attempt))?.status;
    } catch {
      // Without confirmation, keep both the draft and its retry ID.
    }
    if (read() !== pending) return;
    if (receipt === "accepted" || receipt === "queued") {
      publish(id, { text: "", status: receipt === "queued" ? "Queued" : "Sent" });
    } else {
      publish(id, { text, attempt, status: "Send not confirmed. Retry unchanged before reloading." });
    }
  }
  return (
    <form className="catch-reply" onSubmit={send}>
      <textarea
        rows={1}
        aria-label={`Reply to ${row.agent}`}
        placeholder={`Reply to ${row.agent}…`}
        value={text}
        readOnly={busy}
        onChange={(event) => {
          if (busy || read() !== reply) return;
          const value = event.target.value;
          publish(id, value ? { ...reply, text: value, status: "" } : empty);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          if (event.key !== "Enter" || event.shiftKey) return;
          event.preventDefault();
          if (!event.repeat) event.currentTarget.form?.requestSubmit();
        }}
      />
      <button className="btn primary" title={`Send to ${row.agent}`} disabled={busy || !text.trim()}>
        {reply.attempt && !busy && status ? "Retry" : "Send"}
      </button>
      {status && <span role="status">{status}</span>}
    </form>
  );
}
