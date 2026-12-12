// One durable decision, presented as a live conversation card, task card, history row, or focused workspace.
import { forMe } from "./identity.ts";
import { Kbd, KEYS } from "./keys.tsx";
import { useContext, useId, useLayoutEffect, useRef, useState } from "react";
import type { Consultation } from "../core/consultation.ts";
import type { DecisionDetail, DecisionHistoryRow, DecisionType, HostState } from "./api.ts";
import { Mark } from "./marks.tsx";
import { When } from "./time.tsx";
import { Workspace } from "./instruments.tsx";
import { DecisionContent, DecisionReceipt } from "./decision-content.tsx";
import { useDecisionRecord } from "./decision-record.ts";
import { fieldParticipants, sameStance } from "./decision-field-model.ts";
import "./decision-card.css";

interface DecisionCardProps {
  type: DecisionType;
  id: number;
  state?: HostState | undefined;
  summary?: DecisionHistoryRow | undefined;
  compact?: boolean | undefined;
  surface?: "inline" | "history" | "task" | "sheet" | undefined;
  initiallyOpen?: boolean | undefined;
  onDone?: ((receipt: string) => void) | undefined;
}

const phaseLabels = {
  independent: "Independent judgments",
  peer_review: "Peer deliberation",
  awaiting_decision: "Awaiting decision",
  followup: "Focused follow-up",
  decision_review: "Reviewing decision",
  complete: "Complete",
  cancelled: "Cancelled",
} as const;

function requiresDecision(row: DecisionHistoryRow) {
  if (!forMe(row.targetPerson?.id)) return false;
  return row.phase === "awaiting_decision" || (row.type === "elicitation" && row.status === "pending");
}

function DecisionStatus({ row }: { row: DecisionHistoryRow }) {
  const phase = row.phase;
  const label = phase
    ? phaseLabels[phase]
    : row.status === "pending"
      ? "Awaiting decision"
      : row.status === "answered"
        ? "Recorded"
        : "Cancelled";
  const needs = requiresDecision(row);
  return (
    <span className="decision-status" data-needs={needs || undefined} data-status={row.status}>
      <i aria-hidden="true" />
      {label}
    </span>
  );
}

function DecisionPeople({ row }: { row: DecisionHistoryRow }) {
  const { targetPerson, resolvedBy } = row;
  if (!targetPerson && !resolvedBy) return null;
  return (
    <p className="decision-card-meta">
      {targetPerson && (
        <span>
          For {targetPerson.name} (person:{targetPerson.id})
        </span>
      )}
      {resolvedBy && (
        <span>
          Recorded by {resolvedBy.name} (person:{resolvedBy.id})
        </span>
      )}
    </p>
  );
}

function Participants({ consultation, state }: { consultation: Consultation; state: HostState | undefined }) {
  return (
    <div className="decision-participants" aria-label="Contributing agents">
      <div className="decision-participant-marks">
        {consultation.participants.map((participant) => (
          <span title={participant.name} key={participant.id}>
            <Mark state={state} id={participant.id} name={participant.name} size="sm" />
          </span>
        ))}
      </div>
      <span>
        {consultation.participants.length} {consultation.participants.length === 1 ? "agent" : "agents"}
      </span>
      <span className="decision-participant-names">{consultation.participants.map((p) => p.name).join(", ")}</span>
    </div>
  );
}

function RoundStep({
  label,
  state,
  note,
}: {
  label: string;
  state: "done" | "current" | "later";
  note?: string | undefined;
}) {
  return (
    <li data-step={state} aria-current={state === "current" ? "step" : undefined}>
      <span className="decision-step-mark" aria-hidden="true">
        {state === "done" ? "✓" : state === "current" ? "•" : ""}
      </span>
      <span>{label}</span>
      {note && <small>{note}</small>}
    </li>
  );
}

