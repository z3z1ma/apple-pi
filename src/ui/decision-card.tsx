// One durable decision, presented as a live conversation card, task card, history row, or focused workspace.
import { hasDecisionVoices } from "./decision-voices.tsx";
import { Copy } from "./controls.tsx";
import { shareOrigin, go, paths, workspaceHref } from "./route.ts";
import { forMe } from "./identity.ts";
import { Kbd, KEYS } from "./keys.tsx";
import { type ReactNode, useContext, useId, useLayoutEffect, useRef, useState } from "react";
import type { Elicitation } from "../core/elicitation.ts";
import type { Consultation } from "../core/consultation.ts";
import type { DecisionDetail, DecisionHistoryRow, DecisionType, HostState } from "./api.ts";
import { HumanMark, Mark } from "./marks.tsx";
import { fullTime, When } from "./time.tsx";
import { Workspace } from "./instruments.tsx";
import { DecisionContent, DecisionReceipt } from "./decision-content.tsx";
import { useDecisionRecord } from "./decision-record.ts";
import { AskRequester, RequesterView, DecisionBrief, DecisionDiscussion } from "./decision-brief.tsx";
import { DecisionOutline, focusQuestion } from "./decision-outline.tsx";
import "./decision-card.css";
import "./decision-page.css";

interface DecisionCardProps {
  type: DecisionType;
  id: number;
  state?: HostState | undefined;
  summary?: DecisionHistoryRow | undefined;
  compact?: boolean | undefined;
  surface?: "inline" | "history" | "task" | "sheet" | undefined;
  initiallyOpen?: boolean | undefined;
  previewAnswer?: boolean;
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

export function requiresDecision(row: DecisionHistoryRow) {
  if (!forMe(row.targetPerson?.id)) return false;
  return row.phase === "awaiting_decision" || (row.type === "elicitation" && row.status === "pending");
}

export function DecisionStatus({ row }: { row: DecisionHistoryRow }) {
  const phase = row.phase;
  // Bounded history and transcript rows carry only the wire status. A full
  // record disambiguates silent dismissal without prefetching every body.
  const label =
    row.status === "cancelled"
      ? !("dismissed" in row)
        ? "Closed unanswered"
        : row.dismissed
          ? "Dismissed"
          : "Cancelled"
      : phase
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
          {row.status === "cancelled" ? "Closed by" : "Recorded by"} {resolvedBy.name} (person:{resolvedBy.id})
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
    return (
      <p className="decision-cancel-note">
        {consultation.dismissed
          ? "Dismissed without answering or notifying the requester."
          : (consultation.cancellationReason ?? "Cancelled")}
      </p>
    );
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

export function CollapsedReceipt({ detail }: { detail: DecisionDetail }) {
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

function jumpToSection(button: HTMLElement, selector: string, index = 0) {
  const target = button
    .closest(".decision-workspace")
    ?.querySelector(".decision-workspace-content")
    ?.querySelectorAll<HTMLElement>(selector)[index];
  if (!target) return;
  button.closest<HTMLElement>("[popover]")?.hidePopover();
  const disclosure = target.closest("details");
  if (disclosure) disclosure.open = true;
  target.tabIndex = -1;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "start" });
}

function perspectiveLinks(record: Elicitation, page: boolean) {
  if (!hasDecisionVoices(record)) return [];
  const links: [string, string][] = [["Perspectives", ".decision-voices"]];
  if (page && record.room?.revisions.some((r) => r.revision < (record.revision ?? 1)))
    links.push(["Previous revisions", ".voice-history"]);
  return links;
}

function hasPresentation(record: Elicitation) {
  return (
    record.spec.presentations?.length ||
    record.room?.contributions.some((c) => c.visual && c.revision === (record.revision ?? 1))
  );
}

function sectionLinks(detail: DecisionDetail, page = false) {
  if (detail.type !== "elicitation") return [];
  const { record } = detail;
  const studio = hasPresentation(record) ? [["Explore", ".decision-studio"] as const] : [];
  const result = record.answer ? [["Recorded answer", ".decision-receipt"] as const] : [];
  const updates = detail.updates?.length ? [["After the decision", ".decision-updates"] as const] : [];
  const discussion = perspectiveLinks(record, page);
  if (page && record.status === "answered" && record.answer)
    return [...result, ...updates, ["Original request", ".decision-original"] as const, ...studio, ...discussion];
  return [...studio, ...result, ...discussion, ...updates];
}

function activeQuestions(detail: DecisionDetail) {
  const spec = detail.type === "consultation" ? detail.record.elicitation : detail.record.spec;
  const active =
    detail.type === "consultation" ? detail.record.phase === "awaiting_decision" : detail.record.status === "pending";
  return active ? (spec?.fields ?? []) : [];
}
function QuestionIndex({
  detail,
  page,
  state,
}: {
  detail: DecisionDetail;
  page?: boolean;
  state?: HostState | undefined;
}) {
  const indexId = useId();
  const sections = sectionLinks(detail, page);
  const fields = activeQuestions(detail);
  if (!sections.length && fields.length < 2) return null;
  const index = (
    <nav className="decision-index" aria-label="Jump to question">
      {page && (
        <button type="button" onClick={(e) => jumpToSection(e.currentTarget, ".decision-masthead")}>
          <span aria-hidden="true">↑</span>Back to top
        </button>
      )}
      {sections.map(([label, selector]) => (
        <button key={selector} type="button" onClick={(e) => jumpToSection(e.currentTarget, selector)}>
          <span aria-hidden="true">↓</span>
          {label}
        </button>
      ))}
      {fields.map((field, index) => (
        <button
          key={field.id}
          type="button"
          onClick={(e) =>
            jumpToSection(
              e.currentTarget,
              ":is(.elicit-fields, .decision-questions) > .decision-field, .elicit-reply",
              index,
            )
          }
        >
          <span>{String(index + 1).padStart(2, "0")}</span>
          {field.label}
        </button>
      ))}
    </nav>
  );
  if (!page) return index;
  return (
    <>
      <button type="button" popoverTarget={indexId}>
        Jump to
      </button>
      <div id={indexId} popover="auto" className="decision-jumps">
        {index}
        <Contributors detail={detail} state={state} />
      </div>
    </>
  );
}

function originRef(row: Pick<DecisionHistoryRow, "type" | "id">) {
  return `${row.type === "elicitation" ? "decision" : "consultation"}:${row.id}`;
}
function DecisionOrigin({
  detail,
  state,
  page = false,
}: {
  detail: DecisionDetail;
  state: HostState | undefined;
  page?: boolean;
}) {
  const { open } = useContext(Workspace);
  const { requester, requesterId, task } = detail.record;
  return (
    <div className="decision-origin">
      {requester && requesterId && (
        <button type="button" className="link" onClick={() => open(`agent:${requesterId}`)}>
          <Mark state={state} name={requester} id={requesterId} size="sm" />
          {page ? (
            <span>
              <bdi>{requester}</bdi> asked
            </span>
          ) : (
            `Requested by ${requester}`
          )}
        </button>
      )}
      {page && <When at={detail.record.createdAt} />}
      {task !== null && (
        <button type="button" className="link" onClick={() => open(`task:${task}`)}>
          Task {task} · {state?.tasks.find((t) => t.id === task)?.title ?? "Open task"}
        </button>
      )}
    </div>
  );
}

function Contributors({ detail, state }: { detail: DecisionDetail; state: HostState | undefined }) {
  if (detail.type !== "elicitation") return null;
  const { record } = detail;
  const items = record.room?.contributions.filter((c) => c.revision === (record.revision ?? 1)) ?? [];
  const authors = new Map(items.map(({ author }) => [`${author.kind}:${author.id}`, author]));
  if (!authors.size) return null;
  return (
    <div className="decision-roster">
      <span className="label">Contributors · {authors.size}</span>
      <div>
        {[...authors].slice(0, 8).map(([key, author]) => (
          <span key={key} title={key}>
            {author.kind === "person" ? (
              <HumanMark size="sm" />
            ) : (
              <Mark name={author.name} id={author.id} state={state} size="sm" />
            )}
            <bdi>{author.name}</bdi>
          </span>
        ))}
        {authors.size > 8 && <span>+{authors.size - 8} more</span>}
      </div>
    </div>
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
            <DecisionOrigin detail={detail} state={state} />
            <Contributors detail={detail} state={state} />
            <QuestionIndex detail={detail} />
            <DecisionOverview detail={detail} state={state} workspace />
            <AskRequester detail={detail} />
          </>
        )}
      </div>
    </aside>
  );
}

