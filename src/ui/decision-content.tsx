import { DecisionVisual, DecisionOptionVisuals } from "./decision-visual.tsx";
import { type ReactNode, useContext, useId, useRef, useState } from "react";
import type { Consultation } from "../core/consultation.ts";
import type { Elicitation, ElicitationAnswer, ElicitationSpec, DecisionFeedback } from "../core/elicitation.ts";
import { consultationTerminal, consultationAwaitingHuman } from "../core/consultation.ts";
import { operation, showRefusal, type DecisionDetail, type HostState } from "./api.ts";
import { forMe, session } from "./identity.ts";
import { Live } from "./facts.ts";
import { ElicitationForm, type FieldFollowup } from "./elicitation.tsx";
import { DecisionUpdates } from "./decision-updates.tsx";
import { DecisionField } from "./decision-fields.tsx";
import { ConsultationEvidence } from "./consultation.tsx";
import { useDecisionRecord } from "./decision-record.ts";
import { decisionFeedback, useDecisionDraft } from "./decision-drafts.ts";
import { displayElicitationValue } from "./elicitation-value.ts";
import { RefChip } from "./instruments.tsx";

type ContentProps = { state: HostState | undefined; compact: boolean; onDone: (receipt: string) => void };

function receiptPreview(text: string, compact: boolean) {
  return compact && text.length > 240 ? `${text.slice(0, 240).trimEnd()}…` : text;
}
function ReceiptField({
  field,
  answer,
  feedback,
  compact,
}: {
  field: ElicitationSpec["fields"][number];
  answer: ElicitationAnswer;
  feedback?: DecisionFeedback | undefined;
  compact: boolean;
}) {
  const value = Object.hasOwn(answer, field.id) ? displayElicitationValue(field, answer[field.id]!) : "Not answered";
  const note = feedback?.fields?.[field.id];
  return (
    <div>
      <dt>{field.label}</dt>
      <dd>{receiptPreview(value, compact)}</dd>
      {note && <dd className="decision-recorded-note">{receiptPreview(note, compact)}</dd>}
    </div>
  );
}
export function DecisionReceipt({
  spec,
  answer,
  feedback,
  compact = false,
}: {
  spec: ElicitationSpec;
  answer: ElicitationAnswer;
  feedback?: DecisionFeedback | undefined;
  compact?: boolean;
}) {
  const fields = compact ? spec.fields.slice(0, 3) : spec.fields;
  return (
    <div className="decision-receipt">
      <span className="label">Recorded decision</span>
      <dl className="elicit-recorded-fields">
        {fields.map((field) => (
          <ReceiptField key={field.id} field={field} answer={answer} feedback={feedback} compact={compact} />
        ))}
      </dl>
      {fields.length < spec.fields.length && (
        <p className="count">
          + {spec.fields.length - fields.length} more recorded questions · view deliberation for all
        </p>
      )}
      {feedback?.rationale && (
        <div className="decision-recorded-rationale">
          <b>Rationale</b>
          <p>{receiptPreview(feedback.rationale, compact)}</p>
        </div>
      )}
    </div>
  );
}

function SpecEvidence({ spec }: { spec: ElicitationSpec }) {
  return (
    <>
      <DecisionVisual visual={spec.visual} />
      {!!spec.refs?.length && (
        <div className="evidence">
          <span className="label">Evidence</span>
          {spec.refs.map((ref) => (
            <RefChip key={ref} value={ref} />
          ))}
        </div>
      )}
    </>
  );
}

function PlainDecision({ record, state, compact, onDone }: ContentProps & { record: Elicitation }) {
  if (record.status === "pending" && !forMe(record.targetPerson?.id))
    return (
      <>
        <SpecEvidence spec={record.spec} />
        {record.spec.fields.map((field) => (
          <DecisionField key={field.id} field={field} state={state} compact={compact} />
        ))}
      </>
    );
  if (record.status === "pending")
    return <ElicitationForm elicitation={record} state={state} compact={compact} onDone={onDone} />;
  return (
    <>
      <SpecEvidence spec={record.spec} />
      {record.spec.fields.map((field) => (
        <DecisionOptionVisuals key={field.id} field={field} includeFieldLabel />
      ))}
      {record.answer ? (
        <DecisionReceipt spec={record.spec} answer={record.answer} feedback={record.feedback} />
      ) : (
        <p className="count">Cancelled without an answer.</p>
      )}
    </>
  );
}