function roundState(done: unknown, current: boolean): "done" | "current" | "later" {
  return current ? "current" : done ? "done" : "later";
}
function progressNote(progress: Consultation["progress"]) {
  return progress
    ? `${progress.completed}/${progress.total}${progress.restarted ? " · restarted" : ""}`
    : "In progress";
}
function HumanStep({ consultation, note }: { consultation: Consultation; note: string }) {
  if (!consultation.askHuman && !consultation.reviewDecision) return null;
  const awaiting = consultation.phase === "awaiting_decision" || consultation.phase === "followup";
  return (
    <RoundStep
      label="Decision"
      state={roundState(consultation.decision !== null, awaiting)}
      note={consultation.phase === "followup" ? `Follow-up · ${note}` : undefined}
    />
  );
}
function ConsultationProgress({ consultation }: { consultation: Consultation }) {
  const { phase, progress } = consultation;
  const note = progressNote(progress);
  if (phase === "cancelled")
    return <p className="decision-cancel-note">{consultation.cancellationReason ?? "Cancelled"}</p>;
  return (
    <ol className="decision-steps" aria-label="Deliberation progress">
      <RoundStep
        label="Independent"
        state={roundState(consultation.judgments.length, phase === "independent")}
        note={phase === "independent" ? note : `${consultation.judgments.length}/${consultation.participants.length}`}
      />
      <RoundStep
        label="Peer review"
        state={roundState(consultation.reviews.length, phase === "peer_review")}
        note={phase === "peer_review" ? note : undefined}
      />
      <HumanStep consultation={consultation} note={note} />
      {consultation.reviewDecision && (
        <RoundStep
          label="Decision review"
          state={roundState(consultation.decisionReviews.length, phase === "decision_review")}
          note={phase === "decision_review" ? note : undefined}
        />
      )}
    </ol>
  );
}

function recommendationAlignment(consultation: Consultation) {
  let divergent = 0;
  let aligned = 0;
  for (const field of consultation.elicitation?.fields ?? []) {
    if (field.kind === "text" || field.kind === "number") continue;
    const positions = fieldParticipants(consultation, field).flatMap((p) =>
      p.current?.status === "recommended" ? [p.current] : [],
    );
    if (positions.length < 2) continue;
    if (positions.every((position) => sameStance(field, position, positions[0]!))) aligned++;
    else divergent++;
  }
  return { divergent, aligned };
}
function DeliberationSummary({ consultation }: { consultation: Consultation }) {
  const { divergent, aligned } = recommendationAlignment(consultation);
  if (!divergent && !aligned) return null;
  return (
    <div className="decision-agreement" aria-label="Recorded positions, not a vote on the decision">
      {aligned > 0 && (
        <span>
          ✓ {aligned} {aligned === 1 ? "question" : "questions"} with aligned recommendations
        </span>
      )}
      {divergent > 0 && (
        <span>
          ◇ {divergent} {divergent === 1 ? "question" : "questions"} with different recommendations
        </span>
      )}
    </div>
  );
}

function DecisionOverview({ detail, state }: { detail: DecisionDetail; state: HostState | undefined }) {
  if (detail.type === "elicitation")
    return detail.record.spec.fields.length > 1 ? (
      <p className="decision-question-count">{detail.record.spec.fields.length} questions</p>
    ) : null;
  return (
    <div className="decision-overview">
      <Participants consultation={detail.record} state={state} />
      {detail.record.elicitation && (
        <p className="decision-question-count">
          {detail.record.elicitation.fields.length}{" "}
          {detail.record.elicitation.fields.length === 1 ? "question" : "questions"}
        </p>
      )}
      <ConsultationProgress consultation={detail.record} />
      <DeliberationSummary consultation={detail.record} />
    </div>
  );
}