type DeskProps = { state: HostState | undefined; onDone: (receipt: string) => void } & ReturnType<
  typeof useDecisionRecord
>;
function DecisionDesk({ detail, row, state, onDone, error, retry }: DeskProps) {
  return (
    <div className="decision-desk">
      <WorkspaceContext detail={detail} row={row} state={state} />
      <div className="decision-workspace-content">
        <DecisionError error={error} retry={retry} />
        {detail && <DecisionContent detail={detail} state={state} compact={false} onDone={onDone} />}
        {!detail && !error && <p role="status">Loading decision…</p>}
      </div>
    </div>
  );
}

function RevisionNotice({ revision, detail }: { revision: number | undefined; detail: DecisionDetail | undefined }) {
  const notice = useRef<HTMLParagraphElement>(null);
  const current = detail?.type === "elicitation" ? (detail.record.revision ?? 1) : 1;
  const ready = detail?.type === "elicitation" && !!detail.record.room;
  useLayoutEffect(() => {
    if (!ready || !revision || revision >= current) return;
    const page = notice.current?.closest(".decision-page");
    const past = page?.querySelector<HTMLDetailsElement>(`details[data-decision-revision="${revision}"]`);
    const history = past?.closest<HTMLDetailsElement>("details.voice-history");
    if (!past || !history) return;
    history.open = true;
    past.open = true;
    past.querySelector("summary")?.focus({ preventScroll: true });
    past.scrollIntoView({ block: "start" });
  }, [revision, current, ready]);
  if (!revision || !detail || revision === current) return null;
  return (
    <p ref={notice} role="status" className="decision-revision-note">
      {revision > current ? `Revision ${revision} is unavailable.` : `You followed a link to revision ${revision}.`}{" "}
      This record is now at revision {current}.
    </p>
  );
}

