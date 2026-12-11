// Task pages retain the live cards, but read settled decisions in bounded pages from the durable record.
import { useEffect, useState, type ReactNode } from "react";
import { decisionHistory, type DecisionHistoryPage, type HostState } from "./api.ts";
import { ConsultationCard } from "./consultation.tsx";
import { ElicitationRecord } from "./elicitation.tsx";
import { DecisionRow } from "./decision-history.tsx";

const LIMIT = 20;
type DecisionType = "elicitation" | "consultation";
type PageResult = { offset: number; page: DecisionHistoryPage } | { offset: number; error: string };

function useTaskHistory(task: number, type: DecisionType, revision: number | undefined, offset: number) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<PageResult>();
  const [total, setTotal] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    decisionHistory({ task, type, status: "settled", offset, limit: LIMIT }, abort.signal).then(
      (page) => {
        if (abort.signal.aborted) return;
        setResult({ offset, page });
        setTotal(page.total);
      },
      (error) => {
        if (!abort.signal.aborted) setResult({ offset, error: String(error) });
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
    <div className="consult-actions">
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

function HistoryContent({
  result,
  retry,
  revision,
}: {
  result: PageResult | undefined;
  retry: () => void;
  revision: number | undefined;
}) {
  if (!result)
    return (
      <p className="count" role="status">
        Loading history…
      </p>
    );
  if ("page" in result)
    return result.page.rows.map((row) => <DecisionRow key={`${row.type}:${row.id}`} row={row} revision={revision} />);
  return (
    <div role="alert">
      <p>{result.error}</p>
      <button className="btn small" onClick={retry}>
        Retry
      </button>
    </div>
  );
}

function TaskDecisionSection({
  task,
  type,
  revision,
  activeCount,
  children,
}: {
  task: number;
  type: DecisionType;
  revision: number | undefined;
  activeCount: number;
  children: ReactNode;
}) {
  const [offset, setOffset] = useState(0);
  const { result, retry, total } = useTaskHistory(task, type, revision, offset);
  const page = result && "page" in result ? result.page : undefined;
  const title = type === "consultation" ? "Consultations" : "Elicitations";
  if (!activeCount && page?.total === 0) return null;
  return (
    <section className={type === "consultation" ? "task-consultations" : "elicitation-history"} aria-label={title}>
      <h2 className="label">
        {title} <span className="count">{activeCount + total}</span>
      </h2>
      {children}
      <HistoryContent result={result} retry={retry} revision={revision} />
      <HistoryPages page={page} total={total} offset={offset} move={setOffset} />
    </section>
  );
}

export function TaskDecisions({ task, state }: { task: number; state: HostState | undefined }) {
  const consultations = state?.consultations?.filter((c) => c.task === task) ?? [];
  const elicitations = state?.elicitations?.filter((e) => e.task === task) ?? [];
  return (
    <>
      <TaskDecisionSection
        key={`consultation:${task}`}
        task={task}
        type="consultation"
        revision={state?.decisionRevision}
        activeCount={consultations.length}
      >
        {consultations.map((consultation) => (
          <ConsultationCard key={consultation.id} consultation={consultation} />
        ))}
      </TaskDecisionSection>
      <TaskDecisionSection
        key={`elicitation:${task}`}
        task={task}
        type="elicitation"
        revision={state?.decisionRevision}
        activeCount={elicitations.length}
      >
        {elicitations.map((elicitation) => (
          <ElicitationRecord key={elicitation.id} elicitation={elicitation} />
        ))}
      </TaskDecisionSection>
    </>
  );
}