function CollapsedReceipt({ detail }: { detail: DecisionDetail }) {
  if (detail.type === "elicitation" && detail.record.answer)
    return (
      <DecisionReceipt
        spec={detail.record.spec}
        answer={detail.record.answer}
        feedback={detail.record.feedback}
        compact
      />
    );
  if (
    detail.type === "consultation" &&
    detail.record.elicitation &&
    detail.record.decision &&
    typeof detail.record.decision === "object"
  ) {
    return (
      <DecisionReceipt
        spec={detail.record.elicitation}
        answer={detail.record.decision as import("../core/elicitation.ts").ElicitationAnswer}
        feedback={detail.record.feedback}
        compact
      />
    );
  }
  if (detail.type === "consultation" && typeof detail.record.decision === "string")
    return (
      <div className="decision-receipt">
        <span className="label">Recorded decision</span>
        <p>
          {detail.record.decision.length > 240 ? `${detail.record.decision.slice(0, 240)}…` : detail.record.decision}
        </p>
      </div>
    );
  return null;
}

function DecisionWorkspace({
  open,
  close,
  detail,
  row,
  state,
  onDone,
  error,
  retry,
}: {
  open: boolean;
  close: () => void;
  detail: DecisionDetail | undefined;
  row: DecisionHistoryRow | undefined;
  state: HostState | undefined;
  onDone: (receipt: string) => void;
  error: string;
  retry: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const workspace = useContext(Workspace);
  const titleId = useId();
  useLayoutEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    else if (!open && dialog.current?.open) dialog.current.close();
  }, [open]);
  return (
    <dialog ref={dialog} aria-labelledby={titleId} className="decision-workspace" onClose={close}>
      {open && (
        <Workspace.Provider
          value={{
            ...workspace,
            open: (ref, from) => {
              close();
              workspace.open(ref, from);
            },
          }}
        >
          <header className="decision-workspace-header">
            <div>
              <span className="label">Decision workspace</span>
              <h2 id={titleId}>{row?.title ?? "Decision"}</h2>
            </div>
            <button className="btn" onClick={close}>
              Close{" "}
              <span aria-hidden="true">
                <Kbd of={KEYS.anywhere.close} />
              </span>
            </button>
          </header>
          <div className="decision-workspace-content">
            {row && <DecisionStatus row={row} />}
            {row && <DecisionPeople row={row} />}
            {detail ? (
              <>
                <DecisionOverview detail={detail} state={state} />
                <DecisionContent detail={detail} state={state} compact={false} onDone={onDone} />
              </>
            ) : error ? (
              <DecisionError error={error} retry={retry} />
            ) : (
              <p role="status">Loading decision…</p>
            )}
          </div>
        </Workspace.Provider>
      )}
    </dialog>
  );
}

