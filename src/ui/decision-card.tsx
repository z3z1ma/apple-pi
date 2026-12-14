// One durable decision, presented as a live conversation card, task card, history row, or focused workspace.
import { forMe } from "./identity.ts";
import { Kbd, KEYS } from "./keys.tsx";
import { type ReactNode, useContext, useId, useLayoutEffect, useRef, useState } from "react";
import type { Consultation } from "../core/consultation.ts";
import type { DecisionDetail, DecisionHistoryRow, DecisionType, HostState } from "./api.ts";
import { Mark } from "./marks.tsx";
import { When } from "./time.tsx";
import { Workspace } from "./instruments.tsx";
import { DecisionContent, DecisionReceipt } from "./decision-content.tsx";
import { useDecisionRecord } from "./decision-record.ts";
import { AskRequester, RequesterView, DecisionBrief, DecisionDiscussion } from "./decision-brief.tsx";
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
  contribution_review: "Reviewing your input",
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
    <span
      className="decision-participants"
      aria-label="Contributing agents"
      title={consultation.participants.map((p) => p.name).join(", ")}
    >
      <span className="decision-participant-marks">
        {consultation.participants.map((participant) => (
          <span title={participant.name} key={participant.id}>
            <Mark state={state} id={participant.id} name={participant.name} size="sm" />
          </span>
        ))}
      </span>
      <span>
        {consultation.participants.length} {consultation.participants.length === 1 ? "agent" : "agents"}
      </span>
      <span className="decision-sr-only">{consultation.participants.map((p) => p.name).join(", ")}</span>
    </span>
  );
}

function ConsultationProgress({ consultation }: { consultation: Consultation }) {
  const { progress } = consultation;
  if (consultation.phase === "cancelled")
    return <p className="decision-cancel-note">{consultation.cancellationReason ?? "Cancelled"}</p>;
  if (!progress) return null;
  return (
    <div className="decision-progress" role="status">
      <progress aria-label="Deliberation progress" value={progress.completed} max={progress.total} />
      <span>
        {progress.completed} of {progress.total} responses{progress.restarted ? " · restarted" : ""}
      </span>
    </div>
  );
}

function DecisionOverview({
  detail,
  state,
  workspace,
}: {
  detail: DecisionDetail;
  state: HostState | undefined;
  workspace?: boolean;
}) {
  if (detail.type === "elicitation") return <RequesterView record={detail.record} state={state} />;
  return (
    <div className="decision-overview">
      {!workspace && <Participants consultation={detail.record} state={state} />}
      <ConsultationProgress consultation={detail.record} />
      <DecisionBrief consultation={detail.record} state={state} />
      <DecisionDiscussion consultation={detail.record} />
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

function QuestionIndex({ detail }: { detail: DecisionDetail }) {
  const spec = detail.type === "consultation" ? detail.record.elicitation : detail.record.spec;
  if (!spec || spec.fields.length < 2 || (detail.type === "elicitation" && detail.record.status !== "pending"))
    return null;
  return (
    <nav className="decision-index" aria-label="Jump to question">
      {spec.fields.map((field, index) => (
        <button
          key={field.id}
          type="button"
          onClick={(event) => {
            const question = event.currentTarget.closest("dialog")?.querySelectorAll<HTMLElement>(".decision-field")[
              index
            ];
            if (!question) return;
            question.tabIndex = -1;
            question.focus({ preventScroll: true });
            question.scrollIntoView({ block: "start" });
          }}
        >
          <span>{String(index + 1).padStart(2, "0")}</span>
          {field.label}
        </button>
      ))}
    </nav>
  );
}

function WorkspaceContext({
  detail,
  row,
  state,
}: {
  detail: DecisionDetail | undefined;
  row: DecisionHistoryRow | undefined;
  state: HostState | undefined;
}) {
  const panel = useId();
  const consultation = detail?.type === "consultation" ? detail.record : undefined;
  // A review sealing must not fold away an editor while the person is typing.
  const [expanded, setExpanded] = useState(() => !!consultation?.progress);
  const foldable = consultation && !consultation.progress && !row?.targetPerson;
  return (
    <aside className="decision-context">
      {foldable && (
        <button
          type="button"
          className="decision-context-toggle"
          aria-expanded={expanded}
          aria-controls={panel}
          onClick={() => setExpanded(!expanded)}
        >
          <Participants consultation={consultation} state={state} />
          <span>{expanded ? "Hide perspectives" : "Agent perspectives"}</span>
        </button>
      )}
      <div className="decision-context-body" id={panel}>
        {row && <DecisionPeople row={row} />}
        {detail && (
          <>
            <QuestionIndex detail={detail} />
            <DecisionOverview detail={detail} state={state} workspace />
            <AskRequester detail={detail} />
          </>
        )}
      </div>
    </aside>
  );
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
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      className="decision-workspace"
      onKeyDown={(event) => event.stopPropagation()}
      onClose={(event) => {
        // React propagates nested dialog events to the surrounding Needs you sheet.
        event.stopPropagation();
        close();
      }}
    >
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
              <div className="decision-title-meta">
                <span className="label">Decision workspace</span>
                {row && <DecisionStatus row={row} />}
              </div>
              <h2 id={titleId}>{row?.title ?? "Decision"}</h2>
            </div>
            {detail?.type === "consultation" && <Participants consultation={detail.record} state={state} />}
            <button className="btn" onClick={close}>
              Close{" "}
              <span aria-hidden="true">
                <Kbd of={KEYS.anywhere.close} />
              </span>
            </button>
          </header>
          <div className="decision-desk">
            <WorkspaceContext detail={detail} row={row} state={state} />
            <div className="decision-workspace-content">
              {detail ? (
                <DecisionContent detail={detail} state={state} compact={false} onDone={onDone} />
              ) : error ? (
                <DecisionError error={error} retry={retry} />
              ) : (
                <p role="status">Loading decision…</p>
              )}
            </div>
          </div>
        </Workspace.Provider>
      )}
    </dialog>
  );
}

