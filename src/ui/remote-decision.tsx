import { useId, useState } from "react";
import { validateElicitationAnswer, type ElicitationAnswer, type ElicitationSpec } from "../core/elicitation.ts";
import type { NetworkDecision } from "../core/network.ts";
import { DecisionTitle } from "./decision-card.tsx";
import { decisionLocked, setDecisionWrite, useDecisionDraft } from "./decision-drafts.ts";
import { ArchivedField } from "./decision-fields.tsx";
import { Perspectives } from "./decision-voices.tsx";
import { SuggestionFields } from "./elicitation.tsx";
import { contribute, type Destination } from "./network-api.ts";

interface Props {
  item: NetworkDecision;
  scope: string;
  to: Destination;
  writable: boolean;
  refresh: () => void;
}

// A navigation, remount or failed poll cannot turn a retry into a second post.
// Each edit makes a new immutable draft. No local answer, invite or evidence API.
const attempts = new WeakMap<object, string>();
function postLabel(busy: boolean, retry: boolean, selected: boolean) {
  if (busy) return "Posting…";
  if (retry) return "Retry post";
  return selected ? "Post recommendation" : "Post perspective";
}
function AdviceEditor({
  item,
  scope,
  to,
  refresh,
  spec,
  revision,
}: { spec: ElicitationSpec; revision: number } & Props) {
  const { draft, write, update, clear } = useDecisionDraft(scope);
  const [error, fail] = useState("");
  const busy = write?.phase === "sending";
  const selected = Object.keys(draft.answer).length > 0;
  const note = draft.rationale.trim();
  const disabled = busy || (!selected && !note);
  function set(id: string, value: ElicitationAnswer[string] | undefined) {
    const answer = { ...draft.answer };
    if (value === undefined) delete answer[id];
    else answer[id] = value;
    fail("");
    update({ answer });
  }
  async function post() {
    if (disabled || decisionLocked(scope)) return;
    try {
      validateElicitationAnswer(spec, draft.answer, true);
    } catch (reason) {
      fail(String(reason));
      return;
    }
    const key = attempts.get(draft) ?? crypto.randomUUID();
    attempts.set(draft, key);
    setDecisionWrite(scope, { phase: "sending", message: "Posting…" });
    try {
      const result = await contribute(to, {
        decision: item.id,
        revision,
        key,
        body: note || "I recommend these choices.",
        ...(selected && { answer: draft.answer }),
      });
      clear();
      setDecisionWrite(scope, { phase: "review", message: `Posted to this chat · #${result.id}` });
    } catch {
      setDecisionWrite(scope, {
        phase: "review",
        message: "Post not confirmed. Retry unchanged to avoid a duplicate. Editing starts a new post.",
      });
    }
    refresh();
  }
  const retry = attempts.has(draft) && !busy;
  return (
    <form className="elicit-form" aria-busy={busy} onSubmit={(e) => e.preventDefault()}>
      <SuggestionFields spec={spec} form={{ draft, set, disabled: busy, authority: false }} />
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
      <div className="act">
        <span className="elicit-help">Shared with the owner and chat readers</span>
        <button
          type="button"
          className="btn primary send"
          disabled={disabled}
          onClick={(e) => {
            if (e.currentTarget.form?.reportValidity()) void post();
          }}
        >
          {postLabel(busy, retry, selected)}
        </button>
      </div>
      {error && (
        <p role="alert" className="refused">
          {error}
        </p>
      )}
      {write && !busy && (
        <p role={retry ? "alert" : "status"} className="elicit-help">
          {write.message}
        </p>
      )}
    </form>
  );
}

function Discussion(props: Props) {
  const { item, writable, scope } = props;
  const { spec, revision, status, contributions = [] } = item;
  const { draft } = useDecisionDraft(scope);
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
        <AdviceEditor {...props} spec={spec} revision={revision} />
      ) : (
        spec.fields.map((field) => <ArchivedField key={field.id} field={field} />)
      )}
      {contributions.length > 0 && (
        <section className="decision-voices" aria-label="Perspectives">
          <span className="label">
            Perspectives · {item.moreContributions ? "Latest " : ""}
            {contributions.length}
          </span>
          <Perspectives
            archive
            items={contributions}
            record={{ spec, answer: null }}
            draft={editable ? draft.answer : undefined}
          />
        </section>
      )}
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
  const scope = JSON.stringify(["shared-decision", props.scope, item.type, item.id, item.createdAt, revision]);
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
