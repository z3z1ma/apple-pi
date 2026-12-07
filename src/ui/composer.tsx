// The one place a human writes: to a trajectory or on a task, with the exact references selected anywhere. It
// always shows whom it addresses and when the message will arrive.
import { useEffect, useState, type FormEvent, type RefObject } from "react";
import { operation, type HostState, type HumanRequest } from "./api.ts";
import { busy } from "./facts.ts";
import { fileName, RefChip, short, type Draft } from "./instruments.tsx";
import { agentStyle, Mark } from "./marks.tsx";
import "./composer.css";

export type Addressee = { kind: "trajectory"; name: string } | { kind: "task"; id: number; goal: string };

const reference = (draft: Draft) => `file:${draft.path}@${draft.revision}`;
const lines = (draft: Draft) => {
  const count = draft.text.split("\n").length;
  return count > 1 ? ` · ${count} lines` : "";
};
const names = (value: string) => value.split(",").map((name) => name.trim()).filter(Boolean);

function arrival(state: HostState | undefined, to: Addressee, broadcast: boolean) {
  if (to.kind === "task") return broadcast ? "reaches participants at their next inference boundary" : "kept on the record; reaches no one";
  const t = state?.trajectories.find((x) => x.name === to.name);
  return t?.state === "running" ? "busy · arrives at its next inference boundary" : "idle · wakes it now";
}

// The host's acceptance of a send, as one printed line: the message, then who gets it and when.
function Recorded({ text }: { text: string }) {
  const id = /message (\d+)/.exec(text)?.[1];
  const audience = [...text.matchAll(/(\S+) \((wakes|at next turn)\)/g)].map(([, name, when]) => (when === "wakes" ? `wakes ${name} now` : `arrives at ${name}'s next inference boundary`));
  if (/the human/.test(text)) audience.push("reaches you");
  return (
    <p className="recorded" role="status">
      <span className="label">recorded</span>
      {id && <RefChip value={`message:${id}`} />}
      <span>{audience.length ? audience.join(" · ") : text}</span>
    </p>
  );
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
  drafts,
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
  drafts: RefObject<((draft: Draft) => void) | null>;
  live: boolean;
}) {
  const [broadcast, setBroadcast] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [offered, setOffered] = useState<Draft | null>(null);
  const [also, setAlso] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  const [recorded, setRecorded] = useState<string | null>(null);
  const addressee = to?.kind === "trajectory" ? to.name : to ? `task ${to.id}` : "";
  const extra = [...new Set([...also, ...names(typed)])].filter((name) => name !== addressee);
  useEffect(() => setRecorded(null), [addressee]);

  function use(next: Draft) {
    input.current!.value = next.text;
    if (!refs.includes(reference(next))) onRefs([...refs, reference(next)]);
    setDraft(next);
    setOffered(null);
  }

  function discard() {
    input.current!.value = "";
    onRefs(refs.filter((ref) => ref !== reference(draft!)));
    setDraft(null);
  }

  // Only an empty field takes a draft; otherwise it waits as an offer, so text the human read never changes under Send.
  useEffect(() => {
    drafts.current = (next) => {
      if (to?.kind !== "task" || to.id !== next.task) return;
      if (input.current!.value.trim()) setOffered(next);
      else use(next);
    };
  });

  async function send(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!to || !live) return;
    const form = input.current!.form!;
    const words = input.current!.value.trim();
    if (!words && !refs.length) return;
    const message = refs.length ? `${words}\n\nReferences:\n${refs.map((ref) => `- ${ref}`).join("\n")}` : words;
    const answers = answering ? { answers: answering.id } : {};
    const body = to.kind === "trajectory" ? { message, to: [to.name, ...extra], ...answers } : { message, task: to.id, broadcast, to: extra, ...answers };
    const result = await busy(form, operation("send", body));
    if (!result) return;
    form.reset();
    setAlso([]);
    setTyped("");
    setRecorded(result.text);
    onRefs([]);
    setDraft(null);
    if (answering) onAnswered();
  }

  const t = to?.kind === "trajectory" ? state?.trajectories.find((x) => x.name === to.name) : undefined;
  return (
    <>
    {recorded && <Recorded text={recorded} />}
    <form className="composer" onSubmit={send} style={t ? agentStyle(state, t.name) : undefined} aria-disabled={!live}>
      <div className="to">
        <span className="label">To</span>
        {onChoose ? (
          <span className="addr">
            {to?.kind === "trajectory" && <Mark state={state} name={to.name} size="sm" />}
            <select name="addressee" aria-label="Whom to address" className="choose-to" value={to?.kind === "trajectory" ? to.name : ""} onChange={(e) => onChoose(e.target.value)}>
              <option value="" disabled>
                choose a trajectory
              </option>
              {state?.trajectories.map((x) => (
                <option key={x.name}>{x.name}</option>
              ))}
            </select>
          </span>
        ) : null}
        {to && !onChoose && (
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
        {also.map((name) => (
          <span key={name} className="picked also-name">
            <span className="addr">
              <Mark state={state} name={name} size="sm" />
              {name}
            </span>
            <button type="button" className="remove" aria-label={`Do not send to ${name}`} onClick={() => setAlso(also.filter((n) => n !== name))}>
              ×
            </button>
          </span>
        ))}
        <input
          name="to"
          className="also"
          list="also-names"
          autoComplete="off"
          value={typed}
          placeholder={to?.kind === "task" ? "also push to" : "also to"}
          aria-label="Also send to"
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if ((e.key === "Enter" || e.key === ",") && typed.trim()) {
              e.preventDefault();
              setAlso([...new Set([...also, ...names(typed)])]);
              setTyped("");
            } else if (e.key === "Backspace" && !typed && also.length) setAlso(also.slice(0, -1));
          }}
        />
        <datalist id="also-names">
          {state?.trajectories
            .filter((x) => x.name !== addressee && !also.includes(x.name))
            .map((x) => (
              <option key={x.name} value={x.name} />
            ))}
        </datalist>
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
      {offered ? (
        <div className="drafting" title={reference(offered)}>
          <span className="from">
            <span className="tag">agent-made</span> {fileName(offered.path)} revision {short(offered.revision)} offers a draft{lines(offered)}
          </span>
          <span className="q">{offered.text}</span>
          <button type="button" className="btn small" onClick={() => use(offered)}>
            Use
          </button>
          <button type="button" className="link" onClick={() => setOffered(null)}>
            Dismiss
          </button>
        </div>
      ) : (
        draft && (
          <div className="drafting" title={reference(draft)}>
            <span className="from">
              draft from <span className="tag">agent-made</span> {fileName(draft.path)} revision {short(draft.revision)}
              {lines(draft)}
            </span>
            <button type="button" className="link" onClick={discard}>
              Discard
            </button>
          </div>
        )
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
          {to ? `Send ${to.kind === "trajectory" ? "to" : "on"} ${[addressee, ...extra].join(" + ")}` : "Send"}
        </button>
      </div>
    </form>
    </>
  );
}