function DecisionCardHeader({
  row,
  state,
  surface,
}: {
  row: DecisionHistoryRow;
  state: HostState | undefined;
  surface: DecisionCardProps["surface"];
}) {
  const Title = surface === "sheet" ? "h2" : "h3";
  const elsewhere = surface !== "sheet" && surface !== "task";
  const task = state?.tasks.find((t) => t.id === row.task);
  return (
    <header className="decision-card-heading">
      <div className="decision-card-kicker">
        <span className="label">
          {row.type === "consultation" ? "Consultation" : "Elicitation"} #{row.id}
        </span>
        <DecisionStatus row={row} />
      </div>
      <Title>{row.title}</Title>
      <DecisionPeople row={row} />
      {surface !== "sheet" && (
        <p className="decision-card-meta">
          {elsewhere && row.task !== null && <span>{task?.title ?? `Task ${row.task}`} ·</span>}
          <When at={row.createdAt} />
        </p>
      )}
    </header>
  );
}
function decisionAction(row: DecisionHistoryRow, open: boolean) {
  if (open) return "Hide details";
  if (requiresDecision(row)) return "Review & decide";
  return row.type === "consultation" ? "View deliberation" : "Show details";
}
function CardActions({
  row,
  open,
  toggle,
  enlarge,
  bodyId,
}: {
  row: DecisionHistoryRow;
  open: boolean;
  toggle?: () => void;
  enlarge?: () => void;
  bodyId: string;
}) {
  if (!toggle && !enlarge) return null;
  const needs = requiresDecision(row);
  const action = decisionAction(row, open);
  return (
    <div className="decision-card-actions">
      {toggle && (
        <button
          className={`btn ${!open && needs ? "primary" : ""}`}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={toggle}
        >
          {action}
          {!open && <span aria-hidden="true">→</span>}
        </button>
      )}
      {enlarge && (
        <button className="btn" title="Open a larger decision workspace" onClick={enlarge}>
          Open workspace <span aria-hidden="true">↗</span>
        </button>
      )}
    </div>
  );
}
function initiallyExpanded({ type, id, state, initiallyOpen, surface }: DecisionCardProps) {
  if (initiallyOpen !== undefined) return initiallyOpen;
  if (surface === "sheet") return true;
  return Boolean(
    type === "elicitation" &&
    surface !== "history" &&
    state?.elicitations?.some((e) => e.id === id && e.spec.fields.length === 1),
  );
}
function CardBody({
  detail,
  state,
  compact,
  onDone,
  bodyId,
  error,
}: {
  detail: DecisionDetail | undefined;
  state: HostState | undefined;
  compact: boolean;
  onDone: (receipt: string) => void;
  bodyId: string;
  error: string;
}) {
  return (
    <div className="decision-card-body" id={bodyId}>
      {detail ? (
        <DecisionContent detail={detail} state={state} compact={compact} onDone={onDone} />
      ) : (
        !error && <p role="status">Loading decision…</p>
      )}
    </div>
  );
}
function CardPreview({
  detail,
  open,
  surface,
  state,
}: {
  detail: DecisionDetail | undefined;
  open: boolean;
  surface: DecisionCardProps["surface"];
  state: HostState | undefined;
}) {
  if (!detail) return null;
  return (
    <>
      <DecisionOverview detail={detail} state={state} />
      {!open && surface !== "history" && <CollapsedReceipt detail={detail} />}
    </>
  );
}
function DecisionError({ error, retry }: { error: string; retry: () => void }) {
  return error ? (
    <p role="alert" className="refused">
      {error}{" "}
      <button className="btn small" onClick={retry}>
        Retry
      </button>
    </p>
  ) : null;
}
function cardActions(surface: DecisionCardProps["surface"], toggle: () => void, enlarge: () => void) {
  return { ...(surface !== "sheet" && { toggle }), ...((surface === "inline" || surface === "task") && { enlarge }) };
}
function DecisionCardInstance(props: DecisionCardProps) {
  const { type, id, state, summary, compact = false, surface = "inline", onDone } = props;
  const [open, setOpen] = useState(() => initiallyExpanded(props));
  const [workspace, setWorkspace] = useState(false);
  const bodyId = useId();
  const { detail, row, error, retry } = useDecisionRecord(type, id, state, summary, open || workspace);
  const finished = (receipt: string) => {
    setWorkspace(false);
    onDone?.(receipt);
  };
  const actions = cardActions(
    surface,
    () => setOpen((v) => !v),
    () => setWorkspace(true),
  );
  const allowWorkspace = Boolean(actions.enlarge);
  return (
    <article
      className="collaborative-decision"
      data-decision-type={type}
      data-decision-id={id}
      data-status={row?.status}
      data-surface={surface}
      data-compact={compact || undefined}
    >
      {row ? (
        <DecisionCardHeader row={row} state={state} surface={surface} />
      ) : (
        <p role="status">Decision #{id} · Loading…</p>
      )}
      <CardPreview detail={detail} open={open} surface={surface} state={state} />
      {row && <CardActions row={row} open={open} bodyId={bodyId} {...actions} />}
      <DecisionError error={error} retry={retry} />
      {open && (
        <CardBody detail={detail} state={state} compact={compact} onDone={finished} bodyId={bodyId} error={error} />
      )}
      {allowWorkspace && (
        <DecisionWorkspace
          open={workspace}
          close={() => setWorkspace(false)}
          detail={detail}
          row={row}
          state={state}
          onDone={finished}
          error={error}
          retry={retry}
        />
      )}
    </article>
  );
}

export function DecisionCard(props: DecisionCardProps) {
  return <DecisionCardInstance key={`${props.type}:${props.id}`} {...props} />;
}