function useFollowup(consultation: Consultation) {
  const live = useContext(Live);
  const lock = useRef(false);
  const callback: FieldFollowup = async (fieldId, kind, participantIds, question) => {
    if (!live || lock.current || consultation.phase !== "awaiting_decision")
      throw new Error("This decision is not accepting follow-ups.");
    lock.current = true;
    try {
      const result = await operation("consultation_followup", {
        id: consultation.id,
        fieldId,
        kind,
        participantIds,
        question,
      });
      if (!result) throw new Error("Follow-up not recorded. Review the refusal and try again.");
    } finally {
      lock.current = false;
    }
  };
  return forMe(consultation.targetPerson?.id) && live && consultation.phase === "awaiting_decision"
    ? callback
    : undefined;
}

function StructuredDeliberation({ consultation, state, compact }: ContentProps & { consultation: Consultation }) {
  const spec = consultation.elicitation!;
  const onFollowup = useFollowup(consultation);
  const answer =
    consultation.elicitationId !== null &&
    consultation.decision &&
    typeof consultation.decision === "object" &&
    !Array.isArray(consultation.decision)
      ? (consultation.decision as ElicitationAnswer)
      : undefined;
  return (
    <>
      <SpecEvidence spec={spec} />
      {answer && <DecisionReceipt spec={spec} answer={answer} feedback={consultation.feedback} />}
      <div className="decision-questions">
        {spec.fields.map((field) => (
          <DecisionField
            key={field.id}
            field={field}
            consultation={consultation}
            state={state}
            compact={compact}
            onFollowup={onFollowup}
          />
        ))}
      </div>
    </>
  );
}

function LinkedDecision({ consultation, state, compact, onDone }: ContentProps & { consultation: Consultation }) {
  const { detail, error, retry } = useDecisionRecord(
    "elicitation",
    consultation.elicitationId!,
    state,
    undefined,
    true,
  );
  const onFollowup = useFollowup(consultation);
  if (detail?.type === "elicitation" && detail.record.status === "pending") {
    return (
      <ElicitationForm
        elicitation={detail.record}
        consultation={consultation}
        state={state}
        compact={compact}

        onFollowup={onFollowup}
        onDone={onDone}
      />
    );
  }
  if (error)
    return (
      <p className="refused" role="alert">
        {error}{" "}
        <button className="btn small" onClick={retry}>
          Retry
        </button>
      </p>
    );
  if (detail?.type === "elicitation")
    return <PlainDecision record={detail.record} state={state} compact={compact} onDone={onDone} />;
  return (
    <p className="count" role="status">
      Loading the decision form…
    </p>
  );
}

