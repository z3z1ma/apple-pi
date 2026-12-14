import { useContext, useRef, useState } from "react";
import { MAX_CONTRIBUTIONS, type Consultation, type ConsultationContribution } from "../core/consultation.ts";
import type { Elicitation, ElicitationField, ElicitationAnswer } from "../core/elicitation.ts";
import { operation, type DecisionDetail, type HostState } from "./api.ts";
import {
  formatFieldValue,
  fieldParticipants,
  sameAnswer,
  stanceLabel,
  type FieldParticipant,
  type FieldTurn,
} from "./decision-field-model.ts";
import { useDecisionDraft } from "./decision-drafts.ts";
import { Live } from "./facts.ts";
import { forMe } from "./identity.ts";
import { Workspace } from "./instruments.tsx";
import { Mark } from "./marks.tsx";
import { When } from "./time.tsx";
import "./decision-brief.css";

type BriefProps = { consultation: Consultation; state: HostState | undefined };
type Position = { turn: FieldTurn; people: FieldParticipant[] };

function positions(c: Consultation, field: ElicitationField) {
  const groups: Position[] = [];
  for (const p of fieldParticipants(c, field)) {
    if (p.current?.status !== "recommended") continue;
    const existing = groups.find((g) => sameAnswer(field, g.turn.value, p.current?.value));
    if (existing) existing.people.push(p);
    else groups.push({ turn: p.current, people: [p] });
  }
  return { field, groups };
}

function recorded(c: Consultation, field: ElicitationField) {
  if (!c.elicitationId || !c.decision || typeof c.decision !== "object" || !Object.hasOwn(c.decision, field.id)) return;
  return (c.decision as ElicitationAnswer)[field.id];
}

function PositionLine({
  group,
  field,
  consultation,
  state,
}: BriefProps & { group: Position; field: ElicitationField }) {
  const value = recorded(consultation, field);
  const matched = value !== undefined && sameAnswer(field, group.turn.value, value);
  const advice = group.turn.response.fieldAdvice?.[field.id];
  return (
    <div className="brief-line">
      <div className="brief-position">
        <b>{stanceLabel(field, group.turn)}</b>
        {value !== undefined && <small>{matched ? "Matches decision" : "Differs from decision"}</small>}
      </div>
      <div className="brief-byline">
        {group.people.map(({ person, previous, latest, current }) => (
          <span key={person.id}>
            <Mark state={state} name={person.name} id={person.id} size="sm" />
            {person.name}
            {latest !== current ? <small>earlier</small> : previous ? <small>revised</small> : null}
          </span>
        ))}
      </div>
      <p>{advice?.rationale ?? group.turn.response.rationale}</p>
    </div>
  );
}

function sealedResponses(c: Consultation) {
  return c.contributionReviews ?? (c.reviews.length ? c.reviews : c.judgments);
}
function followupRounds(c: Consultation) {
  return c.followups ?? [];
}
function reservation(c: Consultation) {
  const latest = [...followupRounds(c)]
    .reverse()
    .flatMap((f) => f.responses)
    .concat(sealedResponses(c));
  for (const r of [...c.decisionReviews, ...latest]) {
    const field = Object.values(r.fieldAdvice ?? {}).find((a) => a.dissent || a.objections?.length);
    const text = r.dissent || field?.dissent || field?.objections?.[0];
    if (text)
      return {
        name: c.participants.find((p) => p.id === r.participantId)?.name,
        text,
        post: c.decisionReviews.includes(r),
      };
  }
  return undefined;
}

// Show one point of tension first, never a winner inferred from headcount.
export function DecisionBrief({ consultation: c, state }: BriefProps) {
  const responses = sealedResponses(c);
  const concern = reservation(c);
  const failures = responses.filter((r) => r.error).length;
  if (!responses.length) return null;
  return (
    <section className="decision-brief" aria-label="Perspectives at a glance">
      <Positions consultation={c} state={state} />
      {concern && (
        <div className="brief-concern">
          <b>
            {concern.post ? "After decision" : "Concern raised"}
            {concern.name && ` by ${concern.name}`}
          </b>
          <p>{concern.text}</p>
        </div>
      )}
      {failures > 0 && (
        <small>
          {failures} {failures === 1 ? "response" : "responses"} unavailable
        </small>
      )}
    </section>
  );
}

