import { useId, useState, useRef, type RefObject } from "react";
import type { ElicitationAnswer, ElicitationSpec } from "../core/elicitation.ts";
import type { NetworkDecision } from "../core/network.ts";
import { DecisionTitle } from "./decision-card.tsx";
import { useDecisionDraft } from "./decision-drafts.ts";
import { ArchivedField } from "./decision-fields.tsx";
import { Perspectives, ProposalValues } from "./decision-voices.tsx";
import { SuggestionFields } from "./elicitation.tsx";
import { AskAgents, type AgentDraft } from "./ask-agents.tsx";
import { ChatPost, useChatAdvice } from "./decision-chat.tsx";
import type { Destination } from "./network-api.ts";

interface Props {
  item: NetworkDecision;
  scope: string;
  to: Destination;
  writable: boolean;
  refresh: () => void;
}

type AdviceProps = Props & { spec: ElicitationSpec; revision: number; editor: RefObject<HTMLFormElement | null> };
function ReviewAdvice({
  suggestion,
  back,
  busy,
  spec,
}: {
  spec: ElicitationSpec;
  suggestion: AgentDraft;
  back: () => void;
  busy: boolean;
}) {
  return (
    <div className="advice-preview" tabIndex={-1}>
      <div className="voice-tools">
        <strong>
          Advice from <bdi>{suggestion.advisor}</bdi>
        </strong>
        <button type="button" className="link" disabled={busy} onClick={back}>
          Back to my draft
        </button>
      </div>
      <p>{suggestion.body}</p>
      {suggestion.answer && <ProposalValues spec={spec} answer={suggestion.answer} />}
      <span className="elicit-help">
        You’ll share the agent’s name and advice. Your draft, including its files, stays separate. Only files you add
        here will be posted.
      </span>
    </div>
  );
}
function AdviceEditor({ item, scope, to, refresh, spec, revision, editor }: AdviceProps) {
  const advice = useChatAdvice({ scope, to, decision: item.id, revision, spec, refresh });
  const { draft, update, busy, evidence } = advice;
  const { suggestion, replyTo } = draft;
  function set(id: string, value: ElicitationAnswer[string] | undefined) {
    const answer = { ...draft.answer };
    if (value === undefined) delete answer[id];
    else answer[id] = value;
    update({ answer });
  }
  function stage(next: AgentDraft) {
    // A private request may have included sensitive files. Start a separate
    // post; preserve even the original draft's retry identity on return.
    advice.replace({ answer: {}, rationale: "", feedback: {}, replyTo, suggestion: { ...next, original: draft } });
    requestAnimationFrame(() => focusEditor(editor));
  }
  const parent = item.contributions?.find((c) => c.id === replyTo);
  const tools = !suggestion && (
    <AskAgents
      to={to}
      decision={item}
      context={draft.rationale}
      attachments={(draft.files ?? []).map((file) => file.id)}
      disabled={evidence.busy}
      useLabel="Review for chat"
      onUse={stage}
    />
  );
  return (
    <form
      ref={editor}
      className="elicit-form chat-advice"
      aria-busy={busy}
      {...evidence.events}
      onSubmit={(e) => e.preventDefault()}
    >
      {!suggestion && <SuggestionFields spec={spec} form={{ draft, set, disabled: busy, authority: false }} />}
      {replyTo && (
        <div className="voice-tools voice-revision" role="status">
          <span>
            Replying to <bdi>{parent?.author.name}</bdi> #{replyTo}
          </span>
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() => {
              update({ replyTo: undefined });
              focusEditor(editor);
            }}
          >
            Remove reply
          </button>
        </div>
      )}
      {suggestion ? (
        <ReviewAdvice
          spec={spec}
          suggestion={suggestion}
          busy={evidence.busy}
          back={() => {
            advice.replace(suggestion.original);
            requestAnimationFrame(() => focusEditor(editor));
          }}
        />
      ) : (
        <label className="decision-rationale">
          Perspective or constraint
          <textarea
            rows={2}
            maxLength={12000}
            placeholder="What should the owner consider?"
            value={draft.rationale}
            disabled={busy}
            onChange={(e) => update({ rationale: e.target.value })}
          />
        </label>
      )}
      <ChatPost advice={advice} tools={tools} />
    </form>
  );
}
function focusEditor(editor: AdviceProps["editor"]) {
  const target = editor.current?.querySelector<HTMLElement>(".decision-rationale textarea, .advice-preview");
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "center" });
}

