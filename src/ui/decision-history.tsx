// History is a bounded reader of durable decisions, separate from the attention queue and the conversation.
import { Kbd, KEYS } from "./keys.tsx";
import { Activity, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { decisionHistory, type HostState, type DecisionHistoryPage, type DecisionHistoryRow } from "./api.ts";
import { go, paths, type Place } from "./route.ts";
import { When } from "./time.tsx";
import { DecisionCard, DecisionCounts, DecisionPage, DecisionStatus } from "./decision-card.tsx";
import { Workspace } from "./instruments.tsx";
import "./decision-history.css";

const PAGE_SIZE = 25;
const statuses = {
  all: "All statuses",
  pending: "Pending / in progress",
  answered: "Answered / complete",
  cancelled: "Cancelled",
} as const;
const types = { all: "All types", elicitation: "Decisions", consultation: "Legacy consultations" } as const;
type Filters = { query: string; status: keyof typeof statuses; type: keyof typeof types; task: string };
const defaults: Filters = { query: "", status: "all", type: "all", task: "all" };

function Failure({ error, retry }: { error: string; retry: () => void }) {
  return (
    <p className="decision-error" role="alert">
      {error}{" "}
      <button className="btn" onClick={retry}>
        Retry
      </button>
    </p>
  );
}

function useDecisionPage(
  requesterId: string | undefined,
  filters: Filters,
  offset: number,
  revision: number | undefined,
) {
  const [result, setResult] = useState<{ key: string; page: DecisionHistoryPage }>();
  const [error, setError] = useState<{ key: string; text: string }>();
  const [retry, setRetry] = useState(0);
  // The key excludes revision: keep existing rows on screen during a refresh, not when switching filters/pages.
  const key = JSON.stringify([requesterId, filters, offset]);
  useEffect(() => {
    const controller = new AbortController();
    setError(undefined);
    const timer = setTimeout(() => {
      void decisionHistory(
        {
          ...(requesterId && { requesterId }),
          query: filters.query.trim(),
          ...(filters.status !== "all" && { status: filters.status }),
          ...(filters.type !== "all" && { type: filters.type }),
          ...(filters.task !== "all" && { task: filters.task === "none" ? "none" : Number(filters.task) }),
          offset,
          limit: PAGE_SIZE,
        },
        controller.signal,
      ).then(
        (page) => {
          if (!controller.signal.aborted) setResult({ key, page });
        },
        (failure: unknown) => {
          if (!controller.signal.aborted) setError({ key, text: String(failure) });
        },
      );
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [requesterId, filters, offset, revision, retry, key]);
  return {
    page: result?.key === key ? result.page : undefined,
    tasks: result?.page.tasks ?? [],
    error: error?.key === key ? error.text : "",
    retry: () => setRetry((n) => n + 1),
  };
}

function taskLabel(state: HostState | undefined, id: number | null) {
  if (id === null) return "No task";
  const title = state?.tasks.find((task) => task.id === id)?.title;
  return `Task ${id}${title ? ` · ${title}` : ""}`;
}

function DecisionFilters({
  filters,
  set,
  tasks,
  state,
}: {
  filters: Filters;
  set: (filter: Filters) => void;
  tasks: DecisionHistoryPage["tasks"];
  state: HostState | undefined;
}) {
  return (
    <div className="decision-filters">
      <input
        type="text"
        aria-label="Search decisions"
        placeholder="Search decisions…"
        value={filters.query}
        onChange={(event) => set({ ...filters, query: event.target.value })}
      />
      <div className="decision-selectors">
        <label>
          Status
          <select
            value={filters.status}
            onChange={(event) => set({ ...filters, status: event.target.value as Filters["status"] })}
          >
            {Object.entries(statuses).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Type
          <select
            value={filters.type}
            onChange={(event) => set({ ...filters, type: event.target.value as Filters["type"] })}
          >
            {Object.entries(types).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Task
          <select value={filters.task} onChange={(event) => set({ ...filters, task: event.target.value })}>
            <option value="all">All tasks</option>
            {tasks.map(({ task }) => (
              <option key={task ?? "none"} value={task ?? "none"}>
                {taskLabel(state, task)}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}

function DecisionPagination({
  total,
  offset,
  move,
}: {
  total: number | undefined;
  offset: number;
  move: (offset: number) => void;
}) {
  return (
    <footer className="decision-pagination">
      <span role="status">
        {total === undefined
          ? "—"
          : total
            ? `${offset + 1}–${Math.min(offset + PAGE_SIZE, total)} of ${total}`
            : "0 decisions"}
      </span>
      <div>
        <button
          className="btn"
          disabled={total === undefined || offset === 0}
          onClick={() => move(Math.max(0, offset - PAGE_SIZE))}
        >
          Previous page
        </button>
        <button
          className="btn"
          disabled={total === undefined || offset + PAGE_SIZE >= total}
          onClick={() => move(offset + PAGE_SIZE)}
        >
          Next page
        </button>
      </div>
    </footer>
  );
}

type PageProps = { state: HostState | undefined; decision: Extract<Place, { view: "decisions" }>["decision"] };
export function DecisionsPage({ state, decision }: PageProps) {
  // Keep the bounded results, filters and scroll position on return without running
  // a second reader or persisting a person's search in the address or preferences.
  return (
    <>
      <Activity mode={decision ? "hidden" : "visible"}>
        <section className="decisions-page">
          <DecisionLog state={state} />
        </section>
      </Activity>
      {decision && <DecisionPage key={`${decision.type}:${decision.id}`} state={state} {...decision} />}
    </>
  );
}

function RegisterRow({ row, state }: { row: DecisionHistoryRow; state: HostState | undefined }) {
  const who = row.resolvedBy ?? row.targetPerson;
  return (
    <button type="button" className="decision-register-row" onClick={() => go(paths.decision(row.type, row.id))}>
      <span className="decision-card-kicker">
        <span className="label">
          {row.type === "consultation" ? "Consultation" : "Decision"} № {row.id}
        </span>
        <DecisionCounts row={row} />
        <DecisionStatus row={row} />
      </span>
      <strong>{row.title}</strong>
      <span className="decision-card-meta">
        {row.requester && <span title={row.requesterId ?? undefined}>{row.requester}</span>}
        {who && (
          <span title={`person:${who.id}`}>
            {row.resolvedBy ? "Recorded by" : "For"} {who.name}
          </span>
        )}
        {row.task !== null && <span>{taskLabel(state, row.task)}</span>}
        <When at={row.resolvedAt ?? row.createdAt} />
      </span>
    </button>
  );
}

function LogHeading({ close, clear }: { close: (() => void) | undefined; clear: (() => void) | undefined }) {
  return (
    <header className="decision-heading">
      {close ? (
        <>
          <h2>Decision history</h2>
          <button className="btn" aria-label="Close decision history" onClick={close}>
            Close{" "}
            <span aria-hidden="true">
              <Kbd of={KEYS.anywhere.close} />
            </span>
          </button>
        </>
      ) : (
        <>
          <h1>Decisions</h1>
          {clear && (
            <button type="button" className="link" onClick={clear}>
              Clear filters
            </button>
          )}
        </>
      )}
    </header>
  );
}

function PageStatus({
  error,
  retry,
  page,
  unfiltered,
}: {
  error: string;
  retry: () => void;
  page: DecisionHistoryPage | undefined;
  unfiltered: boolean;
}) {
  return (
    <>
      {error && <Failure error={error} retry={retry} />}
      {!page && !error && (
        <p className="decision-empty" role="status">
          Loading decisions…
        </p>
      )}
      {page?.rows.length === 0 && (
        <p className="decision-empty">
          {unfiltered
            ? "No decisions yet. Questions from agents and the answers you record will appear here."
            : "No matching decisions."}
        </p>
      )}
    </>
  );
}

function DecisionLog({
  state,
  requesterId,
  close,
}: {
  state: HostState | undefined;
  requesterId?: string;
  close?: () => void;
}) {
  const [filters, setFilters] = useState(defaults);
  const [offset, setOffset] = useState(0);
  const revision = state?.decisionRevision;
  const { page, tasks, error, retry } = useDecisionPage(requesterId, filters, offset, revision);
  const body = useRef<HTMLDivElement>(null);
  function move(next: number) {
    setOffset(next);
    body.current?.scrollTo(0, 0);
  }
  useEffect(() => {
    // A pending decision can settle while viewing the final page of a filtered list.
    if (page && offset > 0 && offset >= page.total)
      setOffset(Math.max(0, Math.ceil(page.total / PAGE_SIZE) - 1) * PAGE_SIZE);
  }, [page, offset]);
  return (
    <>
      <LogHeading
        close={close}
        clear={
          filters === defaults
            ? undefined
            : () => {
                setFilters(defaults);
                move(0);
              }
        }
      />
      <DecisionFilters
        filters={filters}
        tasks={tasks}
        state={state}
        set={(next) => {
          setFilters(next);
          move(0);
        }}
      />
      <div ref={body} className="decision-rows" aria-busy={!page && !error}>
        <PageStatus error={error} retry={retry} page={page} unfiltered={!requesterId && filters === defaults} />
        {page?.rows.map((row) =>
          !requesterId ? (
            <RegisterRow key={`${row.type}:${row.id}`} row={row} state={state} />
          ) : (
            <DecisionCard
              key={`${row.type}:${row.id}`}
              type={row.type}
              id={row.id}
              summary={row}
              state={state}
              compact
              surface="history"
              initiallyOpen={false}
            />
          ),
        )}
      </div>
      <DecisionPagination total={page?.total} offset={offset} move={move} />
    </>
  );
}

function DecisionReader({
  state,
  requesterId,
  count,
}: {
  state: HostState | undefined;
  requesterId: string;
  count: number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const workspace = useContext(Workspace);
  const [open, setOpen] = useState(false);
  const close = () => dialog.current?.close();
  useLayoutEffect(() => {
    if (open && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [open]);
  return (
    <>
      <button className="btn decision-history-toggle" onClick={() => setOpen(true)}>
        Decisions <span className="count">{count}</span>
      </button>
      <dialog
        className="decision-history-dialog"
        ref={dialog}
        aria-label="Decision history"
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target === dialog.current) close();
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
            <DecisionLog state={state} requesterId={requesterId} close={close} />
          </Workspace.Provider>
        )}
      </dialog>
    </>
  );
}

export function DecisionHistory({
  state,
  requesterId,
}: {
  state: HostState | undefined;
  requesterId: string | undefined;
}) {
  if (!requesterId) return null;
  const count = state?.decisionCounts?.[requesterId] ?? 0;
  if (!count) return null;
  return <DecisionReader key={requesterId} state={state} requesterId={requesterId} count={count} />;
}
