// A single bounded register: the host puts pending decisions first, folds linked
// consultations into one entry and searches the full record, not just visible titles.
import { useEffect, useRef, useState } from "react";
import { decisionHistory, type DecisionHistoryPage, type HostState } from "./api.ts";
import "./task-decisions.css";
import { DecisionCard } from "./decision-card.tsx";
import { TaskSearch } from "./task-search.tsx";

const LIMIT = 20;
type Result = { offset: number; query: string; page?: DecisionHistoryPage; error?: string };

function useTaskHistory(task: number, revision: number | undefined, query: string, offset: number) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result>();
  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(
      () => {
        decisionHistory({ task, query, offset, limit: LIMIT }, abort.signal).then(
          (page) => {
            if (!abort.signal.aborted) setResult({ query, offset, page });
          },
          (error) => {
            if (!abort.signal.aborted)
              setResult((previous) => ({
                ...(previous?.query === query && previous.offset === offset ? previous : {}),
                query,
                offset,
                error: String(error),
              }));
          },
        );
      },
      query ? 160 : 0,
    );
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [task, query, revision, offset, attempt]);
  const current = result?.query === query ? result : undefined;
  return {
    result: current?.offset === offset ? current : undefined,
    total: current?.page?.total ?? 0,
    retry: () => setAttempt((n) => n + 1),
  };
}

function HistoryPages({ total, offset, move }: { total: number; offset: number; move: (offset: number) => void }) {
  if (!offset && total <= LIMIT) return null;
  const previous = offset > 0;
  const next = offset + LIMIT < total;
  return (
    <div className="task-decision-paging">
      <span className="count" role="status">
        {total > offset && `${offset + 1}–${Math.min(offset + LIMIT, total)} of ${total}`}
      </span>
      <button className="btn small" aria-disabled={!previous} onClick={() => previous && move(offset - LIMIT)}>
        Previous
      </button>
      <button className="btn small" aria-disabled={!next} onClick={() => next && move(offset + LIMIT)}>
        Next
      </button>
    </div>
  );
}

function HistoryStatus({
  result,
  retry,
  searching,
}: {
  result: Result | undefined;
  retry: () => void;
  searching: boolean;
}) {
  if (!result)
    return (
      <p className="count" role="status">
        {searching ? "Searching…" : "Loading decisions…"}
      </p>
    );
  if (result.error)
    return (
      <div className="task-decision-status" role="alert">
        <p>{result.error}</p>
        <button className="btn small" onClick={retry}>
          Retry
        </button>
      </div>
    );
  if (result.page?.total) return null;
  return (
    <div className="task-decisions-empty" role="status">
      <h2>{searching ? "No matching decisions" : "No decisions yet"}</h2>
      <p>
        {searching
          ? "Try a question, an agent’s name or a decision reference."
          : "Questions from agents, your answers and follow-up notes will appear here."}
      </p>
    </div>
  );
}

export function TaskDecisions({ task, state }: { task: number; state: HostState | undefined }) {
  const [filter, search] = useState("");
  const [offset, move] = useState(0);
  const section = useRef<HTMLElement>(null);
  const query = filter.trim();
  const { result, retry, total } = useTaskHistory(task, state?.decisionRevision, query, offset);
  const page = result?.page;
  useEffect(() => {
    if (page && offset > 0 && offset >= page.total) move(Math.max(0, Math.ceil(page.total / LIMIT) - 1) * LIMIT);
  }, [offset, page]);
  const preview = page?.rows.find((row) => row.type === "elicitation" && row.status === "answered");
  return (
    <div className="task-decisions">
      <header className="mail-tools">
        <div>
          <h2>Decisions{page && <span>{page.total.toLocaleString()}</span>}</h2>
          <span>{query ? "Search results" : "Pending first"}</span>
        </div>
        <TaskSearch
          decisions
          value={filter}
          change={(value) => {
            search(value);
            move(0);
          }}
        />
      </header>
      <section ref={section} className="task-decision-section" aria-label="Task decisions">
        <HistoryPages
          total={total}
          offset={offset}
          move={(next) => {
            section.current?.scrollIntoView({ block: "start" });
            move(next);
          }}
        />
        <HistoryStatus result={result} retry={retry} searching={!!query} />
        {page?.rows.map((row) => (
          <DecisionCard
            key={`${row.type}:${row.id}`}
            type={row.type}
            id={row.id}
            summary={row}
            state={state}
            compact={row.status !== "pending"}
            surface="task"
            initiallyOpen={false}
            previewAnswer={preview === row}
          />
        ))}
      </section>
    </div>
  );
}
