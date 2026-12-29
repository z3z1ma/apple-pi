import { useLayoutEffect, useRef, useState } from "react";
import type { DecisionAuthor, DecisionContribution } from "../core/decision-room.ts";
import { validateElicitationAnswer, type Elicitation, type ElicitationAnswer } from "../core/elicitation.ts";
import { AgentPicker } from "./agent-picker.tsx";
import type { HostState } from "./api.ts";
import { useDecisionDraft } from "./decision-drafts.ts";
import { DecisionEvidence } from "./decision-evidence.tsx";
import { ExactAnswer } from "./decision-review.tsx";
import { useVoicePublish } from "./decision-voice-receipt.ts";
import { OwnerReply } from "./decision-chat.tsx";
import { readableChat, useDirectory } from "./remote-directory.tsx";
import { localOwner, personAddress, session } from "./identity.ts";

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
  const agents = state?.trajectories ?? [];
  return { people, agents, ids: [...people, ...agents].map((o) => o.id) };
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

type EditorProps = {
  close: () => void;
  invite: boolean;
  done: () => void;
  options: ReturnType<typeof recipients>;
} & Props;
function useEditor({ record, entry, invite, done, options }: EditorProps) {
  const revision = record.revision ?? 1;
  const key = `voices:${record.id}:${revision}:${invite ? "ask" : "post"}:${entry?.id ?? 0}`;
  const { draft: note, update, clear } = useDecisionDraft(key);
  const { publish, ...status } = useVoicePublish(key, record, invite);
  const to = entry ? address(entry.author) : note.feedback.to;
  const recipient = options.ids.find((id) => id === to) ?? "";
  const prefix = followup(invite, entry);
  const body = note.rationale.trim();
  function send() {
    const params = invite ? { to } : { ...postData(note), replyTo: entry?.id };
    void publish({ id: record.id, revision, body: prefix + body, ...params }, () => {
      clear();
      done();
    });
  }
  const disabled = !status.live || !body || (invite && !recipient);
  return { recipient, prefix, disabled, note, update, send, clear, ...status };
}
function followup(invite: boolean, entry: DecisionContribution | undefined) {
  return invite && entry ? `Follow-up on contribution #${entry.id}: ` : "";
}
function sharedAuthor(entry: DecisionContribution | undefined) {
  return entry?.author.kind === "person" && entry.author.id.startsWith("network:");
}
function editorNotice(invite: boolean, recipient: string, entry: DecisionContribution | undefined) {
  if (sharedAuthor(entry)) return "Visible in this workspace, not in the shared chat";
  if (!invite) return "Visible on this decision · advice only";
  if (recipient && !recipient.startsWith("person:")) return "Visible on this decision · wakes the agent for advice";
  return "Visible on this decision · requests advice only";
}
function Recipient({
  editor: state,
  locked,
  ...props
}: EditorProps & { editor: ReturnType<typeof useEditor>; locked: boolean }) {
  const { entry, options } = props;
  const { update } = state;
  return (
    <>
      {!entry && (
        <div className="voice-recipient">
          Invite to this decision
          <AgentPicker
            state={props.state}
            people={options.people}
            agents={options.agents}
            label="Invite to this decision"
            clearLabel="Clear recipient"
            placeholder="Choose a person or agent"
            selected={state.recipient}
            onSelect={(to) => update({ feedback: { to } })}
            disabled={locked}
          />
        </div>
      )}
      {state.recipient && (
        <small>
          To · <bdi>{state.recipient}</bdi>
        </small>
      )}
    </>
  );
}
function Editor(props: EditorProps) {
  const { invite, entry } = props;
  const state = useEditor(props);
  const { prefix, note, update, send, busy, error, disabled } = state;
  const panel = useRef<HTMLFieldSetElement>(null);
  useLayoutEffect(() => {
    panel.current?.querySelector<HTMLElement>(".agent-picker-trigger, textarea")?.focus();
  }, []);
  const locked = busy === true || !!state.recovery;
  return (
    <>
      <fieldset ref={panel} className="voice-editor" disabled={locked} aria-busy={busy}>
        {invite && <Recipient {...props} editor={state} locked={locked} />}
        <label>
          {editorLabel(invite, entry)}
          <textarea
            rows={3}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.stopPropagation();
              props.close();
            }}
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
        {!state.recovery && (
          <div className="voice-tools">
            <small>{editorNotice(invite, state.recipient, entry)}</small>
            <button type="button" className="link" onClick={props.close}>
              Close editor
            </button>
            <button type="button" className="btn small" disabled={disabled} onClick={send}>
              {busy ? "Sending…" : invite ? "Send invitation" : "Post perspective"}
            </button>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
      </fieldset>
      {state.recovery && <Recovery state={state} close={props.close} />}
    </>
  );
}
function Recovery({ state, close }: { state: ReturnType<typeof useEditor>; close: () => void }) {
  const recovery = state.recovery!;
  const { phase } = recovery;
  const message =
    phase === "found"
      ? `A matching entry (#${recovery.id}) is on this decision. Don’t send a duplicate.`
      : phase === "missing"
        ? "No new match yet. The original may still arrive. Check again before sending another copy."
        : phase === "checking"
          ? "Checking the decision without sending…"
          : phase === "failed"
            ? "Couldn’t read the decision. Delivery is still uncertain. Your draft is here."
            : "Delivery unconfirmed. Your draft is here. Check the decision before sending another copy.";
  return (
    <div className="voice-revision">
      <p role="status">{message}</p>
      <div className="voice-tools">
        <button type="button" className="link" onClick={close}>
          Close editor
        </button>
        {phase !== "found" && (
          <button type="button" className="btn small" disabled={phase === "checking"} onClick={state.check}>
            Check decision
          </button>
        )}
        {(phase === "missing" || phase === "found") && (
          <button type="button" className="link" onClick={() => state.recover(state.clear)}>
            {phase === "found" ? "Clear draft" : "Resume editing"}
          </button>
        )}
      </div>
    </div>
  );
}
function Extras({ record, state, draft, stateData }: EditorProps & { stateData: ReturnType<typeof useEditor> }) {
  const { note, update } = stateData;
  return (
    <>
      <DecisionEvidence record={record} state={state} refs={note.refs ?? []} set={(refs) => update({ refs })} />
      <Attachment record={record} draft={draft} value={note.answer} set={(answer) => update({ answer })} />
    </>
  );
}
function editorLabel(invite: boolean, entry: DecisionContribution | undefined) {
  if (!entry) return invite ? "Invitation message" : "Your perspective";
  if (sharedAuthor(entry)) return `Workspace note on ${entry.author.name} · #${entry.id}`;
  return `${invite ? "Question for" : "Reply to"} ${entry.author.name} · #${entry.id}`;
}
function postData(note: ReturnType<typeof useDecisionDraft>["draft"]) {
  return { refs: note.refs ?? [], ...(Object.keys(note.answer).length ? { answer: note.answer } : {}) };
}