function Positions({ consultation: c, state }: BriefProps) {
  const fields = c.elicitation?.fields.map((field) => positions(c, field)) ?? [];
  const split = fields.filter((f) => f.groups.length > 1);
  const focus = split[0] ?? fields.find((f) => f.groups.length);
  if (!focus) return <FirstRecommendation c={c} />;
  return (
    <>
      <div className="brief-topic">
        <span>{split.length ? "Different views" : "Recommended"}</span> <strong>{focus.field.label}</strong>
      </div>
      <div className="brief-positions">
        {focus.groups.slice(0, 3).map((group) => (
          <PositionLine
            key={group.turn.response.participantId}
            group={group}
            field={focus.field}
            consultation={c}
            state={state}
          />
        ))}
      </div>
      {focus.groups.length > 3 && <small>+ {focus.groups.length - 3} more positions</small>}
      {split.length > 1 && (
        <small>
          Also split on{" "}
          {split
            .slice(1)
            .map((f) => f.field.label)
            .join(", ")}
        </small>
      )}
    </>
  );
}
function FirstRecommendation({ c }: { c: Consultation }) {
  const first = sealedResponses(c).find((r) => !r.error && !r.abstain);
  if (!first) return null;
  return (
    <p>
      <b>{c.participants.find((p) => p.id === first.participantId)?.name}</b> · {first.recommendation}
    </p>
  );
}

const prompts = {
  proposal: "What if we combined the two approaches?",
  constraint: "What must be true for this to work?",
  challenge: "Which assumption should the team revisit?",
};
function Contribution({ entry, c }: { entry: ConsultationContribution; c: Consultation }) {
  const field = c.elicitation?.fields.find((f) => f.id === entry.fieldId);
  const responses = entry.round === "peer_review" ? c.reviews : c.contributionReviews;
  const label = entry.round === "peer_review" ? "peer review" : "additional review";
  return (
    <li>
      <div>
        <b>
          {entry.author?.name ?? "Human"} · {entry.kind}
        </b>
        <When at={entry.createdAt} />
      </div>
      {field && <small>{field.label}</small>}
      <p>{entry.text}</p>
      <small>
        {responses?.length
          ? `Included in ${label}`
          : c.phase === "cancelled"
            ? "Review cancelled"
            : `Queued for ${label}`}
      </small>
    </li>
  );
}

