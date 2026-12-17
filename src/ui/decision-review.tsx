// A candidate can only reach this host dialog through an explicit click outside the frame.
// Capture a snapshot: neither another proposal nor a live update can change what Confirm sends.
import { useId, useLayoutEffect, useRef } from "react";
import type { Elicitation, ElicitationAnswer, ElicitationField } from "../core/elicitation.ts";
import { type DecisionDraft, decisionFeedback } from "./decision-drafts.ts";
import { displayElicitationValue } from "./elicitation-value.ts";
import "./decision-review.css";

export type Review =
  | { kind: "proposal"; source: string; patch: ElicitationAnswer; draft: DecisionDraft }
  | { kind: "answer"; draft: DecisionDraft };

// Preserve whitespace, types and rank order. Don't let bidi control characters in an
// option value make a different value appear to be the one being submitted.
function exact(value: unknown, indent?: number) {
  return JSON.stringify(value, null, indent).replace(
    /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}
export function ExactAnswer({ answer }: { answer: ElicitationAnswer }) {
  return (
    <pre dir="ltr" className="decision-exact-values">
      {exact(answer, 2)}
    </pre>
  );
}

function Value({ field, answer }: { field: ElicitationField; answer: ElicitationAnswer }) {
  if (!Object.hasOwn(answer, field.id)) return <span className="elicit-help">Not answered</span>;
  const value = answer[field.id]!;
  return (
    <>
      {"options" in field && <bdi>{displayElicitationValue(field, value)}</bdi>}
      <code dir="ltr">{exact(value)}</code>
    </>
  );
}
function ReviewValues({ record, review }: { record: Elicitation; review: Review }) {
  const { draft } = review;
  const proposal = review.kind === "proposal" ? review.patch : undefined;
  const fields = record.spec.fields.filter((field) => !proposal || Object.hasOwn(proposal, field.id));
  const feedback = !proposal && decisionFeedback(draft);
  return (
    <dl>
      {fields.map((field) => (
        <div key={field.id}>
          <dt>
            <bdi>{field.label}</bdi> <code>{field.id}</code>
          </dt>
          {proposal && (
            <dd>
              <span className="label">Current</span>
              <Value field={field} answer={draft.answer} />
            </dd>
          )}
          <dd>
            {proposal && <span className="label">Proposed</span>}
            <Value field={field} answer={proposal ?? draft.answer} />
          </dd>
          {feedback && Object.hasOwn(feedback.fields ?? {}, field.id) && (
            <dd>
              <span className="label">Note</span>
              <bdi>{feedback.fields![field.id]}</bdi>
            </dd>
          )}
        </div>
      ))}
      {feedback && feedback.rationale && (
        <div>
          <dt>Rationale</dt>
          <dd>
            <bdi>{feedback.rationale}</bdi>
          </dd>
        </div>
      )}
    </dl>
  );
}

export function DecisionReview({
  record,
  review,
  close,
  accept,
  disabled,
}: {
  record: Elicitation;
  review: Review;
  close: () => void;
  accept: () => void;
  disabled: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const revision = useId();
  const question = useId();
  useLayoutEffect(() => {
    dialog.current!.showModal();
  }, []);
  const proposal = review.kind === "proposal";
  return (
    <dialog
      className="decision-review"
      ref={dialog}
      aria-labelledby={title}
      aria-describedby={`${revision} ${question}`}
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => event.stopPropagation()}
      onClose={(event) => {
        event.stopPropagation();
        close();
      }}
    >
      <header>
        <span id={revision} className="label">
          Apple Pi · Decision {record.id} · Revision {record.revision ?? 1}
        </span>
        <h2 id={title} tabIndex={-1} autoFocus>
          {proposal ? "Compare proposal" : "Review answer"}
        </h2>
        <strong id={question}>{record.spec.title}</strong>
        {proposal ? (
          <p>
            From <bdi>{review.source}</bdi>. Only the fields below will change. Nothing will be submitted.
          </p>
        ) : (
          <p>This records your answer and any notes for the workspace. It does not run an action.</p>
        )}
      </header>
      <ReviewValues record={record} review={review} />
      <footer>
        <button type="button" className="btn" onClick={() => dialog.current!.close()}>
          {proposal ? "Keep current draft" : "Back to editing"}
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={disabled}
          onClick={() => {
            dialog.current!.close();
            accept();
          }}
        >
          {proposal ? "Use draft" : "Submit answer"}
        </button>
      </footer>
    </dialog>
  );
}
