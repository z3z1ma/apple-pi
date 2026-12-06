// The one place a human writes: to a trajectory or on a task, with the exact references selected anywhere. It
// always shows whom it addresses and when the message will arrive.
import { useState, type FormEvent, type RefObject } from "react";
import { operation, type HostState, type HumanRequest } from "./api.ts";
import { busy } from "./facts.ts";
import { RefChip } from "./instruments.tsx";
import { agentStyle, Mark } from "./marks.tsx";
import "./composer.css";

export type Addressee = { kind: "trajectory"; name: string } | { kind: "task"; id: number; goal: string };

const names = (value: string) => value.split(",").map((name) => name.trim()).filter(Boolean);

function arrival(state: HostState | undefined, to: Addressee, broadcast: boolean) {
  if (to.kind === "task") return broadcast ? "reaches the task's participants at their next inference boundary" : "kept on the task's record; reaches no one";
  const t = state?.trajectories.find((x) => x.name === to.name);
  return t?.state === "running" ? `${to.name} is busy: it arrives at the next inference boundary, without interrupting` : `wakes ${to.name} now`;
}

export function Composer({
  state,
  to,
  onChoose,
  fromFile,
  refs,
  onRefs,
  answering,
  onAnswered,
  input,
  live,
}: {
  state?: HostState;
  to: Addressee | null;
  onChoose?: (name: string) => void;
  fromFile: boolean;
  refs: string[];
  onRefs: (refs: string[]) => void;
  answering: HumanRequest | null;
  onAnswered: () => void;
  input: RefObject<HTMLTextAreaElement | null>;
  live: boolean;
}) {
  const [broadcast, setBroadcast] = useState(false);

  async function send(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!to || !live) return;
    const form = input.current!.form!;
    const words = input.current!.value.trim();
    if (!words && !refs.length) return;
    const message = refs.length ? `${words}\n\nReferences:\n${refs.map((ref) => `- ${ref}`).join("\n")}` : words;
    const also = names((form.elements.namedItem("to") as HTMLInputElement).value);
    const answers = answering ? { answers: answering.id } : {};
    const body = to.kind === "trajectory" ? { message, to: [to.name, ...also], ...answers } : { message, task: to.id, broadcast, to: also, ...answers };
    if (!(await busy(form, operation("send", body)))) return;
    form.reset();
    onRefs([]);
    if (answering) onAnswered();
  }

  const t = to?.kind === "trajectory" ? state?.trajectories.find((x) => x.name === to.name) : undefined;
  return (
    <form className="composer" onSubmit={send} style={t ? agentStyle(state, t.name) : undefined} aria-disabled={!live}>
      <div className="to">
        <span className="label">To</span>
        {onChoose ? (
          <select name="addressee" aria-label="Whom to address" className="choose-to" value={to?.kind === "trajectory" ? to.name : ""} onChange={(e) => onChoose(e.target.value)}>
            <option value="" disabled>
              choose a trajectory
            </option>
            {state?.trajectories.map((x) => (
              <option key={x.name}>{x.name}</option>
            ))}
          </select>
        ) : null}
        {to && (
          <span className="addr">
            {to.kind === "trajectory" ? (
              <>
                <Mark state={state} name={to.name} size="sm" />
                {to.name}
              </>
            ) : (
              <>task {to.id}</>
            )}
          </span>
        )}
        {to?.kind === "task" && (
          <select name="delivery" aria-label="Delivery" value={broadcast ? "broadcast" : "quiet"} onChange={(e) => setBroadcast(e.target.value === "broadcast")}>
            <option value="quiet">quiet record</option>
            <option value="broadcast">broadcast to participants</option>
          </select>
        )}
        {to && <span className="when">{arrival(state, to, broadcast)}</span>}
        {fromFile && <span className="when">where this file was opened from</span>}
        <input name="to" className="also" placeholder={to?.kind === "task" ? "also push to (names)" : "also to (names)"} aria-label="Also send to" />
        <span className="hint">
          <span className="kbd">Enter</span> sends · <span className="kbd">⇧ Enter</span> new line · <span className="kbd">/</span> writes from anywhere
        </span>
      </div>
      {answering && (
        <div className="answering">
          <span className="seal">answers request {answering.id}</span>
          <span className="q">{answering.body}</span>
          <button type="button" className="link" onClick={onAnswered}>
            not an answer
          </button>
        </div>
      )}
      {refs.length > 0 && (
        <div className="refs-row">
          <span className="label">References</span>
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
      <div className="write">
        <textarea
          ref={input}
          name="text"
          rows={1}
          disabled={!live || !to}
          placeholder={
            !live
              ? "The host does not answer. Nothing can be sent until it does."
              : !to
                ? "Choose whom to write to."
                : to.kind === "trajectory"
                  ? `Write to ${to.name}. Select entries or files to attach them.`
                  : `Write on task ${to.id}: ${to.goal}`
          }
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            } else if (event.key === "Escape") event.currentTarget.blur();
          }}
        />
        <button className="btn primary send" disabled={!live || !to}>
          {to ? `Send ${to.kind === "trajectory" ? "to" : "on"} ${to.kind === "trajectory" ? to.name : `task ${to.id}`}` : "Send"}
        </button>
      </div>
    </form>
  );
}
