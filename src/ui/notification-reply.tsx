import { useState, type FormEvent } from "react";
import { withReferences } from "../references.ts";
import { operation, type WorkResult } from "./api.ts";

// Light dismissal shouldn't lose a half-written reply or replace a workspace draft.
const drafts = new Map<number, string>();
const sending = new Set<number>();
export function QuickReply({ row }: { row: WorkResult }) {
  const id = row.run_id;
  const [text, setText] = useState(() => drafts.get(id) ?? "");
  const [status, setStatus] = useState("");
  const busy = status === "Sending…";
  async function send(event: FormEvent) {
    event.preventDefault();
    if (!text.trim() || sending.has(id)) return;
    sending.add(id);
    setStatus("Sending…");
    try {
      const refs = row.entry_id ? [`entry:${row.trajectory_id}/${row.entry_id}`] : [];
      const result = await operation("send", { to: [row.trajectory_id], message: withReferences(text.trim(), refs) });
      if (!result || ["refused", "failed", "partial"].includes(String(result.status))) {
        setStatus("Could not send. Your reply is saved here.");
        return;
      }
      if (drafts.get(id) === text) drafts.delete(id);
      setStatus(result.status === "queued" ? "Queued" : "Sent");
      setText("");
    } catch (e) {
      setStatus(String(e));
    } finally {
      sending.delete(id);
    }
  }
  return (
    <form className="catch-reply" onSubmit={send}>
      <textarea
        rows={2}
        aria-label={`Reply to ${row.agent}`}
        placeholder={`Reply to ${row.agent}…`}
        value={text}
        disabled={busy}
        onChange={(event) => {
          const value = event.target.value;
          setText(value);
          setStatus("");
          if (value) drafts.set(id, value);
          else drafts.delete(id);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <button className="btn primary" disabled={busy || !text.trim()}>
        Send
      </button>
      {status && <span role="status">{status}</span>}
    </form>
  );
}