function RemoteVoices({
  scope,
  to,
  item,
  editable,
  spec,
  editor,
}: Props & Pick<AdviceProps, "spec" | "editor"> & { editable: boolean }) {
  const { draft, update, write } = useDecisionDraft(scope);
  const { contributions = [] } = item;
  function reply(id: number) {
    update({ replyTo: id });
    focusEditor(editor);
  }
  return (
    contributions.length > 0 && (
      <section className="decision-voices" aria-label="Perspectives">
        <span className="label">
          Perspectives · {item.moreContributions ? "Latest " : ""}
          {contributions.length}
        </span>
        <Perspectives
          archive
          items={contributions}
          record={{ spec, answer: null }}
          draft={editable ? (draft.suggestion ? draft.suggestion.answer : draft.answer) : undefined}
          to={to}
          reply={editable && write?.phase !== "sending" ? reply : undefined}
        />
      </section>
    )
  );
}
function Discussion(props: Props) {
  const { item, writable } = props;
  const { spec, revision, status } = item;
  const editor = useRef<HTMLFormElement>(null);
  const { draft } = useDecisionDraft(props.scope);
  if (!spec || !revision)
    return (
      <>
        {item.questions.map((q, i) => (
          <p key={i}>{q}</p>
        ))}
        {writable && (
          <p className="elicit-help">Discuss this question in chat. Only the owner’s workspace can decide.</p>
        )}
      </>
    );
  const editable = writable && status === "pending";
  return (
    <>
      {editable ? (
        <AdviceEditor key={draft.suggestion?.consultation} editor={editor} {...props} spec={spec} revision={revision} />
      ) : (
        spec.fields.map((field) => <ArchivedField key={field.id} field={field} />)
      )}
      <RemoteVoices {...props} editor={editor} editable={editable} spec={spec} />
    </>
  );
}

const statusLabels = {
  pending: "Owner decides",
  answered: "Answered by owner’s workspace",
  cancelled: "Closed unanswered",
};
function CardHeading({ item, open }: { item: NetworkDecision; open: boolean }) {
  const { status = "pending", spec, revision } = item;
  const pending = status === "pending";
  return (
    <>
      <header className="decision-card-heading">
        <div className="decision-card-kicker">
          <span className="decision-revision">
            {item.type === "consultation" ? "Deliberation" : "Decision"} № {item.id}
          </span>
          {revision && <span className="decision-revision">Revision {revision}</span>}
          <span className="decision-status" data-status={status}>
            <i aria-hidden="true" />
            {statusLabels[status]}
          </span>
        </div>
        <DecisionTitle as="h3" text={spec?.title ?? item.title} />
      </header>
      {(open || pending) && item.description && <p className="elicit-description">{item.description}</p>}
    </>
  );
}
function summary(item: NetworkDecision) {
  const count = item.spec?.fields.length;
  const voices = item.contributions?.length;
  return [
    count && `${count} ${count === 1 ? "question" : "questions"}`,
    voices && `${voices} ${voices === 1 ? "perspective" : "perspectives"}`,
  ]
    .filter(Boolean)
    .join(" · ");
}
function Disclosure({
  item,
  writable,
  open,
  panel,
  toggle,
}: {
  item: NetworkDecision;
  writable: boolean;
  open: boolean;
  panel: string;
  toggle: () => void;
}) {
  const { spec, status = "pending" } = item;
  const pending = status === "pending";
  const edit = pending && writable && spec;
  return (
    <div className="decision-card-actions">
      <button type="button" className="btn" aria-expanded={open} aria-controls={panel} onClick={toggle}>
        <span className="decision-fold" aria-hidden="true" />
        {open ? "Hide details" : edit ? "Weigh in" : "Show details"}
      </button>
      <span className="elicit-help">
        {open
          ? edit
            ? "Suggest choices or just leave a note."
            : pending
              ? "Read only"
              : "Discussion record"
          : summary(item)}
      </span>
    </div>
  );
}
export function RemoteDecision(props: Props) {
  const { item, writable } = props;
  const { status = "pending", spec, revision } = item;
  const pending = status === "pending";
  const [open, show] = useState(() => pending && spec?.fields.length === 1);
  const panel = useId();
  const scope = JSON.stringify([
    "shared-decision",
    props.scope,
    props.to.peer,
    props.to.id,
    item.type,
    item.id,
    item.createdAt,
    revision,
  ]);
  return (
    <article
      className="collaborative-decision"
      tabIndex={-1}
      data-surface="inline"
      data-shared-decision={`${item.type}:${item.id}`}
      data-compact
      data-status={status}
      data-record-preview={(!pending && !open) || undefined}
    >
      <CardHeading item={item} open={open} />
      <Disclosure item={item} writable={writable} open={open} panel={panel} toggle={() => show(!open)} />
      <div className="decision-card-body" id={panel} hidden={!open}>
        {open && <Discussion key={scope} {...props} scope={scope} />}
      </div>
    </article>
  );
}