function PageTools({
  detail,
  address,
  url,
  state,
}: {
  detail: DecisionDetail | undefined;
  address: string;
  url: string;
  state: HostState | undefined;
}) {
  const menu = useId();
  return (
    <div className="decision-title-meta" role="group" aria-label="Decision navigation">
      <button type="button" onClick={() => go(paths.decisions)}>
        ← Decisions
      </button>
      <span className="decision-id" title={address}>
        {address}
      </span>
      {detail && <QuestionIndex detail={detail} page state={state} />}
      <button type="button" popoverTarget={menu}>
        Copy
      </button>
      <div id={menu} popover="auto" className="decision-copy-menu">
        <span className="decision-address">
          Permalink <Copy value={url} label="Copy decision link" />
        </span>
        <span className="decision-address">
          {address} <Copy value={address} label="Copy decision reference" />
        </span>
      </div>
    </div>
  );
}

function Signature({ record }: { record: Elicitation }) {
  const { resolvedBy, resolvedAt } = record;
  if (!resolvedBy && !resolvedAt) return null;
  return (
    <div className="decision-signature">
      {resolvedBy && (
        <span title={`person:${resolvedBy.id}`}>
          <HumanMark size="sm" /> Recorded by <bdi>{resolvedBy.name}</bdi>
        </span>
      )}
      {resolvedAt && (
        <time dateTime={resolvedAt} title={fullTime(resolvedAt)}>
          {new Date(resolvedAt).toLocaleString([], {
            year: "numeric",
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })}
        </time>
      )}
    </div>
  );
}

function titleParts(text: string) {
  const prose = text.length > 90 || text.includes("\n");
  const question = prose && /^.{1,89}?[?？](?=\s)/u.exec(text)?.[0];
  return { prose, question };
}

