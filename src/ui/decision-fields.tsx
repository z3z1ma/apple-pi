import { DecisionOptionVisuals } from "./decision-visual.tsx";
import { createContext, useContext, useId, useRef, useState, type ReactNode } from "react";
import type { Consultation, ConsultationResponse } from "../core/consultation.ts";
import type { ElicitationAnswer, ElicitationField } from "../core/elicitation.ts";
import type { HostState } from "./api.ts";
import { Mark, agentStyle, HumanMark } from "./marks.tsx";
import { RefChip } from "./words.tsx";
import { useDecisionDraft } from "./decision-drafts.ts";
import { Workspace } from "./views/host.tsx";
import { referencesIn } from "../references.ts";
import {
  fieldParticipants,
  formatFieldValue,
  numericScale,
  sameStance,
  sameAnswer,
  stanceLabel,
  type FieldParticipant,
  type FieldTurn,
} from "./decision-field-model.ts";
import "./decision-fields.css";

type FollowupKind = "clarification" | "reconsideration";
type FollowupCallback = (
  fieldId: string,
  kind: FollowupKind,
  participantIds: string[],
  question: string,
) => void | Promise<void>;
type Person = Consultation["participants"][number];
type Value = ElicitationAnswer[string];
interface DecisionFieldProps {
  field: ElicitationField;
  consultation?: Consultation | undefined;
  /** Recorded human answer only. Draft controls belong in children. */
  answer?: Value | undefined;
  draft?: Value | undefined;
  children?: ReactNode;
  note?: ReactNode;
  compact?: boolean | undefined;
  showHeading?: boolean | undefined;
  state?: HostState | undefined;
  onFollowup?: FollowupCallback | undefined;
}

type ComparisonProps = {
  field: ElicitationField;
  people: FieldParticipant[];
  state: HostState | undefined;
  reveal: (id: string) => void;
};

function PersonName({ person, state }: { person: Person; state: HostState | undefined }) {
  return (
    <span className="df-person">
      <Mark state={state} name={person.name} id={person.id} size="sm" />
      {person.name}
    </span>
  );
}

function AdviceChip({
  person,
  state,
  reveal,
  children,
}: {
  person: Person;
  state: HostState | undefined;
  reveal: ComparisonProps["reveal"];
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className="df-chip"
      style={agentStyle(state, person.name, person.id)}
      aria-label={`Read ${person.name}’s reasoning${children === undefined ? "" : ` · ${String(children)}`}`}
      onClick={() => reveal(person.id)}
    >
      <PersonName person={person} state={state} />
      {children}
    </button>
  );
}

function recommendedValues(person: FieldParticipant): string[] {
  const value = person.current?.value;
  return Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
}

function offeredOptions(
  field: Extract<ElicitationField, { kind: "choice" | "multi_choice" }>,
  people: FieldParticipant[],
) {
  const options = new Map(field.options.map((o) => [o.value, o.label]));
  for (const person of people) {
    for (const value of recommendedValues(person)) {
      if (!options.has(value)) options.set(value, value);
    }
  }
  return [...options];
}

function ChoiceComparison(props: ComparisonProps & { extrasOnly?: boolean }) {
  const { extrasOnly } = props;
  const { field, people } = props;
  if (field.kind !== "choice" && field.kind !== "multi_choice") return null;
  const options = offeredOptions(field, people).slice(extrasOnly ? field.options.length : 0);
  const none = people.filter((p) => Array.isArray(p.current?.value) && p.current.value.length === 0);
  if (!options.length && !none.length) return null;
  return (
    <dl
      className={extrasOnly ? "df-extras" : "df-options"}
      aria-label={extrasOnly ? "Additional recommendations" : "Recommendations by option"}
    >
      {options.map(([value, label]) => (
        <OptionAdvice
          key={value}
          label={label}
          people={people.filter((p) => recommendedValues(p).includes(value))}
          {...pickComparison(props)}
        />
      ))}
      {none.length > 0 && <OptionAdvice label="None" people={none} {...pickComparison(props)} />}
    </dl>
  );
}

const pickComparison = ({ state, reveal }: ComparisonProps) => ({ state, reveal });

