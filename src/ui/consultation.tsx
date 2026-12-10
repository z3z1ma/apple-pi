import { useContext, useRef, useState } from "react";
import type { Consultation, ConsultationResponse, ConsultationFieldVotes } from "../core/consultation.ts";
import { consultationTerminal } from "../core/consultation.ts";
import { openNeeds } from "./attention.ts";
import { operation, showRefusal } from "./api.ts";
import type { HostState } from "./api.ts";
import { Live } from "./facts.ts";
import { displayElicitationValue } from "./elicitation.tsx";
import "./consultation.css";

const phases: Record<Consultation["phase"], string> = {
  independent: "Independent judgments in progress",
  peer_review: "Peer review in progress",
  awaiting_decision: "Awaiting your decision",
  decision_review: "Post-decision review in progress",
  complete: "Complete",
  cancelled: "Cancelled",
};

function Response({
  result,
  name,
  consultation,
}: {
  result: ConsultationResponse;
  name: string;
  consultation: Consultation;
}) {
  return (
    <article className="consult-response">
      <h4>
        {name}
        {result.confidence && <small> · {result.confidence} confidence</small>}
      </h4>
      {result.error ? (
        <p className="fail-fact">No response: {result.error}</p>
      ) : (
        <ResponseDetail result={result} consultation={consultation} />
      )}
    </article>
  );
}
function ResponseDetail({ result, consultation }: { result: ConsultationResponse; consultation: Consultation }) {
  return (
    <>
      {result.abstain ? (
        <p className="consult-recommendation">Abstained{result.abstentionReason && ` · ${result.abstentionReason}`}</p>
      ) : (
        <p className="consult-recommendation">{result.recommendation}</p>
      )}
      <p>{result.rationale}</p>
      {result.dissent && (
        <p className="consult-dissent">
          <b>Dissent</b> · {result.dissent}
        </p>
      )}
      <ResponseAnswer result={result} consultation={consultation} />
      <ResponseNotes result={result} />
    </>
  );
}
function ResponseAnswer({ result, consultation }: { result: ConsultationResponse; consultation: Consultation }) {
  if (!result.answer || !consultation.elicitation) return null;
  return (
    <dl className="consult-voted-fields">
      {consultation.elicitation.fields.flatMap((field) => {
        const value = Object.hasOwn(result.answer!, field.id) ? result.answer![field.id] : undefined;
        return value === undefined
          ? []
          : [
              <div key={field.id}>
                <dt>{field.label}</dt>
                <dd>{displayElicitationValue(field, value)}</dd>
              </div>,
            ];
      })}
    </dl>
  );
}
function ResponseNotes({ result }: { result: ConsultationResponse }) {
  const groups = [
    ["Assumptions", result.assumptions],
    ["Tradeoffs", result.tradeoffs],
    ["Alternatives", result.alternatives],
  ] as const;
  return (
    <>
      {groups.map(([title, values]) =>
        values?.length ? (
          <section key={title}>
            <b>{title}</b>
            <ul>
              {values.map((v, index) => (
                <li key={index}>{v}</li>
              ))}
            </ul>
          </section>
        ) : null,
      )}
      {result.changeCriteria && (
        <p>
          <b>What would change the judgment</b> · {result.changeCriteria}
        </p>
      )}
    </>
  );
}
function VoteTally({
  votes,
  consultation,
}: {
  votes: ConsultationFieldVotes[] | undefined;
  consultation: Consultation;
}) {
  if (!votes?.length) return null;
  return (
    <div className="consult-votes" aria-label="Vote tally">
      <h4 className="label">Typed votes</h4>
      {votes.map((tally) => (
        <FieldTally key={tally.fieldId} tally={tally} consultation={consultation} />
      ))}
    </div>
  );
}
function FieldTally({ tally, consultation }: { tally: ConsultationFieldVotes; consultation: Consultation }) {
  const field = consultation.elicitation?.fields.find((f) => f.id === tally.fieldId);
  return (
    <section>
      <h4>{field?.label ?? tally.fieldId}</h4>
      <ul>
        {tally.choices.map(({ value, count }) => (
          <li key={JSON.stringify(value)}>
            <b>{count}</b> · {field ? displayElicitationValue(field, value) : JSON.stringify(value)}
          </li>
        ))}
      </ul>
      <p className="consult-phase">
        {tally.participants} participants · {tally.abstentions} abstained · {tally.errors} errors · {tally.missing}{" "}
        missing
      </p>
    </section>
  );
}