function recordedDocument(detail: DecisionDetail | undefined, state: HostState | undefined) {
  if (detail?.type !== "elicitation" || detail.record.status !== "answered" || !detail.record.answer) return;
  const { record } = detail;
  const { title } = record.spec;
  const { prose, question } = titleParts(title);
  const headline = prose ? question || "" : title;
  return {
    headline: headline || `Decision #${record.id}`,
    signature: <Signature record={record} />,
    request: (
      <header className="decision-original">
        <h2>Original request</h2>
        <DecisionOrigin detail={detail} state={state} page />
        {record.targetPerson && (
          <p>
            For <bdi>{record.targetPerson.name}</bdi> (person:{record.targetPerson.id})
          </p>
        )}
        {headline !== title && <p className="elicit-description">{title.slice(headline.length)}</p>}
      </header>
    ),
  };
}

function PageMasthead({
  headline,
  row,
  detail,
  receipt,
  state,
  id,
}: {
  headline: string | undefined;
  row: DecisionHistoryRow | undefined;
  detail: DecisionDetail | undefined;
  receipt: string;
  state: HostState | undefined;
  id: number;
}) {
  return (
    <header className="decision-masthead">
      {row && (
        <div className="decision-dateline">
          <DecisionStatus row={row} />
          <DecisionCounts row={row} />
        </div>
      )}
      <DecisionTitle as="h1" text={headline ?? row?.title ?? `Decision #${id}`} />
      {!headline && detail && <DecisionOrigin detail={detail} state={state} page />}
      {!headline && row && <DecisionPeople row={row} />}
      {receipt && (
        <p className="decision-card-meta" role="status">
          {receipt}
        </p>
      )}
    </header>
  );
}

function PageContext({ detail, state }: { detail: DecisionDetail; state: HostState | undefined }) {
  return (
    <>
      {detail.type === "consultation" && !detail.record.progress && !detail.record.targetPerson ? (
        <details className="decision-deliberation" open>
          <summary>Agent perspectives</summary>
          <DecisionOverview detail={detail} state={state} />
        </details>
      ) : (
        <DecisionOverview detail={detail} state={state} />
      )}
      <AskRequester detail={detail} />
    </>
  );
}

export function DecisionPage({
  state,
  type,
  id,
  revision,
}: {
  state: HostState | undefined;
  type: DecisionType;
  id: number;
  revision?: number;
}) {
  const record = useDecisionRecord(type, id, state, undefined, true);
  const { row, detail } = record;
  const archive = recordedDocument(detail, state);
  const [receipt, setReceipt] = useState("");
  const page = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (document.activeElement === document.body)
      page.current?.querySelector<HTMLButtonElement>(".decision-title-meta button")?.focus({ preventScroll: true });
  }, [id, type]);
  useLayoutEffect(() => {
    if (!receipt || !row || row.status === "pending") return;
    const target =
      page.current?.querySelector<HTMLElement>(".decision-receipt") ??
      page.current?.querySelector<HTMLElement>(".decision-card-meta[role=status]");
    if (!target) return;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start" });
  }, [receipt, row?.status]);
  const url = new URL(workspaceHref(paths.decision(type, id, revision)), shareOrigin());
  const address = `${originRef({ type, id })}${revision ? `@${revision}` : ""}`;
  return (
    <section ref={page} className="decision-workspace decision-page">
      <PageTools detail={detail} address={address} url={url.href} state={state} />
      <RevisionNotice revision={revision} detail={detail} />
      <article className="decision-workspace-content">
        <PageMasthead headline={archive?.headline} row={row} detail={detail} receipt={receipt} state={state} id={id} />
        <DecisionError error={record.error} retry={record.retry} />
        {detail && (
          <DecisionContent
            detail={detail}
            state={state}
            compact={false}
            onDone={setReceipt}
            archive={archive}
            evidence={<PageContext detail={detail} state={state} />}
          />
        )}
        {!detail && !record.error && <p role="status">Loading decision…</p>}
      </article>
    </section>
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
                {row && (
                  <>
                    <DecisionCounts row={row} />
                    <DecisionStatus row={row} />
                  </>
                )}
              </div>
              <DecisionTitle as="h2" id={titleId} text={row?.title ?? "Decision"} />
            </div>
            {detail?.type === "consultation" && <Participants consultation={detail.record} state={state} />}
            <button className="btn" onClick={close}>
              Close{" "}
              <span aria-hidden="true">
                <Kbd of={KEYS.anywhere.close} />
              </span>
            </button>
          </header>
          <DecisionDesk detail={detail} row={row} state={state} onDone={onDone} error={error} retry={retry} />
        </Workspace.Provider>
      )}
    </dialog>
  );
}