function UpdateCount({ row }: { row: DecisionHistoryRow }) {
  if (!row.updateCount) return null;
  return (
    <span className="count">
      {row.updateCount} {row.updateCount === 1 ? "update" : "updates"}
    </span>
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
  if (surface === "sheet")
    return (
      <header className="decision-card-heading">
        <h2>{row.title}</h2>
        <DecisionPeople row={row} />
      </header>
    );
  const elsewhere = surface !== "task";
  const task = state?.tasks.find((t) => t.id === row.task);
  return (
    <header className="decision-card-heading">
      <div className="decision-card-kicker">
        <span className="label">
          {row.type === "consultation" ? "Deliberation" : "Decision"} № {row.id}
        </span>
        <UpdateCount row={row} />
        <DecisionStatus row={row} />
      </div>
      <h3>{row.title}</h3>
      <DecisionPeople row={row} />
      <p className="decision-card-meta">
        {elsewhere && row.task !== null && <span>{task?.title ?? `Task ${row.task}`} ·</span>}
        <When at={row.createdAt} />
      </p>
    </header>
  );
}
function decisionAction(row: DecisionHistoryRow, open: boolean) {
  if (open) return "Hide details";
  if (row.phase === "independent" || row.phase === "peer_review") return "Explore together";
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
  evidence,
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
  evidence?: ReactNode;
}) {
  return (
    <div className="decision-card-body" id={bodyId}>
      {detail ? (
        <DecisionContent evidence={evidence} detail={detail} state={state} compact={compact} onDone={onDone} />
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
  controls,
}: {
  detail: DecisionDetail | undefined;
  open: boolean;
  surface: DecisionCardProps["surface"];
  state: HostState | undefined;
  controls: ReactNode;
}) {
  if (!detail) return controls;
  const ask = open && <AskRequester detail={detail} />;
  return (
    <>
      <DecisionOverview detail={detail} state={state} workspace={surface === "sheet"} />
      {!open && surface !== "history" && <CollapsedReceipt detail={detail} />}
      {surface === "sheet" ? (
        <div className="sheet-decision-tools">
          {ask}
          {controls}
        </div>
      ) : (
        <>
          {ask}
          {controls}
        </>
      )}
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
  return { ...(surface !== "sheet" && { toggle }), ...(surface !== "history" && { enlarge }) };
}
// In Needs you the form is already open. Lead with its description before presenting advice.
function placePreview(surface: DecisionCardProps["surface"], preview: ReactNode) {
  return surface === "sheet" ? { evidence: preview } : { before: preview };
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

  const controls = row && <CardActions row={row} open={open} bodyId={bodyId} {...actions} />;
  const { before, evidence } = placePreview(
    surface,
    <CardPreview detail={detail} open={open} surface={surface} state={state} controls={controls} />,
  );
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
      {before}
      <DecisionError error={error} retry={retry} />
      {open && (
        <CardBody
          evidence={evidence}
          detail={detail}
          state={state}
          compact={compact}
          onDone={finished}
          bodyId={bodyId}
          error={error}
        />
      )}
      {actions.enlarge && (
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