function useSharedChat({ entry, record }: Props) {
  const directory = useDirectory();
  if (!entry?.canReply || !localOwner()) return;
  return readableChat(record.requesterId ?? undefined, directory)?.agent.id;
}
function workspaceAction(entry?: DecisionContribution) {
  if (!entry) return "Add perspective";
  return sharedAuthor(entry) ? "Add workspace note" : "Reply";
}
export function VoiceActions(props: Props) {
  const id = useSharedChat(props);
  const chat = useRef<HTMLButtonElement>(null);
  const [mode, edit] = useState<"post" | "invite" | "chat">();
  const post = useRef<HTMLButtonElement>(null);
  const invite = useRef<HTMLButtonElement>(null);
  const [status, report] = useState("");
  const { entry, state } = props;
  const options = recipients(state);
  const available = entry ? options.ids.includes(address(entry.author)) : options.ids.length > 0;
  const toggle = (next: typeof mode) => {
    report("");
    edit(mode === next ? undefined : next);
  };
  function close() {
    edit(undefined);
    (mode === "invite" ? invite : mode === "chat" ? chat : post).current?.focus();
  }
  function done() {
    report(mode === "invite" ? "Invitation sent" : "Perspective posted");
    edit((current) => (current === mode ? undefined : current));
  }
  return (
    <div className="voice-actions">
      <div className="voice-tools">
        {id && (
          <button
            type="button"
            className="link"
            ref={chat}
            aria-expanded={mode === "chat"}
            onClick={() => toggle("chat")}
          >
            Reply in chat
          </button>
        )}
        <button
          ref={post}
          type="button"
          className="link"
          aria-expanded={mode === "post"}
          onClick={() => toggle("post")}
        >
          {workspaceAction(entry)}
        </button>
        {available && (
          <button
            ref={invite}
            type="button"
            className="link"
            aria-expanded={mode === "invite"}
            onClick={() => toggle("invite")}
          >
            {entry ? "Ask follow-up" : "Invite"}
          </button>
        )}
        {status && <small role="status">{status}</small>}
      </div>
      {mode === "chat"
        ? entry && id && <OwnerReply record={props.record} id={id} replyTo={entry.id} close={close} />
        : mode && (
            <Editor key={mode} {...props} invite={mode === "invite"} options={options} done={done} close={close} />
          )}
    </div>
  );
}
