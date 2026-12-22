// History is a bounded reader of durable decisions, separate from the attention queue and the conversation.
import { Kbd, KEYS, typing } from "./keys.tsx";
import { Activity, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { decisionHistory, type HostState, type DecisionHistoryPage, type DecisionHistoryRow } from "./api.ts";
import { go, paths, workspaceHref, type Place } from "./route.ts";
import { When } from "./time.tsx";
import { DecisionCard, DecisionPage, DecisionStatus } from "./decision-card.tsx";
import { Mark } from "./marks.tsx";
import { DecisionMatch } from "./decision-evidence.tsx";
import { DecisionPreview } from "./decision-preview.tsx";
import { Workspace } from "./instruments.tsx";
import "./decision-history.css";

const PAGE_SIZE = 25;
const statuses = {
  all: "All statuses",
  pending: "Pending / in progress",
  settled: "Recorded + closed",
  answered: "Recorded / complete",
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
    const timer = setTimeout(
      () => {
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
      },
      filters.query ? 150 : 0,
    );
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

function quickOnly({ status, type, task }: Filters) {
  return status !== "settled" && type === "all" && task === "all";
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
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    function find(e: KeyboardEvent) {
      if (e.key !== "f" || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || typing(e.target)) return;
      if (!ref.current?.getClientRects().length || document.querySelector("dialog[open], [popover]:popover-open"))
        return;
      e.preventDefault();
      ref.current.querySelector("input")!.focus();
    }
    addEventListener("keydown", find, true);
    return () => removeEventListener("keydown", find, true);
  }, []);
  const scope = activeScope(filters);
  return (
    <div ref={ref} className="decision-filters" role="search" aria-label="Decisions">
      <div className="decision-lookup">
        <svg
          aria-hidden="true"
          width="18"
          height="18"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.45"
        >
          <circle cx="8.5" cy="8.5" r="5.8" />
          <path d="m13 13 4.5 4.5" />
        </svg>
        <input
          ref={search}
          type="search"
          aria-label="Search decisions"
          placeholder="Search decisions"
          autoComplete="off"
          spellCheck={false}
          title="Search answers, revisions, contributions and updates, or paste decision:42"
          value={filters.query}
          onChange={(event) => set({ ...filters, query: event.target.value })}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape") {
              event.preventDefault();
              set({ ...filters, query: "" });
              return;
            }
            if (event.key !== "ArrowDown" && event.key !== "Enter") return;
            event.preventDefault();
            enterResults();
          }}
        />
        {!filters.query && (
          <span aria-hidden="true">
            <Kbd of={KEYS.decisions.filter} />
          </span>
        )}
      </div>
      <button
        type="button"
        className="btn decision-filter-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        Filters
      </button>
      {scope && !expanded && (
        <span className="decision-scope" data-quick={quickOnly(filters)}>
          {scope}
        </span>
      )}
      <div className="decision-selectors">
        <label className="decision-filter-status">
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
            {tasks.map(({ task, count }) => (
              <option key={task ?? "none"} value={task ?? "none"}>
                {taskLabel(titles, task)} ({count})
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="decision-sr-only">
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

function address(row: DecisionHistoryRow) {
  return `${row.type}:${row.id}`;
}
function RegisterRow({
  row,
  query,
  state,
  titles,
  selected,
  select,
  visit,
}: {
  row: DecisionHistoryRow;
  query: string;
  state: HostState | undefined;
  titles: Map<number, string>;
  selected: boolean;
  select: (() => void) | undefined;
  visit: () => void;
}) {
  const task = row.task !== null && `Task ${taskLabel(titles, row.task)}`;
  return (
    <a
      className="decision-register-row"
      data-state={row.status}
      href={workspaceHref(paths.decision(row.type, row.id))}
      aria-current={selected}
      tabIndex={select && !selected ? -1 : 0}
      onFocus={(e) => {
        if (e.currentTarget.matches(":focus-visible")) select?.();
      }}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        if (select && !selected && e.detail === 1) {
          select();
          return;
        }
        visit();
      }}
    >
      <span className="register-byline">
        {row.requester && (
          <>
            <Mark size="xs" state={state} name={row.requester} id={row.requesterId ?? undefined} />
            <bdi>
              <DecisionMatch label={row.requester} query={query} />
            </bdi>
          </>
        )}
        <span>
          {row.type === "consultation" ? "Consultation " : ""}#{row.id}
        </span>
        <When at={row.createdAt} />
      </span>
      <strong title={row.title}>
        <DecisionMatch label={row.title} query={query} />
      </strong>
      <span className="register-foot">
        <DecisionStatus row={row} />
        {row.status === "pending" && row.targetPerson ? (
          <span>For {row.targetPerson.name}</span>
        ) : (
          task && <span title={task}>{task}</span>
        )}
      </span>
    </a>
  );
}
const quick = {
  all: "All",
  pending: "Pending",
  answered: "Recorded",
  cancelled: "Closed",
} as const;
function StatusBar({ filters, set }: { filters: Filters; set: (filters: Filters) => void }) {
  return (
    <div className="decision-bands" role="group" aria-label="Decision status">
      {(Object.keys(quick) as (keyof typeof quick)[]).map((status) => (
        <button
          key={status}
          type="button"
          aria-pressed={filters.status === status}
          title={statuses[status]}
          onClick={() => set({ ...filters, status })}
        >
          {quick[status]}
        </button>
      ))}
    </div>
  );
}

function usePreview(body: React.RefObject<HTMLDivElement | null>, global: boolean) {
  const [wide, resize] = useState(false);
  useLayoutEffect(() => {
    const register = body.current?.closest(".decision-register");
    if (!global || !register) return;
    const update = () => resize(register.clientWidth >= 820);
    const observer = new ResizeObserver(update);
    observer.observe(register);
    update();
    return () => observer.disconnect();
  }, [global, body]);
  return wide;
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
        <div className="decision-empty" role="status">
          <strong>{unfiltered ? "No decisions yet" : "No matching decisions"}</strong>
          <p>
            {unfiltered
              ? "When agents ask for a decision, the question and your answer will appear here."
              : "Try a shorter phrase, a person’s name or a reference like decision:42."}
          </p>
        </div>
      )}
    </>
  );
}

