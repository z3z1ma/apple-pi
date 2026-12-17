import { useContext, useState, useSyncExternalStore } from "react";
import type { DecisionAuthor, DecisionContribution } from "../core/decision-room.ts";
import { validateElicitationAnswer, type Elicitation, type ElicitationAnswer } from "../core/elicitation.ts";
import { operation, type HostState } from "./api.ts";
import { useDecisionDraft } from "./decision-drafts.ts";
import { ExactAnswer } from "./decision-review.tsx";
import { Live } from "./facts.ts";
import { personAddress, session } from "./identity.ts";

interface Props {
  record: Elicitation;
  state?: HostState | undefined;
  draft?: ElicitationAnswer | undefined;
  entry?: DecisionContribution;
}

function address(author: DecisionAuthor) {
  return author.kind === "person" ? personAddress(author.id) : author.id;
}
function recipients(state: HostState | undefined) {
  const viewer = session();
  const people = (viewer?.people ?? [])
    .filter((p) => p.id !== viewer?.person.id)
    .map((p) => ({ id: personAddress(p.id), label: `${p.name} · person:${p.id}` }));
  const agents = (state?.trajectories ?? []).map((a) => ({ id: a.id, label: `${a.name} · agent` }));
  return [...people, ...agents].sort((a, b) => a.label.localeCompare(b.label));
}

