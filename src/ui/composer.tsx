import { useState, type FormEvent, type RefObject } from "react";
import { operation } from "./api.ts";
import { RefChip } from "./instruments.tsx";

export type Addressee = { kind: "trajectory"; name: string } | { kind: "task"; id: number; goal: string };

const names = (value: string) => value.split(",").map((name) => name.trim()).filter(Boolean);

// The one place a human writes: to a trajectory or on a task, with the exact references selected anywhere.
// In a file view it addresses the trajectory or task the file was opened from, and says so.
export function Composer({
  to,
  fromFile,
  refs,
  onRefs,
  input,
}: {
  to: Addressee;
  fromFile: boolean;
  refs: string[];
  onRefs: (refs: string[]) => void;
  input: RefObject<HTMLTextAreaElement | null>;
}) {
  const [broadcast, setBroadcast] = useState(false);
  const label = to.kind === "trajectory" ? to.name : `task ${to.id}`;

  async function send(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const form = input.current!.form!;
    const words = input.current!.value.trim();
    if (!words && !refs.length) return;
    const message = refs.length ? `${words}\n\nReferences:\n${refs.map((ref) => `- ${ref}`).join("\n")}` : words;
    const also = names((form.elements.namedItem("to") as HTMLInputElement).value);
    const body = to.kind === "trajectory" ? { message, to: [to.name, ...also] } : { message, task: to.id, broadcast, to: also };
    if (!(await operation("send", body))) return;
    form.reset();
    onRefs([]);
  }

  return (
    <form className="composer" onSubmit={send}>
      {refs.length > 0 && (
        <div className="refs-row">
          <span className="kicker">References</span>
          {refs.map((ref) => (
            <span key={ref} className="picked">
              <RefChip value={ref} />
              <button type="button" className="remove" aria-label={`Remove ${ref}`} onClick={() => onRefs(refs.filter((r) => r !== ref))}>
                ×
              </button>
            </span>
          ))}
          <button type="button" className="link" onClick={() => onRefs([])}>
            clear
          </button>
        </div>
      )}
      <textarea
        ref={input}
        name="text"
        rows={1}
        placeholder={`${to.kind === "trajectory" ? `Message ${to.name}` : `Write on task ${to.id}: ${to.goal}`}${fromFile ? " (this file was opened from there)" : ""}`}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            send();
          } else if (event.key === "Escape") event.currentTarget.blur();
        }}
      />
      <div className="composer-foot">
        <span className="addressee">
          {to.kind === "trajectory" ? (
            <>
              To <b>{to.name}</b>
            </>
          ) : (
            <>
              On <b>task {to.id}</b>
              <select name="delivery" aria-label="Delivery" value={broadcast ? "broadcast" : "quiet"} onChange={(e) => setBroadcast(e.target.value === "broadcast")}>
                <option value="quiet">quiet record</option>
                <option value="broadcast">broadcast to participants</option>
              </select>
            </>
          )}
          {fromFile && <span className="faint">where this file was opened from</span>}
          <input name="to" placeholder={to.kind === "trajectory" ? "also to (names)" : "also push to (names)"} aria-label="Also send to" />
        </span>
        <span className="hint">Enter sends · Shift+Enter new line</span>
        <button className="send primary">Send {to.kind === "trajectory" ? "to" : "on"} {label}</button>
      </div>
    </form>
  );
}
