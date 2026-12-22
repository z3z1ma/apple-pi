// History is a bounded reader of durable decisions, separate from the attention queue and the conversation.
import { Kbd, KEYS } from "./keys.tsx";
import { Activity, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { decisionHistory, type HostState, type DecisionHistoryPage, type DecisionHistoryRow } from "./api.ts";
import { go, paths, workspaceHref, type Place } from "./route.ts";
import { When } from "./time.tsx";
import { DecisionCard, DecisionCounts, DecisionPage, DecisionStatus } from "./decision-card.tsx";
import { Workspace } from "./instruments.tsx";
import "./decision-history.css";

const PAGE_SIZE = 25;
const statuses = {
  all: "All statuses",
  pending: "Pending / in progress",
  settled: "All settled",
  answered: "Answered / complete",
  cancelled: "Cancelled / dismissed",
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

function taskLabel(titles: Map<number, string>, id: number | null) {
  if (id === null) return "No task";
  const title = titles.get(id);
  return `${id}${title ? ` · ${title}` : ""}`;
}

function activeScope({ status, type, task }: Filters) {
  return [
    status !== "all" && statuses[status],
    type !== "all" && types[type],
    task !== "all" && (task === "none" ? "No task" : `Task ${task}`),
  ]
    .filter(Boolean)
    .join(" · ");
}

function DecisionFilters({
  filters,
  set,
  tasks,
  titles,
  search,
  enterResults,
}: {
  filters: Filters;
  set: (filter: Filters) => void;
  tasks: DecisionHistoryPage["tasks"];
  titles: Map<number, string>;
  search: React.Ref<HTMLInputElement>;
  enterResults: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const scope = activeScope(filters);
  return (
    <div className="decision-filters" role="search" aria-label="Decisions">
      <input
        ref={search}
        type="search"
        aria-label="Search decisions"
        placeholder="Text, person or decision:42"
        value={filters.query}
        onChange={(event) => set({ ...filters, query: event.target.value })}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          enterResults();
        }}
      />
      <button
        type="button"
        className="btn decision-filter-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        Filters
      </button>
      {scope && !expanded && <span className="decision-scope">{scope}</span>}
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
                {taskLabel(titles, task)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="decision-search-hint">
        {filters.status === "cancelled"
          ? "Open a record to see whether it was cancelled or silently dismissed."
          : "Search includes answers, prior revisions, contributions and updates."}
      </p>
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
  const pages = Math.ceil((total ?? 0) / PAGE_SIZE);
  const page = offset / PAGE_SIZE + 1;
  const jump = useRef<HTMLInputElement>(null);
  return (
    <footer className="decision-pagination">
      <span role="status">
        {total !== undefined &&
          (total ? `${offset + 1}–${Math.min(offset + PAGE_SIZE, total)} of ${total}` : "0 decisions")}
      </span>
      {pages > 1 && (
        <form
          aria-label="Decision pages"
          onSubmit={(event) => {
            event.preventDefault();
            if (jump.current) move((jump.current.valueAsNumber - 1) * PAGE_SIZE);
          }}
        >
          <button
            type="button"
            className="btn"
            aria-label="Previous page"
            disabled={page === 1}
            onClick={() => move(offset - PAGE_SIZE)}
          >
            ←<span>Previous</span>
          </button>
          <label>
            Page
            <input
              ref={jump}
              type="number"
              inputMode="numeric"
              aria-label="Page number"
              required
              min={1}
              max={pages}
              defaultValue={page}
              key={page}
              onFocus={(event) => event.currentTarget.select()}
            />
            of {pages}
          </label>
          <button className="btn" type="submit">
            Go
          </button>
          <button
            type="button"
            className="btn"
            aria-label="Next page"
            disabled={page >= pages}
            onClick={() => move(offset + PAGE_SIZE)}
          >
            <span>Next</span>→
          </button>
        </form>
      )}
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
          <div className="decision-register">
            <DecisionLog state={state} />
          </div>
        </section>
      </Activity>
      {decision && <DecisionPage key={`${decision.type}:${decision.id}`} state={state} {...decision} />}
    </>
  );
}

// Keep native Tab, Enter, context menus and modified clicks. Arrow navigation is
// local to the summary links; it never takes keys from an open decision or form.
function navigateRows(event: React.KeyboardEvent<HTMLDivElement>, search: HTMLInputElement | null) {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  if (!(event.target instanceof HTMLAnchorElement)) return;
  const rows = event.currentTarget.querySelectorAll<HTMLAnchorElement>(".decision-register-row");
  const index = Array.from(rows).indexOf(event.target);
  const positions: Record<string, number> = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: rows.length - 1 };
  const next = positions[event.key];
  if (next === undefined) return;
  event.preventDefault();
  const target = next === -1 ? search : rows[next];
  target?.focus();
}

function focusFirstResult(body: HTMLDivElement | null) {
  // ArrowDown can arrive during the debounce. The region hands off focus only
  // if the user is still waiting there when the matching page arrives.
  if (body?.ariaBusy === "true") body.focus({ preventScroll: true });
  else body?.querySelector<HTMLElement>(".decision-register-row, button:not(:disabled)")?.focus();
}

function personRole(row: DecisionHistoryRow) {
  if (!row.resolvedBy) return "For";
  return row.status === "cancelled" ? "Closed by" : "Recorded by";
}

function RegisterRow({
  row,
  titles,
  remember,
}: {
  row: DecisionHistoryRow;
  titles: Map<number, string>;
  remember: (link: HTMLAnchorElement) => void;
}) {
  const who = row.resolvedBy ?? row.targetPerson;
  const path = paths.decision(row.type, row.id);
  const task = row.task !== null && `Task ${taskLabel(titles, row.task)}`;
  return (
    <a
      className="decision-register-row"
      href={workspaceHref(path)}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        remember(event.currentTarget);
        go(path);
      }}
    >
      <strong title={row.title}>{row.title}</strong>
      <span className="decision-card-meta">
        {row.requester && <span title={row.requesterId ?? undefined}>{row.requester}</span>}
        {who && (
          <span title={`person:${who.id}`}>
            {personRole(row)} {who.name}
          </span>
        )}
        {task && (
          <span className="decision-task" title={task}>
            {task}
          </span>
        )}
      </span>
      <span className="decision-card-kicker">
        <span className="decision-address">
          {row.type === "consultation" ? "consultation" : "decision"}:{row.id}
        </span>
        <DecisionCounts row={row} />
      </span>
      <span className="decision-register-state">
        <DecisionStatus row={row} />
        <When at={row.resolvedAt ?? row.createdAt} />
      </span>
    </a>
  );
}

