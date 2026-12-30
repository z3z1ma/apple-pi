import { projectLabel, subject, standing } from "./direction-labels.ts";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import type { DirectionEdition, DirectionList } from "../core/tool-results.d.ts";
import { listDirections } from "./direction-api.ts";
import { FileWarnings } from "./direction-project.tsx";
import { DirectionBrief } from "./direction-brief.tsx";
import { RegisterFilter } from "./register-filter.tsx";
import { go, openSplit, paths } from "./route.ts";
import "./direction-index.css";

const kinds = { all: "All", principle: "Principles", goal: "Goals", inquiry: "Research" };
const statuses = {
  all: "All statuses",
  active: "Active",
  pending: "Proposed",
  retired: "Retired",
  declined: "Declined",
};
type Filter = { kind: keyof typeof kinds; status: keyof typeof statuses; scope: string; offset: number; query: string };
const defaults: Filter = { kind: "all", status: "all", scope: "", offset: 0, query: "" };
// Pane-local return point. Re-read the page, never cache a decision or the search across reloads.
let last = defaults;
let returnTo: { ref: string; top: number } | undefined;
const limit = 40;
function useIndex() {
  const [filter, set] = useState(last);
  const [loaded, receive] = useState<{ filter: Filter; page?: DirectionList }>();
  const change = (patch: Partial<Filter>) => {
    returnTo = undefined;
    set((prev) => ({ ...prev, offset: 0, ...patch }));
  };
  useEffect(() => {
    const { query, kind, status, scope, offset } = filter;
    const typing = query && query !== last.query;
    last = filter;
    let current = true;
    const timeout = window.setTimeout(
      () => {
        void listDirections({
          limit,
          offset,
          ...(scope && { scope }),
          ...(query.trim() && { query: query.trim() }),
          ...(kind !== "all" && { kind }),
          ...(status !== "all" && { status }),
        }).then(
          (page) => {
            if (!current) return;
            if (offset && offset >= page.total)
              change({ offset: Math.max(0, Math.floor((page.total - 1) / limit) * limit) });
            else receive({ filter, page });
          },
          () => {
            if (current) receive({ filter });
          },
        );
      },
      typing ? 120 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timeout);
    };
  }, [filter]);
  return { filter, change, page: loaded?.page, busy: loaded?.filter !== filter, reload: () => set({ ...filter }) };
}
type Index = ReturnType<typeof useIndex>;
function Filters({ filter: { kind, status, scope }, change, page, busy }: Index) {
  return (
    <>
      <nav className="dir-kinds" aria-label="Direction by kind">
        {Object.entries(kinds).map(([key, name]) => (
          <button
            key={key}
            aria-pressed={kind === key}
            onClick={() => change({ kind: key as Filter["kind"], status: "all" })}
          >
            {name}
          </button>
        ))}
      </nav>
      <div className="dir-controls dir-filters">
        <select
          aria-label="Scope"
          value={scope}
          title={scope || `Applies to ${page?.cwd ?? "this directory"}`}
          onChange={(e) => change({ scope: e.target.value })}
        >
          <option value="">This project</option>
          <option value="workspace">Workspace only</option>
          <option value="all">All scopes</option>
        </select>
        {kind !== "inquiry" && (
          <select
            value={status}
            aria-label="Status"
            onChange={(e) => change({ status: e.target.value as Filter["status"] })}
          >
            {Object.entries(statuses).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        )}
        <span className="dir-count" role="status">
          {busy ? "Searching…" : page && `${page.total} ${page.total === 1 ? "record" : "records"}`}
        </span>
      </div>
    </>
  );
}
function move(e: KeyboardEvent<HTMLButtonElement>, ref: string) {
  if (e.key === "Enter" && e.shiftKey) {
    e.preventDefault();
    openSplit(paths.direction(ref));
    return;
  }
  const items = Array.from(e.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>(".dir-row"));
  const i = items.indexOf(e.currentTarget);
  const index = { Home: 0, End: items.length - 1, ArrowUp: i - 1, ArrowDown: i + 1 }[e.key];
  if (index !== undefined) {
    e.preventDefault();
    items[index]?.focus();
  }
}
function Locality({ e }: { e: DirectionEdition }) {
  const label = projectLabel(e);
  if (!label) return null;
  const alert = e.project?.status === "conflict" || e.project?.status === "missing";
  return (
    <span title={e.project?.path ?? e.origin} className={alert ? "dir-changed" : "dir-locality"}>
      {label}
    </span>
  );
}
function Result({ e, open }: { e: DirectionEdition; open: () => void }) {
  return (
    <button className="dir-row" onClick={open} data-ref={e.ref} onKeyDown={(event) => move(event, e.ref)}>
      <span className="dir-type">
        {subject(e)}
        {e.priority != null && <span title="Priority · lower numbers come first"> · {e.priority}</span>}
      </span>
      <span className="dir-result">
        <strong>
          <bdi>{e.title}</bdi>
        </strong>
        <span>{e.status === "pending" && e.change ? `Proposed change · ${e.change}` : e.result || e.statement}</span>
      </span>
      <span className="dir-standing">
        <span>{standing(e)}</span>
        <Locality e={e} />
        {e.changes.length > 0 && (
          <span className="dir-changed">
            {e.changes.length} {e.changes.length === 1 ? "input" : "inputs"} changed
          </span>
        )}
        <span title={e.scope} dir="ltr">
          {e.scope === "workspace" ? "Workspace" : e.scope}
        </span>
      </span>
    </button>
  );
}
function NoResults({ filter, change, page }: Index) {
  if (filter.query || filter.status !== "all")
    return (
      <p>
        No matches.{" "}
        <button className="link" onClick={() => change({ query: "", status: "all" })}>
          Clear filters
        </button>
      </p>
    );
  const help = {
    all: "Start with a trade-off you keep making, a goal you can check or a question worth testing.",
    principle: "What would you choose between two good options? Name the alternative you’d rule out.",
    goal: "What should improve, how will you check it and what must not get worse?",
    inquiry: "What is the cheapest test that could change your mind? Set the threshold before you run it.",
  };
  return (
    <section className="dir-start">
      <h2>
        {filter.kind === "all" ? "No direction recorded" : `No ${kinds[filter.kind].toLowerCase()}`}{" "}
        {filter.scope === "all" ? "yet" : "in this scope"}
      </h2>
      <p>{help[filter.kind]}</p>
      <div className="dir-controls">
        {page && <DirectionBrief cwd={page.cwd} />}
        {filter.scope !== "all" && (
          <button className="link" onClick={() => change({ scope: "all" })}>
            Check all scopes
          </button>
        )}
      </div>
    </section>
  );
}
function Pager({ filter: { offset }, change, page, busy }: Index) {
  if (!page || page.total <= limit) return null;
  return (
    <div className="dir-controls dir-pages">
      <button className="btn" disabled={busy || !offset} onClick={() => change({ offset: offset - limit })}>
        Previous
      </button>
      {offset + 1}–{offset + page.entries.length} of {page.total}
      <button
        className="btn"
        disabled={busy || page.nextOffset === null}
        onClick={() => change({ offset: page.nextOffset! })}
      >
        Next
      </button>
    </div>
  );
}
export function DirectionIndex({ write }: { write: (kind?: DirectionEdition["kind"]) => void }) {
  const index = useIndex();
  const { filter, change, page, busy, reload } = index;
  const root = useRef<HTMLDivElement>(null);
  const intent = useRef<"open" | 0 | -1 | null>(null);
  function target(action: "open" | 0 | -1) {
    if (busy) {
      intent.current = action;
      return;
    }
    const rows = root.current!.querySelectorAll<HTMLButtonElement>(".dir-row");
    if (action === "open") rows[0]?.click();
    else rows[action === 0 ? 0 : rows.length - 1]?.focus();
  }
  useLayoutEffect(() => {
    if (busy) return;
    const el = root.current!;
    el.scrollTop = returnTo?.top ?? 0;
    if (returnTo && document.activeElement === document.body) {
      const row = Array.from(el.querySelectorAll<HTMLButtonElement>(".dir-row")).find(
        (row) => row.dataset.ref === returnTo?.ref,
      );
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "nearest" });
    }
    returnTo = undefined;
    if (intent.current !== null && el.querySelector("input:focus")) target(intent.current);
    intent.current = null;
  }, [page, busy]);
  return (
    <div className="dir-scroll" ref={root}>
      <section className="dir-index">
        <header className="dir-controls">
          <h1>Direction</h1>
          <RegisterFilter
            place="direction"
            value={filter.query}
            update={(query) => {
              intent.current = null;
              change({ query });
            }}
            openFirst={() => target("open")}
            focusResult={target}
            maxLength={256}
          />
          <button className="link" disabled={busy} onClick={reload}>
            Refresh
          </button>
          <button className="btn primary" onClick={() => write(filter.kind === "all" ? undefined : filter.kind)}>
            New
          </button>
        </header>
        <div className="dir-tools">
          <Filters {...index} />
        </div>
        <div inert={busy} aria-busy={busy} className="dir-results">
          {page && <FileWarnings warnings={page.warnings} />}
          {page?.entries.map((e) => (
            <Result
              key={e.ref}
              e={e}
              open={() => {
                returnTo = { ref: e.ref, top: root.current!.scrollTop };
                go(paths.direction(e.ref));
              }}
            />
          ))}
          {page?.total === 0 && <NoResults {...index} />}
          {!page && !busy && (
            <p role="alert">
              Couldn’t load Direction.{" "}
              <button className="link" onClick={reload}>
                Retry
              </button>
            </p>
          )}
        </div>
        <Pager {...index} />
        {page && page.total > 0 && (
          <footer className="dir-controls">
            <DirectionBrief cwd={page.cwd} />
          </footer>
        )}
      </section>
    </div>
  );
}