function StandaloneDecision({ consultation, onDone }: { consultation: Consultation; onDone: ContentProps["onDone"] }) {
  const live = useContext(Live);
  const label = useId();
  const { draft, update, clear } = useDecisionDraft(`consultation:${consultation.id}`);
  const [sending, setSending] = useState(false);
  const [recorded, setRecorded] = useState(false);
  const [error, setError] = useState("");
  const locked = useRef(false);
  const text = String(draft.answer.decision ?? "");
  const disabled = !live || sending || recorded || consultation.phase === "followup";
  async function submit() {
    if (disabled || locked.current || !text.trim()) return;
    locked.current = true;
    setSending(true);
    try {
      const feedback = decisionFeedback(draft);
      const result = await operation("consultation_decide", {
        id: consultation.id,
        decision: text.trim(),
        ...(feedback && { feedback }),
      });
      if (result) {
        setRecorded(true);
        onDone(`consultation ${consultation.id} · decision recorded`);
        clear();
      } else setError("Decision not recorded. Please try again.");
    } catch (failure) {
      setError(String(failure));
    } finally {
      locked.current = false;
      setSending(false);
    }
  }
  return (
    <form
      className="elicit-form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      aria-busy={sending}
    >
      <label className="decision-rationale" htmlFor={label}>
        Your decision
        <textarea
          id={label}
          rows={3}
          required
          maxLength={12000}
          value={text}
          disabled={disabled}
          onChange={(event) => update({ answer: { decision: event.target.value } })}
        />
      </label>
      <label className="decision-rationale">
        Why this decision? <span className="count">optional · shared with the agents</span>
        <textarea
          rows={2}
          maxLength={12000}
          disabled={disabled}
          value={draft.rationale}
          onChange={(event) => update({ rationale: event.target.value })}
        />
      </label>
      {error && (
        <p role="alert" className="refused">
          {error}
        </p>
      )}
      <div className="act">
        <button className="btn primary send" disabled={disabled || !text.trim()}>
          {recorded ? "Recorded" : sending ? "Recording…" : "Record decision"}
        </button>
      </div>
    </form>
  );
}

function CancelConsultation({ consultation }: { consultation: Consultation }) {
  const live = useContext(Live);
  const [sending, setSending] = useState(false);
  if (
    (session()?.person.role === "member" && !consultationAwaitingHuman(consultation.phase)) ||
    consultation.decision !== null ||
    consultationTerminal(consultation.phase) ||
    (consultation.elicitationId !== null && consultation.phase === "awaiting_decision")
  )
    return null;
  async function cancel() {
    if (!live || sending || !confirm(`Cancel decision #${consultation.id}?`)) return;
    setSending(true);
    try {
      await operation("consultation_cancel", { id: consultation.id });
    } catch (error) {
      showRefusal(String(error));
    } finally {
      setSending(false);
    }
  }
  return (
    <button className="link" disabled={!live || sending} onClick={() => void cancel()}>
      Cancel consultation
    </button>
  );
}

function ConsultationDeliberation({ consultation, ...props }: ContentProps & { consultation: Consultation }) {
  const awaiting = consultationAwaitingHuman(consultation.phase);
  if (consultation.elicitation) {
    if (forMe(consultation.targetPerson?.id) && awaiting && consultation.elicitationId !== null)
      return <LinkedDecision consultation={consultation} {...props} />;
    return <StructuredDeliberation consultation={consultation} {...props} />;
  }
  return <ConsultationEvidence consultation={consultation} compact={props.compact} />;
}
function ConsultationContent({ consultation, ...props }: ContentProps & { consultation: Consultation }) {
  const eligible = forMe(consultation.targetPerson?.id);
  const awaiting = consultationAwaitingHuman(consultation.phase);
  return (
    <>
      <ConsultationDeliberation consultation={consultation} {...props} />
      {eligible && consultation.elicitationId === null && awaiting && (
        <StandaloneDecision consultation={consultation} onDone={props.onDone} />
      )}
      {consultation.elicitation && !!consultation.judgments.length && (
        <details className="decision-round-disclosure">
          <summary>Overall deliberation &amp; round record</summary>
          <ConsultationEvidence consultation={consultation} compact />
        </details>
      )}
      {eligible && <CancelConsultation consultation={consultation} />}
    </>
  );
}

export function DecisionContent({
  detail,
  evidence,
  ...props
}: ContentProps & { detail: DecisionDetail; evidence?: ReactNode }) {
  const description =
    detail.type === "elicitation"
      ? detail.record.spec.description
      : (detail.record.elicitation?.description ?? detail.record.description);
  return (
    <>
      {description && <p className="elicit-description">{description}</p>}
      {evidence}
      {detail.type === "elicitation" ? (
        <PlainDecision record={detail.record} {...props} />
      ) : (
        <ConsultationContent consultation={detail.record} {...props} />
      )}
      <DecisionUpdates detail={detail} />
    </>
  );
}