function DecisionCounts({ row }: { row: DecisionHistoryRow }) {
  return (
    <>
      {row.type === "elicitation" && <span className="decision-revision">Revision {row.revision ?? 1}</span>}
      {!!row.contributionCount && (
        <span className="count">
          {row.contributionCount} {row.contributionCount === 1 ? "contribution" : "contributions"}
        </span>
      )}
      <UpdateCount row={row} />
    </>
  );
}

function DecisionPermalink({ row }: { row: DecisionHistoryRow }) {
  const { open } = useContext(Workspace);
  const ref = originRef(row);
  return (
    <button type="button" className="link decision-permalink" title={`Open ${ref}`} onClick={() => open(ref)}>
      {row.type === "consultation" ? "Deliberation" : "Decision"} № {row.id} <span aria-hidden="true">↗</span>
    </button>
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

// Older requests often put all the context in the title. Keep the exact text,
// but give only a short opening question headline weight, never the whole paragraph.
function DecisionTitle({ as: Heading, text, id }: { as: "h1" | "h2" | "h3"; text: string; id?: string }) {
  const { prose, question } = titleParts(text);
  return (
    <Heading id={id} data-prose={prose || undefined}>
      {question ? (
        <>
          <strong>{question}</strong>
          {text.slice(question.length)}
        </>
      ) : (
        text
      )}
    </Heading>
  );
}

function TaskDecisionHeading({ row, state }: { row: DecisionHistoryRow; state: HostState | undefined }) {
  const { open } = useContext(Workspace);
  const { requester, requesterId, resolvedBy, targetPerson } = row;
  const stamp = row.resolvedAt ?? row.createdAt;
  return (
    <>
      <div className="task-verdict">
        <DecisionStatus row={row} />
        <time dateTime={stamp}>
          {new Date(stamp).toLocaleString([], {
            month: "short",
            day: "numeric",
            year: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })}
        </time>
        <DecisionPermalink row={row} />
        <div className="task-record-counts">
          <DecisionCounts row={row} />
        </div>
      </div>
      <header className="decision-card-heading">
        <DecisionTitle as="h3" text={row.title} />
        <div className="task-deciders">
          {requester && requesterId && (
            <button type="button" className="link" onClick={() => open(`agent:${requesterId}`)}>
              <Mark state={state} id={requesterId} name={requester} size="sm" /> <bdi>{requester}</bdi> asked
            </button>
          )}
          {targetPerson && <span title={`person:${targetPerson.id}`}>For {targetPerson.name}</span>}
          {resolvedBy && (
            <span title={`person:${resolvedBy.id}`}>
              <HumanMark size="sm" /> <bdi>{resolvedBy.name}</bdi> {row.status === "cancelled" ? "closed" : "answered"}
            </span>
          )}
        </div>
      </header>
    </>
  );
}

function DecisionCardHeader({
  id,
  error,
  folded,
  row,
  state,
  surface,
}: {
  id: number;
  error: string;
  folded: boolean;
  row: DecisionHistoryRow | undefined;
  state: HostState | undefined;
  surface: DecisionCardProps["surface"];
}) {
  if (!row)
    return (
      <p role="status">
        Decision #{id}
        {!error && " · Loading…"}
      </p>
    );
  if (surface === "task") return <TaskDecisionHeading row={row} state={state} />;
  if (surface === "sheet")
    return (
      <header className="decision-card-heading">
        <div className="decision-card-kicker">
          <DecisionPermalink row={row} />
          <DecisionCounts row={row} />
        </div>
        <DecisionTitle as="h2" text={row.title} />
        <DecisionPeople row={row} />
      </header>
    );

  return (
    <header className="decision-card-heading">
      <div className="decision-card-kicker">
        <DecisionPermalink row={row} />
        <DecisionCounts row={row} />
        <DecisionStatus row={row} />
        {folded && row.resolvedBy && <span className="decision-author">by {row.resolvedBy.name}</span>}
      </div>
      <DecisionTitle as="h3" text={row.title} />
      {!folded && <CardMetadata row={row} state={state} surface={surface} />}
    </header>
  );
}
function CardMetadata({
  row,
  state,
  surface,
}: {
  row: DecisionHistoryRow;
  state: HostState | undefined;
  surface: DecisionCardProps["surface"];
}) {
  const task = state?.tasks.find((t) => t.id === row.task);
  return (
    <>
      <DecisionPeople row={row} />
      {(surface !== "inline" || row.task !== null) && (
        <p className="decision-card-meta">
          {surface !== "task" && row.task !== null && <span>{task?.title ?? `Task ${row.task}`} ·</span>}
          <When at={row.createdAt} />
        </p>
      )}
    </>
  );
}
function decisionAction(row: DecisionHistoryRow, open: boolean) {
  if (open) return "Hide details";
  if (row.status === "answered") return "Show answer";
  if (row.status === "cancelled") return "Show record";
  if (row.phase === "independent" || row.phase === "peer_review") return "Explore together";
  if (requiresDecision(row)) return "Review & decide";
  if (row.type === "elicitation" && row.status === "pending") return "Show details · Weigh in";
  return row.type === "consultation" ? "View deliberation" : "Show details";
}
function CardActions({
  row,
  open,
  toggle,
  enlarge,
  preview,
  bodyId,
}: {
  row: DecisionHistoryRow;
  open: boolean;
  toggle?: () => void;
  enlarge?: () => void;
  preview: boolean;
  bodyId: string;
}) {
  if (!toggle && !enlarge) return null;
  const needs = requiresDecision(row);
  const action = preview && !open ? "Full record" : decisionAction(row, open);
  return (
    <div className="decision-card-actions">
      {toggle && (
        <button
          className={`btn ${!open && needs ? "primary" : ""}`}
          aria-expanded={open}
          aria-controls={open ? bodyId : undefined}
          onClick={toggle}
        >
          <span className="decision-fold" aria-hidden="true" />
          {action}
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
function inlineQuestion(surface: DecisionCardProps["surface"], detail: DecisionDetail | undefined) {
  if (surface === "inline" && detail?.type === "elicitation" && detail.record.status === "pending")
    return detail.record;
  return undefined;
}

// A receipt is the human answer. Follow-up notes are agent reports, never part of it.
function answeredTask(surface: DecisionCardProps["surface"], detail?: DecisionDetail) {
  return surface === "task" && detail?.type === "elicitation" && detail.record.status === "answered"
    ? detail
    : undefined;
}
function TaskReceipt({ detail, open }: { detail: DecisionDetail; open: boolean }) {
  if (open) return null;
  const note = detail.updates?.at(-1);
  return (
    <>
      <CollapsedReceipt detail={detail} />
      {note && (
        <div className="task-after">
          <span>
            <strong>{note.kind}</strong> · {note.author} · <When at={note.createdAt} />
          </span>
          <p>{note.body.length > 260 ? `${note.body.slice(0, 260)}…` : note.body}</p>
        </div>
      )}
    </>
  );
}

function CardPreview({
  detail,
  open,
  surface,
  state,
  controls,
  edit,
}: {
  detail: DecisionDetail | undefined;
  open: boolean;
  surface: DecisionCardProps["surface"];
  state: HostState | undefined;
  controls: ReactNode;
  edit: (index: number) => void;
}) {
  const ask = detail && open && <AskRequester detail={detail} />;
  const receipt = answeredTask(surface, detail);
  if (receipt) {
    return (
      <>
        <TaskReceipt detail={receipt} open={open} />
        {controls}
      </>
    );
  }
  const question = inlineQuestion(surface, detail);
  if (question) {
    return (
      <>
        {!open && <DecisionOutline record={question} edit={edit} />}
        <div className="inline-decision-tools">
          {ask}
          {controls}
        </div>
      </>
    );
  }
  return <GeneralPreview detail={detail} state={state} open={open} surface={surface} ask={ask} controls={controls} />;
}
function GeneralPreview({
  detail,
  state,
  open,
  surface,
  ask,
  controls,
}: {
  detail: DecisionDetail | undefined;
  state: HostState | undefined;
  open: boolean;
  surface: DecisionCardProps["surface"];
  ask: ReactNode;
  controls: ReactNode;
}) {
  return (
    <>
      {detail && <DecisionOverview detail={detail} state={state} workspace={surface === "sheet"} />}
      {detail && !open && surface !== "history" && <CollapsedReceipt detail={detail} />}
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
function placePreview(
  surface: DecisionCardProps["surface"],
  preview: ReactNode,
  controls: ReactNode,
  open: boolean,
  row?: DecisionHistoryRow,
) {
  if (isRecordPreview(surface, open, row)) return { folded: true, before: controls };
  const inlineForm = surface === "inline" && open && row?.type === "elicitation" && row.status === "pending";
  return surface === "sheet" || inlineForm ? { evidence: preview } : { before: preview };
}
function useCardDisclosure(props: DecisionCardProps) {
  const [open, setOpen] = useState(() => initiallyExpanded(props));
  const card = useRef<HTMLElement>(null);
  const target = useRef<number | "toggle" | null>(null);
  function edit(index: number) {
    target.current = index;
    setOpen(true);
  }
  function toggle() {
    target.current = "toggle";
    setOpen(!open);
  }
  useLayoutEffect(() => {
    const root = card.current;
    const focus = target.current;
    target.current = null;
    if (!root || focus === null) return;
    if (focus === "toggle") {
      // The toolbar moves below the full description on expansion. Restore
      // keyboard focus without pulling the reader past that description.
      root.querySelector<HTMLElement>(".decision-card-actions [aria-expanded]")?.focus({ preventScroll: true });
      if (root.dataset.surface === "inline") root.scrollIntoView({ block: "start" });
    } else focusQuestion(root, focus);
  }, [open]);
  return { card, open, edit, toggle };
}
function isRecordPreview(surface: DecisionCardProps["surface"], open: boolean, row?: DecisionHistoryRow) {
  return surface === "inline" && !open && row?.type === "elicitation" && row.status !== "pending";
}
function DecisionCardInstance(props: DecisionCardProps) {
  const { type, id, state, summary, compact = false, surface = "inline", onDone } = props;
  const { card, open, edit, toggle } = useCardDisclosure(props);
  const [workspace, setWorkspace] = useState(false);
  const bodyId = useId();
  const { detail, row, error, retry } = useDecisionRecord(
    type,
    id,
    state,
    summary,
    open || workspace || !!props.previewAnswer,
  );
  const finished = (receipt: string) => {
    setWorkspace(false);
    onDone?.(receipt);
  };
  const actions = cardActions(surface, toggle, () => setWorkspace(true));

  const controls = row && (
    <CardActions row={row} open={open} bodyId={bodyId} {...actions} preview={!!answeredTask(surface, detail)} />
  );
  const { before, evidence, folded } = placePreview(
    surface,
    <CardPreview detail={detail} open={open} surface={surface} state={state} controls={controls} edit={edit} />,
    controls,
    open,
    row,
  );
  return (
    <article
      ref={card}
      className="collaborative-decision"
      data-decision-type={type}
      data-decision-id={id}
      data-status={row?.status}
      data-surface={surface}
      data-compact={compact || undefined}
      data-record-preview={folded}
    >
      <DecisionCardHeader id={id} error={error} folded={!!folded} row={row} state={state} surface={surface} />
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