function Round({
  title,
  round,
  consultation,
  compact = false,
}: {
  title: string;
  round: "judgments" | "reviews" | "decisionReviews";
  consultation: Consultation;
  compact?: boolean;
}) {
  const responses = consultation[round];
  if (!responses.length) return null;
  const votes = consultation.votes?.[round];
  const opinions = responses.map((result) => (
    <Response
      key={result.participantId}
      result={result}
      consultation={consultation}
      name={consultation.participants.find((p) => p.id === result.participantId)?.name ?? result.participantId}
    />
  ));
  const dissent = responses.filter((response) => response.dissent).length;
  return (
    <section className="consult-round">
      <h3 className="label">{title}</h3>
      <VoteTally votes={votes} consultation={consultation} />
      <details className="consult-opinions" open={!compact || !votes?.length}>
        <summary>
          {responses.length} individual responses · {dissent} with dissent
        </summary>
        {opinions}
      </details>
    </section>
  );
}

export function ConsultationEvidence({
  consultation,
  compact = false,
}: {
  consultation: Consultation;
  compact?: boolean;
}) {
  return (
    <div className="consult-evidence">
      <p className="consult-phase">
        <b>{phases[consultation.phase]}</b> · {consultation.participants.map((p) => p.name).join(", ")}
      </p>
      {consultation.cancellationReason && <p className="fail-fact">{consultation.cancellationReason}</p>}
      <Round title="Independent judgments" consultation={consultation} round="judgments" compact={compact} />
      <Round title="Peer review" consultation={consultation} round="reviews" compact={compact} />
      {consultation.decision !== null && (
        <section className="consult-round">
          <h3 className="label">Recorded decision</h3>
          <pre>
            {typeof consultation.decision === "string"
              ? consultation.decision
              : JSON.stringify(consultation.decision, null, 2)}
          </pre>
        </section>
      )}
      <Round title="Post-decision review" consultation={consultation} round="decisionReviews" />
    </div>
  );
}

export function ConsultationDecision({
  consultation,
  onDone,
}: {
  consultation: Consultation;
  onDone: (receipt: string) => void;
}) {
  const live = useContext(Live);
  const locked = useRef(false);
  const [decision, setDecision] = useState("");
  const [sending, setSending] = useState(false);
  async function submit() {
    if (!live || locked.current || !decision.trim()) return;
    locked.current = true;
    setSending(true);
    try {
      const result = await operation("consultation_decide", { id: consultation.id, decision: decision.trim() });
      if (result) onDone(`consultation ${consultation.id} · decision recorded`);
    } catch (error) {
      showRefusal(String(error));
    } finally {
      locked.current = false;
      setSending(false);
    }
  }
  return (
    <>
      <h2 className="question">{consultation.title}</h2>
      {consultation.description && <p className="consult-description">{consultation.description}</p>}
      <ConsultationEvidence consultation={consultation} />
      <form
        className="words"
        aria-busy={sending}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label htmlFor="consultation-decision">Your decision (the participants will review it)</label>
        <textarea
          id="consultation-decision"
          rows={4}
          value={decision}
          required
          disabled={!live || sending}
          onChange={(event) => setDecision(event.target.value)}
        />
        <div className="act">
          <button className="btn primary send" disabled={!live || sending || !decision.trim()}>
            Record decision
          </button>
        </div>
      </form>
    </>
  );
}

function ConsultationCard({ consultation }: { consultation: Consultation }) {
  const live = useContext(Live);
  const [cancelling, setCancelling] = useState(false);
  async function cancel() {
    if (!live || cancelling || !confirm(`Cancel consultation ${consultation.id}?`)) return;
    setCancelling(true);
    try {
      await operation("consultation_cancel", { id: consultation.id });
    } catch (error) {
      showRefusal(String(error));
    } finally {
      setCancelling(false);
    }
  }
  const terminal = consultationTerminal(consultation.phase);
  const pending = consultation.phase === "awaiting_decision";
  const key =
    consultation.elicitationId === null
      ? `consultation:${consultation.id}`
      : `elicitation:${consultation.elicitationId}`;
  return (
    <details className="consult-card" open={!terminal || undefined}>
      <summary>
        <b>{consultation.title}</b> <span>{phases[consultation.phase]}</span>
      </summary>
      {consultation.description && <p className="consult-description">{consultation.description}</p>}
      <ConsultationEvidence consultation={consultation} />
      {!terminal && (
        <div className="consult-actions">
          {pending && (
            <button className="btn primary" onClick={() => openNeeds(key)}>
              Answer
            </button>
          )}
          <button className="btn" disabled={!live || cancelling} onClick={() => void cancel()}>
            Cancel consultation
          </button>
        </div>
      )}
    </details>
  );
}

export function TaskConsultations({ state, task }: { state: HostState | undefined; task: number }) {
  const consultations = state?.consultations?.filter((c) => c.task === task) ?? [];
  return <ConsultationHistory consultations={consultations} />;
}

export function ConsultationHistory({ consultations }: { consultations: Consultation[] }) {
  if (!consultations.length) return null;
  return (
    <section className="task-consultations" aria-label="Consultations">
      <h2 className="label">
        Consultations <span className="count">{consultations.length}</span>
      </h2>
      {consultations.map((consultation) => (
        <ConsultationCard key={consultation.id} consultation={consultation} />
      ))}
    </section>
  );
}