function OptionAdvice({ label, people, state, reveal }: Omit<ComparisonProps, "field"> & { label: string }) {
  return (
    <div className="df-option">
      <dt>{label}</dt>
      <dd className="df-chips">
        {people.length === 0 ? (
          <span className="df-muted">No recommendation</span>
        ) : (
          people.map(({ person }) => <AdviceChip key={person.id} person={person} state={state} reveal={reveal} />)
        )}
      </dd>
    </div>
  );
}

// Advice is a sibling of the label, never a nested action or a selection event.
const InlineAdvice = createContext<ComparisonProps | null>(null);

export function DecisionOptions({ children, boolean }: { children: ReactNode; boolean?: boolean }) {
  const comparison = useContext(InlineAdvice);
  const name = boolean ? "elicit-boolean" : "elicit-options";
  if (!comparison) return <div className={name}>{children}</div>;
  return (
    <div
      className={`${name} df-options df-quick-summary${boolean ? " df-sides" : ""}`}
      role="group"
      aria-label={boolean ? "Recommendations by side" : "Recommendations by option"}
    >
      {children}
      <ChoiceComparison {...comparison} extrasOnly />
    </div>
  );
}

export function DecisionOption({ value, children }: { value: string | boolean; children: ReactNode }) {
  const comparison = useContext(InlineAdvice);
  const people = comparison?.people.filter((p) =>
    typeof value === "boolean" ? p.current?.value === value : recommendedValues(p).includes(value),
  );
  return (
    <div className={comparison ? "elicit-row df-option" : "elicit-row"}>
      {children}
      {comparison && !!people?.length && (
        <div className="df-chips">
          {people.map(({ person }) => (
            <AdviceChip key={person.id} person={person} {...pickComparison(comparison)} />
          ))}
        </div>
      )}
    </div>
  );
}

function BooleanComparison({ people, state, reveal }: ComparisonProps) {
  return (
    <dl className="df-options df-sides" aria-label="Recommendations by side">
      {[true, false].map((value) => (
        <OptionAdvice
          key={String(value)}
          label={value ? "Yes" : "No"}
          people={people.filter((p) => p.current?.value === value)}
          state={state}
          reveal={reveal}
        />
      ))}
    </dl>
  );
}

function NumberComparison({ people, state, reveal }: ComparisonProps) {
  const numbers = people.flatMap(({ person, current }) =>
    typeof current?.value === "number" && Number.isFinite(current.value) ? [{ person, value: current.value }] : [],
  );
  if (!numbers.length) return null;
  const scale = numericScale(numbers.map(({ value }) => value));
  return (
    <div className="df-numeric" role="group" aria-label="Numeric recommendations on shared scale">
      {numbers.map(({ person, value }) => (
        <div className="df-numeric-row" key={person.id} style={agentStyle(state, person.name, person.id)}>
          <AdviceChip person={person} state={state} reveal={reveal} />
          <span className="df-track" aria-hidden="true">
            <i style={{ left: `${scale.position(value)}%` }} />
          </span>
          <span className="df-number">{String(value)}</span>
        </div>
      ))}
      <div className="df-numeric-row df-axis" aria-hidden="true">
        <span />
        <div className="df-axis-labels">
          <span>{String(scale.min)}</span>
          {scale.min !== scale.max && <span>{String(scale.max)}</span>}
        </div>
        <span />
      </div>
    </div>
  );
}