function useContribution(c: Consultation) {
  const { draft, update, clear } = useDecisionDraft(`contribution:${c.id}`);
  const kind = (draft.answer.kind ?? "proposal") as ConsultationContribution["kind"];
  const fieldId = String(draft.answer.fieldId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const locked = useRef(false);
  const text = draft.rationale.trim();
  const early = c.phase === "independent" || c.phase === "peer_review";
  const focus = fieldId || c.elicitation?.fields[0]?.id;
  async function send() {
    if (!text || locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      const result = early
        ? await operation("consultation_contribute", { id: c.id, kind, text, ...(fieldId && { fieldId }) })
        : await operation("consultation_followup", {
            id: c.id,
            kind: "reconsideration",
            fieldId: focus,
            question: `${kind}: ${text}`,
          });
      if (result) clear();
      else setError("Not shared. Your draft is still here.");
    } catch (failure) {
      setError(String(failure));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  return { draft, update, kind, fieldId, busy, error, send, early, focus };
}

function editorState(c: Consultation, live: boolean, busy: boolean, early: boolean, focus: string | undefined) {
  const ready = c.phase === "awaiting_decision" && !!focus;
  const limit = (c.contributions?.length ?? 0) >= MAX_CONTRIBUTIONS;
  const enabled = live && !busy && (early ? !limit : ready);
  return { ready, limit, enabled };
}

function ContributionEditor({ c }: { c: Consultation }) {
  const live = useContext(Live);
  const { draft, update, kind, fieldId, busy, error, send, early, focus } = useContribution(c);
  const { ready, limit, enabled } = editorState(c, !!live, busy, early, focus);
  if (!early && !draft.rationale) return null;
  return (
    <form
      className="contribution-editor"
      onSubmit={(event) => {
        event.preventDefault();
        if (enabled) void send();
      }}
    >
      <div className="contribution-tools">
        <select
          aria-label="Contribution type"
          value={kind}
          disabled={busy}
          onChange={(e) => update({ answer: { ...draft.answer, kind: e.target.value } })}
        >
          <option value="proposal">Propose an alternative</option>
          <option value="constraint">Add a constraint</option>
          <option value="challenge">Challenge an assumption</option>
        </select>
        {c.elicitation && (
          <select
            aria-label="Discussion topic"
            value={early ? fieldId : focus}
            disabled={busy}
            onChange={(e) => update({ answer: { ...draft.answer, fieldId: e.target.value } })}
          >
            {early && <option value="">Whole decision</option>}
            {c.elicitation.fields.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        )}
      </div>
      <textarea
        aria-label="Contribution to deliberation"
        rows={2}
        maxLength={3980}
        value={draft.rationale}
        readOnly={!enabled}
        placeholder={prompts[kind]}
        onChange={(e) => update({ rationale: e.target.value })}
      />
      <div className="contribution-tools">
        <small>{contributionNote(c, limit, ready)}</small>
        <button className="btn small" disabled={!enabled || !draft.rationale.trim()}>
          {early ? "Share with team" : "Ask to reconsider"}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

function contributionNote(c: Consultation, limit: boolean, ready: boolean) {
  if (ready) return "The round closed. Send your draft as a follow-up instead.";
  if (limit) return "Contribution limit reached.";
  if (c.phase === "independent") return "For peer review, not a decision.";
  if (c.phase === "peer_review") return "Adds one shared review round, not a decision.";
  return "Round closed · draft not sent";
}

export function DecisionDiscussion({ consultation: c }: { consultation: Consultation }) {
  return (
    <>
      {!!c.contributions?.length && (
        <ol className="decision-contributions" aria-label="Human contributions">
          {c.contributions.map((entry) => (
            <Contribution key={entry.id} entry={entry} c={c} />
          ))}
        </ol>
      )}
      {forMe(c.targetPerson?.id) && <ContributionEditor c={c} />}
    </>
  );
}

// Discussion with the actual requester can prompt investigation outside the sealed, tool-free rounds.
export function AskRequester({ detail }: { detail: DecisionDetail }) {
  const { requester, requesterId, targetPerson, id } = detail.record;
  const open =
    detail.type === "elicitation" ? detail.record.status === "pending" : detail.record.phase === "awaiting_decision";
  if (!open || !requesterId || !requester || !forMe(targetPerson?.id)) return null;
  return <RequesterMessage name={requester} to={requesterId} decision={`${detail.type}:${id}`} />;
}
function RequesterMessage({ name, to, decision }: { name: string; to: string; decision: string }) {
  const live = useContext(Live);
  const workspace = useContext(Workspace);
  const { draft, update, clear } = useDecisionDraft(`investigate:${decision}`);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const text = draft.rationale.trim();
  async function ask() {
    if (!live || busy || !text) return;
    setBusy(true);
    try {
      const sent = await operation("send", {
        to: [to],
        wake: true,
        message: `Discussion of ${decision}, not a decision or authorization. Investigate and reply in this conversation before I decide:\n${text}`,
      });
      if (sent) clear();
      setStatus(sent ? sent.text : "Message not sent.");
    } catch (error) {
      setStatus(String(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="decision-requester">
      <summary>Ask {name} to investigate</summary>
      <div className="contribution-editor">
        <textarea
          rows={2}
          aria-label={`Question for ${name}`}
          placeholder="What evidence would help you decide?"
          value={draft.rationale}
          disabled={busy}
          onChange={(e) => update({ rationale: e.target.value })}
        />
        <div className="contribution-tools">
          <small>Wakes {name} for discussion. No answer or authorization is sent.</small>
          <button type="button" className="link" onClick={() => workspace.open(`agent:${to}`)}>
            Open {name}’s conversation
          </button>
          <button type="button" className="btn small" disabled={!live || busy || !text} onClick={() => void ask()}>
            Send question
          </button>
        </div>
        {status && <small role="status">{status}</small>}
      </div>
    </details>
  );
}

export function RequesterView({ record, state }: { record: Elicitation; state: HostState | undefined }) {
  const { spec, requester, requesterId } = record;
  const field = spec.fields.find((f) => f.recommended !== undefined);
  const show = record.status === "pending" && requester && requesterId && field && field.recommended !== undefined;
  return (
    <div className="decision-brief">
      {spec.fields.length > 1 && <small>{spec.fields.length} questions</small>}
      {show && (
        <div className="brief-topic">
          <Mark state={state} name={requester} id={requesterId} size="sm" />
          <span>
            {requester} suggests{spec.fields.length > 1 ? ` · ${field.label}` : ""}
          </span>
          <p>{formatFieldValue(field, field.recommended!)}</p>
        </div>
      )}
    </div>
  );
}