// Never attach feedback, rationale or subsequent edits. The preview below and the POST use the same snapshot.
function Attachment({
  record,
  draft,
  value,
  set,
}: {
  record: Elicitation;
  draft: Props["draft"];
  value: ElicitationAnswer;
  set: (answer: ElicitationAnswer) => void;
}) {
  const [error, warn] = useState("");
  const attached = Object.keys(value).length > 0;
  function attach() {
    warn("");
    if (attached) return set({});
    try {
      validateElicitationAnswer(record.spec, draft, true);
      set(structuredClone(draft));
    } catch (failure) {
      warn(String(failure));
    }
  }
  return (
    <div className="voice-attachment">
      <button type="button" className="link" disabled={!attached && !Object.keys(draft ?? {}).length} onClick={attach}>
        {attached ? "Remove attached values" : "Attach draft values"}
      </button>
      {attached ? (
        <>
          <small>Snapshot to share · later edits aren’t included</small>
          <ExactAnswer answer={value} />
        </>
      ) : (
        <small>Optional · set values in the draft first</small>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

// The draft survives collapsing a thread and is shared across views. Its send lock must be too:
// otherwise reopening while a request is in flight allows duplicate posts and edits that success clears.
const sending = new Set<string>();
const changes = new EventTarget();
function subscribe(notify: () => void) {
  changes.addEventListener("change", notify);
  return () => changes.removeEventListener("change", notify);
}
function usePublish(key: string) {
  const busy = useSyncExternalStore(subscribe, () => sending.has(key));
  const [error, setError] = useState("");
  const live = useContext(Live);
  async function publish(invite: boolean, params: Record<string, unknown>, done: () => void) {
    if (sending.has(key) || !live) return;
    sending.add(key);
    changes.dispatchEvent(new Event("change"));
    setError("");
    try {
      const result = await operation(invite ? "decision_invite" : "decision_contribute", params);
      if (result) done();
      else setError("Not sent. Your draft is still here.");
    } catch (failure) {
      setError(String(failure));
    } finally {
      sending.delete(key);
      changes.dispatchEvent(new Event("change"));
    }
  }
  return { busy, error, publish, live };
}

type EditorProps = { invite: boolean; done: () => void; options: ReturnType<typeof recipients> } & Props;
function useEditor({ record, entry, invite, done, options }: EditorProps) {
  const revision = record.revision ?? 1;
  const key = `voices:${record.id}:${revision}:${invite ? "ask" : "post"}:${entry?.id ?? 0}`;
  const { draft: note, update, clear } = useDecisionDraft(key);
  const { publish, ...status } = usePublish(key);
  const to = entry ? address(entry.author) : note.feedback.to;
  const recipient = options.find((o) => o.id === to);
  const prefix = followup(invite, entry);
  const body = note.rationale.trim();
  function send() {
    const params = invite ? { to } : { ...postData(note), replyTo: entry?.id };
    void publish(invite, { id: record.id, revision, body: prefix + body, ...params }, () => {
      clear();
      done();
    });
  }
  const disabled = !status.live || !body || (invite && !recipient);
  return { recipient, prefix, disabled, note, update, send, ...status };
}
function followup(invite: boolean, entry: DecisionContribution | undefined) {
  return invite && entry ? `Follow-up on contribution #${entry.id}: ` : "";
}
function editorNotice(invite: boolean, recipient: ReturnType<typeof recipients>[number] | undefined) {
  if (!invite) return "Visible on this decision · not a decision";
  if (recipient && !recipient.id.startsWith("person:")) return "Visible on this decision · wakes the agent for advice";
  return "Visible on this decision · requests advice only";
}
function Editor(props: EditorProps) {
  const { invite, entry, options } = props;
  const state = useEditor(props);
  const { prefix, note, update, send, busy, error, disabled } = state;
  return (
    <fieldset className="voice-editor" disabled={busy} aria-busy={busy}>
      {invite && !entry && <Recipients options={options} state={state} />}
      <label>
        {editorLabel(invite, entry)}
        <textarea
          rows={3}
          maxLength={12000 - prefix.length}
          placeholder={
            invite
              ? "What would you like them to consider?"
              : "Offer an alternative, explain a trade-off or challenge an assumption…"
          }
          value={note.rationale}
          onChange={(e) => update({ rationale: e.target.value })}
        />
      </label>
      {!invite && <Extras {...props} stateData={state} />}
      <div className="voice-tools">
        <small>{editorNotice(invite, state.recipient)}</small>
        <button type="button" className="btn small" disabled={disabled} onClick={send}>
          {invite ? "Send invitation" : "Post perspective"}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
function Recipients({ options, state }: { options: EditorProps["options"]; state: ReturnType<typeof useEditor> }) {
  const { recipient, update } = state;
  return (
    <label>
      Invite to this decision
      <select value={recipient?.id ?? ""} onChange={(e) => update({ feedback: { to: e.target.value } })}>
        <option value="">Choose a person or agent</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
function Extras({ record, draft, stateData }: EditorProps & { stateData: ReturnType<typeof useEditor> }) {
  const { note, update } = stateData;
  return (
    <>
      <details>
        <summary>Supporting references{note.feedback.refs ? " · added" : ""}</summary>
        <label>
          One reference per line
          <textarea
            rows={2}
            placeholder="task:12"
            value={note.feedback.refs ?? ""}
            onChange={(e) => update({ feedback: { refs: e.target.value } })}
          />
        </label>
      </details>
      <Attachment record={record} draft={draft} value={note.answer} set={(answer) => update({ answer })} />
    </>
  );
}
function editorLabel(invite: boolean, entry: DecisionContribution | undefined) {
  if (!entry) return invite ? "Invitation message" : "Your perspective";
  return `${invite ? "Question for" : "Reply to"} ${entry.author.name} · #${entry.id}`;
}
function postData(note: ReturnType<typeof useDecisionDraft>["draft"]) {
  const refs = (note.feedback.refs ?? "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  return { refs, ...(Object.keys(note.answer).length ? { answer: note.answer } : {}) };
}

export function VoiceActions(props: Props) {
  const [mode, edit] = useState<"post" | "invite">();
  const [status, report] = useState("");
  const { entry, state } = props;
  const options = recipients(state);
  const available = entry ? options.some((o) => o.id === address(entry.author)) : options.length > 0;
  const toggle = (next: typeof mode) => {
    report("");
    edit(mode === next ? undefined : next);
  };
  function done() {
    report(mode === "invite" ? "Invitation sent" : "Perspective posted");
    edit((current) => (current === mode ? undefined : current));
  }
  return (
    <div className="voice-actions">
      <div className="voice-tools">
        <button type="button" className="link" aria-expanded={mode === "post"} onClick={() => toggle("post")}>
          {entry ? "Reply" : "Add perspective"}
        </button>
        {available && (
          <button type="button" className="link" aria-expanded={mode === "invite"} onClick={() => toggle("invite")}>
            {entry ? "Ask follow-up" : "Invite"}
          </button>
        )}
        {status && <small role="status">{status}</small>}
      </div>
      {mode && <Editor key={mode} {...props} invite={mode === "invite"} options={options} done={done} />}
    </div>
  );
}