function RankingComparison({
  field,
  people,
  state,
  reveal,
}: ComparisonProps & { field: Extract<ElicitationField, { kind: "ranked_choice" }> }) {
  const rankings = people.flatMap(({ person, current }) =>
    Array.isArray(current?.value) ? [{ person, order: current.value }] : [],
  );
  if (!rankings.length) return null;
  return (
    <div className="df-rank-wrap" tabIndex={0} role="region" aria-label="Compare agent rankings">
      <table className="df-rank">
        <thead>
          <tr>
            <th scope="col">Rank</th>
            {rankings.map(({ person }) => (
              <th key={person.id} scope="col">
                <AdviceChip person={person} state={state} reveal={reveal} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {field.options.map((option, index) => (
            <tr key={option.value}>
              <th scope="row">{index + 1}</th>
              {rankings.map(({ person, order }) => (
                <td key={person.id}>{order[index] === undefined ? "—" : formatFieldValue(field, order[index]!)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function preview(value: string, limit = 240) {
  return value.length > limit ? `${value.slice(0, limit).trimEnd()}…` : value;
}

function TextComparison({ people, state, reveal }: ComparisonProps) {
  const proposals = people.flatMap(({ person, current }) =>
    typeof current?.value === "string" ? [{ person, text: current.value }] : [],
  );
  return (
    <div className="df-proposals">
      {proposals.map(({ person, text }) => (
        <div key={person.id}>
          <AdviceChip person={person} state={state} reveal={reveal} />
          <p className="df-words">{preview(text)}</p>
        </div>
      ))}
    </div>
  );
}

function Comparison(props: ComparisonProps) {
  const { field } = props;
  switch (field.kind) {
    case "choice":
    case "multi_choice":
      return <ChoiceComparison {...props} field={field} />;
    case "boolean":
      return <BooleanComparison {...props} />;
    case "number":
      return <NumberComparison {...props} />;
    case "ranked_choice":
      return <RankingComparison {...props} field={field} />;
    case "text":
      return <TextComparison {...props} />;
  }
}

function Confidence({ turn, field }: { turn: FieldTurn; field: ElicitationField }) {
  const fieldConfidence = turn.response.fieldAdvice?.[field.id]?.confidence;
  const value = fieldConfidence ?? turn.response.confidence;
  return value ? (
    <span className="df-confidence">
      {value} {fieldConfidence ? "" : "overall "}confidence
    </span>
  ) : null;
}

function Opinion({ label, text }: { label: string; text?: string | undefined }) {
  return text ? (
    <div className="df-note">
      <span className="label">{label}</span>
      <p className="df-words">{text}</p>
    </div>
  ) : null;
}

function OpinionList({ label, values }: { label: string; values?: string[] | undefined }) {
  return values?.length ? (
    <div className="df-note">
      <span className="label">{label}</span>
      <ul>
        {values.map((v, index) => (
          <li key={index} className="df-words">
            {v}
          </li>
        ))}
      </ul>
    </div>
  ) : null;
}

function EvidenceItems({ values }: { values: string[] }) {
  return (
    <div className="df-evidence-items">
      {values.map((value, index) =>
        referencesIn(value).includes(value.trim()) ? (
          <RefChip key={index} value={value.trim()} />
        ) : (
          <p key={index} className="df-words">
            {value}
          </p>
        ),
      )}
    </div>
  );
}

function FieldAdvice({ field, response }: { field: ElicitationField; response: ConsultationResponse }) {
  const advice = response.fieldAdvice?.[field.id];
  if (!advice) return <OverallAdvice response={response} />;
  return (
    <>
      <Opinion label="Rationale" text={advice.rationale} />
      <Opinion label="Dissent" text={advice.dissent} />
      <OpinionList label="Objections" values={advice.objections} />
      <Opinion label="Why the stance changed" text={advice.changeReason} />
      <Opinion label="What would change the stance" text={advice.changeCriteria} />
      <OpinionList label="Assumptions" values={advice.assumptions} />
      {advice.optionCritiques?.map(({ value, critique }, index) => (
        <Opinion key={index} label={`Critique · ${formatFieldValue(field, value)}`} text={critique} />
      ))}
      {advice.evidence?.length ? (
        <div className="df-note">
          <span className="label">Cited evidence</span>
          <EvidenceItems values={advice.evidence} />
        </div>
      ) : null}
      <Opinion label="Reason for abstention" text={advice.abstentionReason ?? response.abstentionReason} />
      {(response.rationale || response.dissent) && (
        <details className="df-overall">
          <summary>Overall reasoning</summary>
          <OverallAdvice response={response} />
        </details>
      )}
    </>
  );
}

function OverallAdvice({ response }: { response: ConsultationResponse }) {
  return (
    <>
      <Opinion label="Overall rationale" text={response.rationale} />
      <Opinion label="Overall dissent" text={response.dissent} />
      <Opinion label="Reason for abstention" text={response.abstentionReason} />
      <OpinionList label="Overall assumptions" values={response.assumptions} />
      <OpinionList label="Tradeoffs" values={response.tradeoffs} />
      <OpinionList label="Alternatives" values={response.alternatives} />
      <Opinion label="What would change the judgment" text={response.changeCriteria} />
    </>
  );
}

function TurnRecord({ field, turn }: { field: ElicitationField; turn: FieldTurn }) {
  return (
    <article className="df-turn">
      <header className="df-turn-heading">
        <span className="label">{turn.stage}</span>
        <Confidence turn={turn} field={field} />
      </header>
      <p className={`df-stance ${turn.status === "error" ? "df-failure" : ""}`}>{stanceLabel(field, turn)}</p>
      {turn.status === "error" ? (
        <p className="df-failure df-words">{turn.response.error}</p>
      ) : (
        <FieldAdvice field={field} response={turn.response} />
      )}
    </article>
  );
}

function Stance({ field, participant }: { field: ElicitationField; participant: FieldParticipant }) {
  const { current, previous, latest } = participant;
  if (!current)
    return (
      <span className={latest?.status === "error" ? "df-failure" : "df-muted"}>
        {latest ? stanceLabel(field, latest) : "No response recorded"}
      </span>
    );
  const changed = previous && !sameStance(field, previous, current);
  return (
    <span className="df-current">
      {changed && (
        <>
          <span className="df-before">{preview(stanceLabel(field, previous), 100)}</span>
          <span aria-label="changed to"> → </span>
        </>
      )}
      <span>{preview(stanceLabel(field, current), 100)}</span>
    </span>
  );
}

function LatestStatus({ field, participant }: { field: ElicitationField; participant: FieldParticipant }) {
  const { current, latest } = participant;
  if (!current || !latest || latest.key === current.key) return null;
  return (
    <span className={latest.status === "error" ? "df-failure" : "df-muted"}>
      {latest.stage}: {stanceLabel(field, latest)}
    </span>
  );
}

function ParticipantRecord({
  field,
  participant,
  state,
  register,
}: {
  field: ElicitationField;
  participant: FieldParticipant;
  state: HostState | undefined;
  register: (el: HTMLDetailsElement | null) => void;
}) {
  const { person, turns, current } = participant;
  return (
    <details className="df-participant" ref={register}>
      <summary>
        <span className="df-participant-summary">
          <PersonName person={person} state={state} />
          <Stance field={field} participant={participant} />
          {current && <span className="df-muted">{current.stage}</span>}
          {current && <Confidence field={field} turn={current} />}
          <LatestStatus field={field} participant={participant} />
        </span>
      </summary>
      <div className="df-turns">
        {turns.map((turn) => (
          <TurnRecord key={turn.key} turn={turn} field={field} />
        ))}
        {turns.length === 0 && <p className="df-muted">No sealed response.</p>}
      </div>
    </details>
  );
}

function latestObjection(field: ElicitationField, participant: FieldParticipant) {
  // A failed reply or a clarification without a position cannot retract an explicit concern.
  return concern(field, participant.latest) ?? concern(field, participant.current);
}

function concern(field: ElicitationField, latest: FieldTurn | undefined) {
  if (!latest || latest.status === "error") return null;
  const advice = latest.response.fieldAdvice?.[field.id];
  const objection = advice?.objections?.[0];
  if (objection) return { text: objection, stage: latest.stage, scope: "Objection" };
  if (advice?.dissent) return { text: advice.dissent, stage: latest.stage, scope: "Dissent" };
  return null;
}

function Objections({ field, people, state, reveal }: ComparisonProps) {
  const objections = people.flatMap((p) => {
    const objection = latestObjection(field, p);
    return objection ? [{ person: p.person, ...objection }] : [];
  });
  if (!objections.length) return null;
  return (
    <div className="df-objections" role="group" aria-label="Latest attributed objections">
      {objections.map(({ person, text, stage, scope }) => (
        <div className="df-objection" key={person.id}>
          <header>
            <span className="label">{scope}</span>
            <AdviceChip person={person} state={state} reveal={reveal} />
            <span className="df-muted">{stage}</span>
          </header>
          <p className="df-words">{preview(text, 350)}</p>
        </div>
      ))}
    </div>
  );
}

function FollowupHistory({
  consultation,
  field,
  state,
  reveal,
}: { consultation: Consultation } & Pick<ComparisonProps, "field" | "state" | "reveal">) {
  const turns = (consultation.followups ?? []).filter((turn) => turn.fieldId === field.id);
  if (!turns.length) return null;
  return (
    <details
      className="df-follow-history"
      open={consultation.phase === "followup" || consultation.phase === "awaiting_decision" || undefined}
    >
      <summary>
        Follow-ups <span className="count">{turns.length}</span>
      </summary>
      {turns.map((turn) => (
        <div className="df-follow-turn" key={turn.id}>
          <header>
            <HumanMark size="sm" />
            <span className="label">
              {turn.kind === "clarification" ? "Clarification" : "Reconsideration"} #{turn.id} · {turn.status}
            </span>
          </header>
          {turn.askedBy && (
            <p className="count">
              Asked by {turn.askedBy.name} (person:{turn.askedBy.id})
            </p>
          )}
          <p className="df-words">{turn.question}</p>
          {turn.status !== "complete" && (
            <div className="df-chips">
              <span className="df-muted">To</span>
              {consultation.participants
                .filter((p) => turn.participantIds.includes(p.id))
                .map((person) => (
                  <AdviceChip key={person.id} person={person} state={state} reveal={reveal} />
                ))}
            </div>
          )}
          {turn.status === "pending" && <p className="df-muted">Responses appear when this round seals.</p>}
          {turn.status === "complete" &&
            turn.responses.map((response) => {
              const participant = consultation.participants.find((p) => p.id === response.participantId);
              return (
                participant && (
                  <div key={participant.id} className="df-reply">
                    <AdviceChip person={participant} state={state} reveal={reveal} />
                    <p className={response.error ? "df-failure" : "df-words"}>
                      {preview(
                        response.error ?? response.fieldAdvice?.[field.id]?.rationale ?? response.rationale,
                        420,
                      )}
                    </p>
                  </div>
                )
              );
            })}
        </div>
      ))}
    </details>
  );
}

function FollowupEditor({
  field,
  consultation,
  state,
  onFollowup,
}: {
  field: ElicitationField;
  consultation: Consultation;
  state: HostState | undefined;
  onFollowup: FollowupCallback;
}) {
  const { draft, update, clear } = useDecisionDraft(`followup:${consultation.id}:${field.id}`);
  const { answer, rationale: question } = draft;
  const kind = answer.kind;
  const ids = Array.isArray(answer.ids) ? answer.ids : [];
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const inputId = useId();
  function start(kind: FollowupKind) {
    update({
      answer: { kind, ids: consultation.participants.map((p) => p.id) },
      rationale:
        kind === "reconsideration"
          ? "Please reconsider your advice for this question in light of the other responses."
          : "",
    });
    setError("");
  }
  async function submit() {
    if (!kind || !ids.length || !question.trim() || locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      await onFollowup(field.id, kind as FollowupKind, ids, question.trim());
      clear();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      locked.current = false;
    }
  }
  if (!kind)
    return (
      <div className="df-follow-actions">
        <button className="btn small" type="button" onClick={() => start("clarification")}>
          Ask follow-up
        </button>
        <button className="btn small" type="button" onClick={() => start("reconsideration")}>
          Request reconsideration
        </button>
      </div>
    );
  return (
    <div className="df-follow-editor" aria-busy={busy}>
      <label className="label" htmlFor={inputId}>
        {kind === "clarification" ? "Follow-up question" : "Reconsideration request"}
      </label>
      <textarea
        id={inputId}
        autoFocus
        rows={2}
        value={question}
        maxLength={4000}
        disabled={busy}
        onChange={(e) => update({ rationale: e.target.value })}
      />
      <fieldset className="df-targets" disabled={busy}>
        <legend className="label">Ask agents</legend>
        {consultation.participants.map((person) => (
          <label key={person.id}>
            <input
              type="checkbox"
              checked={ids.includes(person.id)}
              onChange={(e) =>
                update({
                  answer: { kind, ids: e.target.checked ? [...ids, person.id] : ids.filter((id) => id !== person.id) },
                })
              }
            />
            <PersonName person={person} state={state} />
          </label>
        ))}
      </fieldset>
      {error && (
        <p role="alert" className="df-failure">
          {error}
        </p>
      )}
      <div className="df-follow-actions">
        <button type="button" className="btn small" disabled={busy} onClick={clear}>
          Cancel
        </button>
        <button
          type="button"
          className="btn small primary"
          disabled={busy || !question.trim() || !ids.length}
          onClick={() => void submit()}
        >
          {busy ? "Sending…" : "Send request"}
        </button>
      </div>
    </div>
  );
}

function DraftAlignment({ field, people, draft }: ComparisonProps & { draft: Value | undefined }) {
  const recommendations = people.filter((p) => p.current?.status === "recommended");
  if (!recommendations.length || draft === undefined) return null;
  const matches = recommendations.filter((p) => sameAnswer(field, p.current?.value, draft));
  const different = recommendations.filter((p) => !matches.includes(p));
  const names = (group: FieldParticipant[]) => group.map((p) => p.person.name).join(", ");
  return (
    <div className="df-alignment" role="status">
      <HumanMark size="sm" />
      <span>Your draft</span>
      {!!matches.length && (
        <span>
          Matches <b>{names(matches)}</b>
        </span>
      )}
      {!!different.length && (
        <span>
          Differs from <b>{names(different)}</b>
        </span>
      )}
    </div>
  );
}

function ChangedPositions({ field, people, state, reveal }: ComparisonProps) {
  return people.map((p) => {
    if (!p.previous || !p.current) return null;
    const changed = p.turns
      .slice(p.turns.indexOf(p.previous) + 1)
      .find((turn) => turn.status === "recommended" || turn.status === "abstained");
    const reason = changed?.response.fieldAdvice?.[field.id]?.changeReason;
    return (
      <div className="df-shift" key={p.person.id}>
        <AdviceChip person={p.person} state={state} reveal={reveal} />
        <span>Changed position</span>
        <Stance participant={p} field={field} />
        {reason && <p className="df-words">{preview(reason)}</p>}
      </div>
    );
  });
}

function DraftCritiques({ field, draft, people, state, reveal }: ComparisonProps & { draft: Value | undefined }) {
  if (draft === undefined || (field.kind !== "choice" && field.kind !== "multi_choice")) return null;
  const selected = Array.isArray(draft) ? draft : [draft];
  return people.map(({ person, current, latest }) => {
    const advice =
      latest?.response.fieldAdvice?.[field.id]?.optionCritiques ??
      current?.response.fieldAdvice?.[field.id]?.optionCritiques;
    return advice
      ?.filter(({ value }) => selected.includes(value))
      .map(({ value, critique }, index) => (
        <div className="df-objection" key={`${person.id}:${index}`}>
          <header>
            <AdviceChip person={person} state={state} reveal={reveal} />
            On {formatFieldValue(field, value)}
          </header>
          <p className="df-words">{preview(critique)}</p>
        </div>
      ));
  });
}

function QuickSummary({ field, people, state, reveal }: ComparisonProps) {
  return (
    <div className="df-quick-summary" aria-label="Attributed recommendations" role="group">
      {people.map((participant) => (
        <div key={participant.person.id} className="df-quick-row">
          <AdviceChip person={participant.person} state={state} reveal={reveal} />
          <Stance field={field} participant={participant} />
          {participant.current && <Confidence turn={participant.current} field={field} />}
          <LatestStatus field={field} participant={participant} />
        </div>
      ))}
    </div>
  );
}

function DeliberationDetail({
  field,
  people,
  state,
  reveal,
  register,
  inline,
}: ComparisonProps & { register: (id: string, el: HTMLDetailsElement | null) => void; inline: boolean }) {
  const props = { field, people, state, reveal };
  return (
    <div className="df-deliberation-detail">
      {!inline && <Comparison {...props} />}
      <div className="df-records" role="group" aria-label="Individual reasoning">
        {people.map((p) => (
          <ParticipantRecord
            key={p.person.id}
            field={field}
            participant={p}
            state={state}
            register={(el) => register(p.person.id, el)}
          />
        ))}
      </div>
    </div>
  );
}

function AdviceHighlights({
  comparison,
  inline,
  compact,
  draft,
}: {
  comparison: ComparisonProps;
  inline: boolean;
  compact: boolean;
  draft: Value | undefined;
}) {
  return (
    <>
      <DraftAlignment {...comparison} draft={draft} />
      {compact && !inline && <QuickSummary {...comparison} />}
      {inline && <MissingPositions {...comparison} />}
      <ChangedPositions {...comparison} />
      <DraftCritiques {...comparison} draft={draft} />
      <Objections {...comparison} />
    </>
  );
}

function Deliberation({
  field,
  consultation,
  state,
  onFollowup,
  compact,
  draft,
  children,
}: {
  draft: Value | undefined;
  children: ReactNode;
  field: ElicitationField;
  consultation: Consultation;
  state: HostState | undefined;
  onFollowup: FollowupCallback | undefined;
  compact: boolean;
}) {
  const people = fieldParticipants(consultation, field);
  const records = useRef(new Map<string, HTMLDetailsElement>());
  const disclosure = useRef<HTMLDetailsElement>(null);
  function reveal(id: string) {
    const record = records.current.get(id);
    if (!record) return;
    if (disclosure.current) disclosure.current.open = true;
    record.open = true;
    record.scrollIntoView({ block: "nearest" });
    record.querySelector("summary")?.focus({ preventScroll: true });
  }
  const comparison = { field, people, state, reveal };
  const inline = !!children && inlineChoices(field);
  function register(id: string, el: HTMLDetailsElement | null) {
    if (el) records.current.set(id, el);
    else records.current.delete(id);
  }
  return (
    <>
      <InlineAdvice.Provider value={inline ? comparison : null}>{children}</InlineAdvice.Provider>
      <div className="df-deliberation">
        {people.some((p) => p.turns.length) ? (
          <div className="df-advice">
            <AdviceHighlights comparison={comparison} inline={inline} compact={compact} draft={draft} />
            <details className="df-question-detail" open={(!compact && !inline) || undefined} ref={disclosure}>
              <summary>{inline ? "Reasoning & history" : "Compare recommendations & reasoning"}</summary>
              <DeliberationDetail {...comparison} inline={inline} register={register} />
            </details>
          </div>
        ) : (
          <p className="df-muted">
            {consultation.phase === "independent"
              ? "Independent judgments appear when the round seals."
              : "No response recorded."}
          </p>
        )}
        <FollowupHistory consultation={consultation} field={field} state={state} reveal={reveal} />
        {onFollowup && consultation.phase === "awaiting_decision" && (
          <FollowupEditor field={field} consultation={consultation} state={state} onFollowup={onFollowup} />
        )}
      </div>
    </>
  );
}

function inlineChoices(field: ElicitationField) {
  return field.kind === "choice" || field.kind === "multi_choice" || field.kind === "boolean";
}

function MissingPositions(props: ComparisonProps) {
  const missing = props.people.filter((p) => p.current?.status !== "recommended" || p.latest !== p.current);
  return missing.length ? <QuickSummary {...props} people={missing} /> : null;
}

function FieldHeading({ field, titleId }: { field: ElicitationField; titleId: string }) {
  return (
    <header className="df-heading">
      <h3 id={titleId}>
        {field.label}
        {field.required === false && <small> optional</small>}
      </h3>
      {field.description && <p className="df-description">{field.description}</p>}
    </header>
  );
}

function OpenAlternatives({
  field,
  controls,
  consultation,
}: {
  field: ElicitationField;
  controls: ReactNode;
  consultation: Consultation | undefined;
}) {
  if (controls || consultation?.judgments.length) return null;
  if (!("options" in field)) return null;
  return (
    <dl className="brief-positions">
      {field.options.map((option) => (
        <div className="brief-line" key={option.value}>
          <dt>
            <strong>{option.label}</strong>
          </dt>
          {option.description && <dd>{option.description}</dd>}
        </div>
      ))}
    </dl>
  );
}

function wrapControls(children: ReactNode) {
  return children && <div className="df-answer">{children}</div>;
}

export function DecisionField({
  field,
  consultation,
  answer,
  draft,
  children,
  note,
  compact = false,
  showHeading = true,
  state,
  onFollowup,
}: DecisionFieldProps) {
  const workspace = useContext(Workspace);
  const titleId = useId();
  const controls = wrapControls(children);
  return (
    <section
      className={`decision-field${compact ? " df-compact" : ""}`}
      aria-labelledby={showHeading ? titleId : undefined}
      aria-label={showHeading ? undefined : field.label}
    >
      {showHeading && <FieldHeading field={field} titleId={titleId} />}
      <OpenAlternatives field={field} controls={controls} consultation={consultation} />
      <DecisionOptionVisuals field={field} />
      {consultation ? (
        <Deliberation
          field={field}
          consultation={consultation}
          state={state ?? workspace.state}
          onFollowup={onFollowup}
          compact={compact}
          draft={draft}
        >
          {controls}
        </Deliberation>
      ) : (
        controls
      )}
      {note}
      {answer !== undefined && (
        <div className="df-recorded-answer">
          <p className="label">
            <HumanMark size="sm" /> Recorded answer
          </p>
          <p className="df-words">{formatFieldValue(field, answer)}</p>
        </div>
      )}
    </section>
  );
}
