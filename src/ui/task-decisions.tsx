// Task pages retain the live cards, but read settled decisions in bounded pages from the durable record.
import { useEffect, useState } from "react";
import { decisionHistory, type DecisionHistoryPage, type DecisionHistoryRow, type HostState } from "./api.ts";
import "./task-decisions.css";
import { DecisionCard } from "./decision-card.tsx";

const LIMIT = 20;
type DecisionType = "elicitation" | "consultation";
type PageResult = { offset: number; revision: number | undefined } & (
  | { page: DecisionHistoryPage }
  | { error: string }
);

function useTaskHistory(task: number, type: DecisionType, revision: number | undefined, offset: number) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<PageResult>();
  const [total, setTotal] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    decisionHistory({ task, type, status: "settled", offset, limit: LIMIT }, abort.signal).then(
      (page) => {
        if (abort.signal.aborted) return;
        setResult({ offset, revision, page });
        setTotal(page.total);
      },
      (error) => {
        if (!abort.signal.aborted) setResult({ offset, revision, error: String(error) });
      },
    );
    return () => abort.abort();
  }, [task, type, revision, offset, attempt]);
  return {
    result: result?.offset === offset ? result : undefined,
    total,
    retry: () => (setResult(undefined), setAttempt((n) => n + 1)),
  };
}

// Keep these buttons mounted while stepping through pages so keyboard focus is not lost.
function HistoryPages({
  page,
  total,
  offset,
  move,
}: {
  page: DecisionHistoryPage | undefined;
  total: number;
  offset: number;
  move: (offset: number) => void;
}) {
  if (!offset && total <= LIMIT) return null;
  const newer = offset > 0;
  const older = offset + LIMIT < total;
  return (
    <div className="task-decision-paging">
      <span className="count" role="status">
        {page ? `${offset + 1}–${Math.min(offset + LIMIT, page.total)} of ${page.total} settled` : "Settled history"}
      </span>
      <button className="btn small" aria-disabled={!newer} onClick={() => newer && move(Math.max(0, offset - LIMIT))}>
        Newer
      </button>
      <button className="btn small" aria-disabled={!older} onClick={() => older && move(offset + LIMIT)}>
        Older
      </button>
    </div>
  );
}

function HistoryStatus({ result, retry }: { result: PageResult | undefined; retry: () => void }) {
  if (!result)
    return (
      <p className="count" role="status">
        Loading history…
      </p>
    );
  if ("page" in result) return null;
  return (
    <div className="task-decision-status" role="alert">
      <p>{result.error}</p>
      <button className="btn small" onClick={retry}>
        Retry
      </button>
    </div>
  );
}

// Keep a settling live card mounted while its canonical history row arrives. The list remains bounded:
// once a fresh page is available, records absent from that page move into the normal settled pagination.
function useVisibleActive(activeIds: number[], fresh: boolean) {
  const [recentActive, setRecentActive] = useState<number[]>([]);
  const visibleActive = fresh ? activeIds : [...new Set([...activeIds, ...recentActive])];
  useEffect(() => {
    setRecentActive((previous) => {
      const next = fresh ? activeIds : [...new Set([...activeIds, ...previous])];
      return next.length === previous.length && next.every((id, index) => id === previous[index]) ? previous : next;
    });
  }, [fresh, activeIds]);
  return visibleActive;
}

function TaskDecisionCards({
  rows,
  type,
  state,
  active,
}: {
  rows: DecisionHistoryRow[];
  type: DecisionType;
  state: HostState | undefined;
  active: number[];
}) {
  const summaries = new Map(rows.map((row) => [row.id, row]));
  const ids = [...new Set([...active, ...summaries.keys()])];
  return ids.map((id) => (
    <DecisionCard
      key={`${type}:${id}`}
      type={type}
      id={id}
      summary={summaries.get(id)}
      state={state}
      compact={!active.includes(id)}
      surface="task"
      initiallyOpen={false}
      previewAnswer={type === "elicitation" && rows[0]?.id === id && rows[0].status === "answered"}
    />
  ));
}

function useTaskDecisionPage(task: number, type: DecisionType, revision: number | undefined, activeIds: number[]) {
  const [offset, setOffset] = useState(0);
  const { result, retry, total } = useTaskHistory(task, type, revision, offset);
  const page = result && "page" in result ? result.page : undefined;
  const visibleActive = useVisibleActive(activeIds, result?.revision === revision && !!page);
  return { visibleActive, result, retry, total, page, offset, setOffset };
}

const sectionTitles = { consultation: "Consultations", elicitation: "Elicitations" };

function TaskDecisionSection({
  task,
  type,
  state,
  activeIds,
}: {
  task: number;
  type: DecisionType;
  state: HostState | undefined;
  activeIds: number[];
}) {
  const { visibleActive, result, retry, total, page, offset, setOffset } = useTaskDecisionPage(
    task,
    type,
    state?.decisionRevision,
    activeIds,
  );
  const title = sectionTitles[type];
  // Report whether both sections are empty without a separate history request.
  const empty = !visibleActive.length && page?.total === 0;
  const rows = page?.rows ?? [];
  return (
    <section className="task-decision-section" aria-label={title} hidden={empty}>
      <h2 className="task-decisions-heading">
        {type === "consultation" ? "Consultations" : "Decisions"}{" "}
        <span className="count">
          {visibleActive.length + total - rows.filter((row) => visibleActive.includes(row.id)).length}
        </span>
      </h2>
      <TaskDecisionCards rows={rows} type={type} state={state} active={visibleActive} />
      <HistoryStatus result={result} retry={retry} />
      <HistoryPages page={page} total={total} offset={offset} move={setOffset} />
    </section>
  );
}

export function TaskDecisions({ task, state }: { task: number; state: HostState | undefined }) {
  const consultations = state?.consultations?.filter((c) => c.task === task) ?? [];
  // A linked form is part of its consultation, not another decision in the task.
  const linked = new Set(state?.consultations?.map((c) => c.elicitationId));
  const elicitations =
    state?.elicitations?.filter((e) => e.task === task && !e.consultationId && !linked.has(e.id)) ?? [];
  return (
    <div className="task-decisions">
      <TaskDecisionSection
        key={`elicitation:${task}`}
        task={task}
        type="elicitation"
        state={state}
        activeIds={elicitations.map((e) => e.id)}
      />
      <TaskDecisionSection
        key={`consultation:${task}`}
        task={task}
        type="consultation"
        state={state}
        activeIds={consultations.map((c) => c.id)}
      />
      <div className="task-decisions-empty">
        <h2>No decisions yet</h2>
        <p>Questions from agents, your answers and follow-up notes will appear here.</p>
      </div>
    </div>
  );
}