function useSelection(
  body: React.RefObject<HTMLDivElement | null>,
  page: DecisionHistoryPage | undefined,
  global: boolean,
) {
  const opened = useRef<{ link: HTMLAnchorElement; top: number } | null>(null);
  const wide = usePreview(body, global);
  const [chosen, choose] = useState("");
  const rows = page?.rows ?? [];
  const selected = rows.find((r) => address(r) === chosen) ?? rows[0];
  function visit(row: DecisionHistoryRow) {
    const list = body.current;
    const index = rows.indexOf(row);
    if (!list) return;
    const link = list.querySelectorAll<HTMLAnchorElement>(".decision-register-row")[index];
    if (link) opened.current = { link, top: list.scrollTop };
    go(paths.decision(row.type, row.id));
  }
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
  return { wide, selected: wide ? selected : undefined, choose, visit };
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
  const { wide, selected, choose, visit } = useSelection(body, page, !requesterId);
  const titles = useMemo(() => new Map(state?.tasks.map(({ id, title }) => [id, title])), [state?.tasks]);
  const filtered = Boolean(filters.query + activeScope(filters));
  useLayoutEffect(() => {
    if ((page || error) && body.current === document.activeElement) focusFirstResult(body.current);
  }, [page, error]);

  function move(next: number) {
    choose("");
    setOffset(next);
    body.current?.scrollTo(0, 0);
  }
  useEffect(() => {
    // A pending decision can settle while viewing the final page of a filtered list.
    if (page && offset > 0 && offset >= page.total)
      setOffset(Math.max(0, Math.ceil(page.total / PAGE_SIZE) - 1) * PAGE_SIZE);
  }, [page, offset]);
  function change(next: Filters) {
    setFilters(next);
    move(0);
  }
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
        set={change}
      />
      {!requesterId && <StatusBar filters={filters} set={change} />}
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
              query={filters.query.trim()}
              state={state}
              selected={selected === row}
              select={wide ? () => choose(address(row)) : undefined}
              visit={() => visit(row)}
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
      {selected && (
        <DecisionPreview
          query={filters.query.trim()}
          key={address(selected)}
          summary={selected}
          state={state}
          visit={() => visit(selected)}
        />
      )}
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