function LogHeading({ close, clear }: { close: (() => void) | undefined; clear: (() => void) | undefined }) {
  return (
    <header className="decision-heading">
      {close ? <h2>Decision history</h2> : <h1>Decisions</h1>}
      {clear && (
        <button type="button" className="link" onClick={clear}>
          Clear filters
        </button>
      )}
      {close && (
        <button className="btn" aria-label="Close decision history" onClick={close}>
          Close{" "}
          <span aria-hidden="true">
            <Kbd of={KEYS.anywhere.close} />
          </span>
        </button>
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
  const search = useRef<HTMLInputElement>(null);
  const opened = useRef<{ link: HTMLAnchorElement; top: number } | null>(null);
  const titles = useMemo(() => new Map(state?.tasks.map(({ id, title }) => [id, title])), [state?.tasks]);
  const filtered = !!(filters.query || activeScope(filters));
  // Activity reconnects layout effects when returning from a decision. The same
  // bounded page is still mounted, including the link that started the visit.
  useLayoutEffect(() => {
    if (!opened.current || !body.current) return;
    const { top, link } = opened.current;
    opened.current = null;
    body.current.scrollTop = top;
    link.focus({ preventScroll: true });
    // Keep the exact offset unless a narrower pane has reflowed the link out of view.
    const viewport = body.current.getBoundingClientRect();
    const row = link.getBoundingClientRect();
    if (row.bottom <= viewport.top || row.top >= viewport.bottom) link.scrollIntoView({ block: "nearest" });
  }, []);
  useLayoutEffect(() => {
    if ((page || error) && body.current === document.activeElement) focusFirstResult(body.current);
  }, [page, error]);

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
          filtered
            ? () => {
                setFilters(defaults);
                move(0);
                search.current?.focus();
              }
            : undefined
        }
      />
      <DecisionFilters
        filters={filters}
        tasks={tasks}
        titles={titles}
        search={search}
        enterResults={() => focusFirstResult(body.current)}
        set={(next) => {
          setFilters(next);
          move(0);
        }}
      />
      <div
        ref={body}
        className="decision-rows"
        role="region"
        aria-label="Decision results"
        tabIndex={-1}
        onKeyDown={requesterId ? undefined : (event) => navigateRows(event, search.current)}
        aria-busy={!page && !error}
      >
        <PageStatus error={error} retry={retry} page={page} unfiltered={!filtered} />
        {page?.rows.map((row) =>
          !requesterId ? (
            <RegisterRow
              key={`${row.type}:${row.id}`}
              row={row}
              titles={titles}
              remember={(link) => {
                opened.current = { link, top: body.current?.scrollTop ?? 0 };
              }}
            />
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
      <DecisionPagination
        total={page?.total}
        offset={offset}
        move={(next) => {
          move(next);
          if (next === offset) focusFirstResult(body.current);
          else body.current?.focus({ preventScroll: true });
        }}
      />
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
