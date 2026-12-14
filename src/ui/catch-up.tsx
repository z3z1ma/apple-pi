import { useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { z } from "zod";
import * as api from "./api.ts";
import { type Need, useDeferredNeeds } from "./attention.ts";
import { useAllNeeds } from "./network-needs.ts";
import { dollars, elapsed, primaryAgents } from "./facts.ts";
import { Mark, SplitGlyph } from "./marks.tsx";
import { go, openSplit, paths, setParam } from "./route.ts";
import { fullTime, When } from "./time.tsx";
import { personalKey } from "./identity.ts";
import { decodePreference, savePreference } from "./preferences.ts";
import { offerUndo } from "./presentation-undo.tsx";
import { AnnotationButton } from "./annotations.tsx";
import { InlineRenderer } from "./render-context.ts";
import { InlineView } from "./instruments.tsx";
import { safeViews } from "./views/safe.tsx";
import { Workspace } from "./views/host.tsx";
import { Words, RefChip } from "./words.tsx";
import "./catch-up.css";

type Row = Omit<api.WorkPage["rows"][number], "presentation">;
const key = "apple-pi-catch-up";
const position = z.tuple([z.int().nonnegative().max(8640000000000000), z.int().nonnegative()]);
type Position = z.infer<typeof position>;
const snapshot = () => localStorage.getItem(personalKey(key));
const current = () => decodePreference<Position>(snapshot(), position, [0, 0]);
const after = (row: Row, [at, id]: Position) =>
  Date.parse(row.ended_at) > at || (Date.parse(row.ended_at) === at && row.run_id > id);
function listen(update: () => void) {
  const scoped = personalKey(key);
  addEventListener(scoped, update);
  addEventListener("storage", update);
  return () => {
    removeEventListener(scoped, update);
    removeEventListener("storage", update);
  };
}
function write(value: Position) {
  savePreference(key, value);
  dispatchEvent(new Event(personalKey(key)));
}
function bookmark(row: Row) {
  const previous = current();
  if (!after(row, previous)) return;
  const next: Position = [Date.parse(row.ended_at), row.run_id];
  write(next);
  offerUndo("Reading mark saved", () => {
    if (current().join() === next.join()) write(previous);
  });
}

function Questions({ needs: local }: { needs: Need[] }) {
  const needs = useAllNeeds(local);
  const deferred = useDeferredNeeds(needs);
  const [all, setAll] = useState(false);
  if (!needs.length) return null;
  return (
    <section className="catch-questions" aria-label="Pending requests">
      <h2 className="label">
        Needs you <span className="count">{needs.length}</span>
      </h2>
      {needs.slice(0, all ? needs.length : 4).map((need) => (
        <button key={need.key} className="catch-question" onClick={need.act}>
          <span className="catch-byline">
            <b>{need.who ?? need.kind}</b>
            {deferred.has(need.key) ? <span className="catch-age">Later</span> : <When at={need.at} />}
          </span>
          <strong>{summary(need.what) || need.kind}</strong>
        </button>
      ))}
      {needs.length > 4 && (
        <button className="link" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show ${needs.length - 4} more`}
        </button>
      )}
    </section>
  );
}

const issue = (row: Row) => row.outcome === "failure" || row.outcome === "interrupted";
const record = (row: Row) => paths.trajectory(row.trajectory_id, row.entry_id ?? undefined);
const resultPath = (row: Row) => `${paths.catchUp}?result=${row.run_id}`;
function byline(row: Row) {
  if (row.outcome === "suspended") return "Reply";
  return row.outcome[0]!.toUpperCase() + row.outcome.slice(1);
}
// The list is text only. Keep link labels, not destinations, fenced source or
// Markdown controls. Never mount authored components until the reader asks.
function summary(text: string) {
  return text
    .slice(0, 480)
    .split(/```|~~~/, 1)[0]!
    .replace(/!?\[([^\]\n]*)\]\([^\n)]*(?:\)|$)/g, "$1")
    .replace(/^\s*(?:#{1,6}|>|[-*+])\s+/gm, "")
    .replace(/\*\*|`|~~/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
function preview(row: Row) {
  return summary(row.body) || (row.body.includes("```view") ? "View in reply" : `Run ${row.run_id}`);
}
function Byline({ state, row }: { state: api.HostState; row: Row }) {
  return (
    <>
      <Mark state={state} name={row.agent} id={row.trajectory_id} size="sm" />
      <b>{row.agent}</b>
      {row.outcome !== "suspended" && <span className={issue(row) ? "fail-fact" : ""}>{byline(row)}</span>}
      {row.task_id !== null && <span>Task {row.task_id}</span>}
      {row.surprises > 0 && <span className="attn-fact">{row.surprises} unexpected</span>}
    </>
  );
}

type Collection = ReturnType<typeof useCollection>;
function useCollection() {
  const { pick, focusComposer } = useContext(Workspace);
  const [selecting, setSelecting] = useState(false);
  const [items, setItems] = useState(new Map<number, string>());
  function toggle(row: Row) {
    const next = new Map(items);
    if (!next.delete(row.run_id) && row.entry_id) next.set(row.run_id, `entry:${row.trajectory_id}/${row.entry_id}`);
    setItems(next);
  }
  function attach() {
    if (![...items.values()].every((ref) => pick(ref) !== false)) return;
    setItems(new Map());
    setSelecting(false);
    focusComposer?.();
  }
  return {
    items,
    toggle,
    attach,
    selecting,
    select: () => setSelecting(true),
    clear: () => {
      setItems(new Map());
      setSelecting(false);
    },
  };
}
function ResultRow({
  state,
  row,
  collection,
}: {
  state: api.HostState;
  row: api.WorkPage["rows"][number];
  collection: Collection;
}) {
  const [show, setShow] = useState(false);
  return (
    <article className="catch-row" data-selected={collection.items.has(row.run_id)}>
      {collection.selecting && row.entry_id && (
        <input
          type="checkbox"
          checked={collection.items.has(row.run_id)}
          aria-label={`Collect entry from run ${row.run_id}`}
          onChange={() => collection.toggle(row)}
        />
      )}
      <div className="catch-byline">
        <Byline state={state} row={row} />
        {!!row.presentation && (
          <button className="catch-view" aria-expanded={show} onClick={() => setShow(!show)}>
            {show ? "Collapse" : "Show view"}
          </button>
        )}
        <button
          className="catch-split"
          title="Open beside"
          onClick={() => openSplit(resultPath(row))}
          aria-label={`Open run ${row.run_id} beside`}
        >
          <SplitGlyph />
        </button>
        <When at={row.ended_at} />
      </div>
      <button
        className="catch-open"
        onClick={(event) => (event.shiftKey ? openSplit(resultPath(row)) : setParam("result", String(row.run_id)))}
      >
        {show ? (
          "Open result"
        ) : (
          <span className="catch-preview" data-host={!row.authored}>
            {preview(row)}
          </span>
        )}
      </button>
      {show && <Expanded state={state} id={row.run_id} />}
    </article>
  );
}

function WakeMessages({ row }: { row: api.WorkResult }) {
  if (!row.asks.length) return null;
  return (
    <section className="catch-asks" aria-label="Human wake messages">
      {row.asks.map((ask) => (
        <button key={ask.id} className="catch-question" onClick={() => setParam("panel", `work:${ask.id}`)}>
          <span className="catch-byline">
            <b>{ask.author ?? "human"} · wake</b>
            <span className="link">Follow work →</span>
          </span>
          <strong>{summary(ask.body) || `Message ${ask.id}`}</strong>
        </button>
      ))}
    </section>
  );
}
function ResultActions({ row }: { row: api.WorkResult }) {
  const { pick, focusComposer } = useContext(Workspace);
  const ref = row.entry_id ? `entry:${row.trajectory_id}/${row.entry_id}` : null;
  return (
    <div className="catch-actions">
      <button className="btn small" onClick={() => openSplit(record(row))}>
        Inspect work
      </button>
      {row.task_id !== null && (
        <button className="btn small" onClick={() => go(paths.task(row.task_id!))}>
          Open task
        </button>
      )}
      {ref && (
        <>
          <button
            className="btn small"
            onClick={() => {
              if (pick(ref) !== false) focusComposer?.();
            }}
          >
            Attach entry
          </button>
          <AnnotationButton reference={ref} label={`run ${row.run_id} · ${row.agent}`} />
        </>
      )}
    </div>
  );
}
function ResultEvidence({ row }: { row: api.WorkResult }) {
  return (
    <>
      {row.refs.length > 0 && (
        <div className="catch-actions">
          {row.refs.map((ref, i) => (
            <RefChip key={i} value={ref} />
          ))}
        </div>
      )}
      {row.result !== "null" && (
        <details className="catch-data">
          <summary>Structured result</summary>
          <pre>{JSON.stringify(JSON.parse(row.result), null, 2)}</pre>
        </details>
      )}
      {row.unexpected.length > 0 && (
        <section className="catch-unexpected">
          <h2 className="label">Unexpected command outcomes</h2>
          {row.unexpected.map((cmd) => (
            <button
              className="link"
              key={cmd.id}
              onClick={() => openSplit(paths.trajectory(row.trajectory_id, cmd.fork_entry_id ?? undefined))}
            >
              Command {cmd.id} · expected {cmd.expect} · {cmd.exit_code === null ? cmd.state : `exit ${cmd.exit_code}`}{" "}
              ↗
            </button>
          ))}
          {row.surprises > row.unexpected.length && (
            <p>
              First {row.unexpected.length} of {row.surprises}
            </p>
          )}
        </section>
      )}
    </>
  );
}
// Exit/yield text and archived replies still get their presentation. They have no
// active, verifiable reply address for a draft, proposal or choice.
function ReadOnlyView({ text, n }: { text: string; n: number }) {
  return (
    <>
      <p className="catch-meta">Read-only view</p>
      <div inert>
        <InlineView text={text} n={n} said={null} />
      </div>
    </>
  );
}
function Presentation({ row, state }: { row: api.WorkResult; state: api.HostState }) {
  if (!row.authored) return <pre className="catch-host">{row.body}</pre>;
  const active = state.trajectories.some((t) => t.id === row.trajectory_id && t.name === row.agent);
  if (safeViews) return <Words text={row.body} />;
  if (active && row.replyEntry)
    return <Words text={row.body} said={{ agent: row.agent, ref: `entry:${row.agent}/${row.replyEntry}` }} />;
  return (
    <InlineRenderer.Provider value={ReadOnlyView}>
      <Words text={row.body} />
    </InlineRenderer.Provider>
  );
}
function useResult(id: number) {
  const [row, setRow] = useState<api.WorkResult>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api.workReturn(id).then(
      (r) => {
        if (active) setRow(r);
      },
      (e) => {
        if (active) setError(String(e));
      },
    );
    return () => {
      active = false;
    };
  }, [id]);
  return { row, error };
}
function Expanded({ id, state }: { id: number; state: api.HostState }) {
  const { row, error } = useResult(id);
  return (
    <section className="catch-expanded" aria-label={`Presentation for run ${id}`}>
      {error ? (
        <p role="alert">{error}</p>
      ) : row ? (
        <Presentation row={row} state={state} />
      ) : (
        <p role="status">Loading view…</p>
      )}
    </section>
  );
}
function Result({ state, id }: { state: api.HostState; id: number }) {
  const { row, error } = useResult(id);
  return (
    <section className="catch-up">
      <header className="catch-head">
        <button className="link" onClick={() => setParam("result", null)}>
          ← Catch up
        </button>
        <h1>Run {id}</h1>
        {row && (
          <button className="btn small" onClick={() => go(record(row))}>
            Open record
          </button>
        )}
      </header>
      <div className="catch-scroll">
        <article className="catch-reading">
          {error ? (
            <p role="alert">{error}</p>
          ) : !row ? (
            <p>Loading result…</p>
          ) : (
            <>
              <div className="catch-byline">
                <Byline state={state} row={row} />
                <When at={row.ended_at} />
              </div>
              <p className="catch-meta">
                {fullTime(row.ended_at)} · {elapsed(row.started_at, Date.parse(row.ended_at))} elapsed{" "}
                {row.usd !== null && ` · ${dollars(row.usd)} recorded`} · {row.commands}{" "}
                {row.commands === 1 ? "command" : "commands"}
              </p>
              <Presentation row={row} state={state} />
              <ResultActions row={row} />
              <WakeMessages row={row} />
              <ResultEvidence row={row} />
            </>
          )}
        </article>
      </div>
    </section>
  );
}

function useReturns(state: api.HostState, detail: boolean) {
  const [page, setPage] = useState<api.WorkPage>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState("");
  // Freeze the reading order. A returning worker must not move a row under the pointer.
  const signal = state.trajectories.map((t) => t.last_completion?.runId ?? "").join(",");
  async function read(before?: number) {
    setBusy(true);
    setError("");
    try {
      const next = await api.workReturns(before);
      if (!before) setLoaded(signal);
      setPage((old) => (before && old ? { rows: [...old.rows, ...next.rows], more: next.more } : next));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!detail && !page && !busy && !error) void read();
  }, [detail]);
  return { page, busy, error, read, changed: page && loaded !== signal };
}
function resultsTitle(history: boolean, mark: Position) {
  if (history) return "History";
  return mark[0] ? "Since your mark" : "Recent results";
}
function ReadingControls({
  mark,
  history,
  exceptions,
  first,
  collection,
  toggleHistory,
  toggleExceptions,
}: {
  mark: Position;
  history: boolean;
  exceptions: boolean;
  first: Row | undefined;
  collection: Collection;
  toggleHistory: () => void;
  toggleExceptions: () => void;
}) {
  return (
    <>
      <div className="catch-controls">
        <h2 className="label">{resultsTitle(history, mark)}</h2>
        {first && !collection.selecting && (
          <button className="link" onClick={collection.select}>
            Select
          </button>
        )}
        <button className="btn small" aria-pressed={exceptions} onClick={toggleExceptions}>
          Exceptions
        </button>
        {mark[0] > 0 && (
          <button className="btn small" aria-pressed={history} onClick={toggleHistory}>
            History
          </button>
        )}
        {first && after(first, mark) && !exceptions && !history && (
          <button
            className="btn small"
            title={`Start next time after ${fullTime(first.ended_at)}. Leaves conversations unread.`}
            onClick={() => bookmark(first)}
          >
            Caught up
          </button>
        )}
      </div>
      {mark[0] > 0 && <p className="catch-meta">Reading mark · {fullTime(new Date(mark[0]).toISOString())}</p>}
    </>
  );
}
function CollectionActions({ collection }: { collection: Collection }) {
  return collection.selecting ? (
    <div className="catch-collection">
      <button className="btn primary small" disabled={!collection.items.size} onClick={collection.attach}>
        Attach {collection.items.size} {collection.items.size === 1 ? "entry" : "entries"} to draft
      </button>
      <button className="link" onClick={collection.clear}>
        Cancel
      </button>
    </div>
  ) : null;
}
function resultId() {
  const id = Number(new URLSearchParams(location.search).get("result"));
  return Number.isSafeInteger(id) && id > 0 ? id : 0;
}
export function CatchUp({ state, needs }: { state: api.HostState; needs: Need[] }) {
  const id = resultId();
  const detail = Boolean(id);
  const { page, busy, error, read, changed } = useReturns(state, detail);
  const collection = useCollection();
  const scroll = useRef<HTMLDivElement>(null);
  const top = useRef(0);
  useLayoutEffect(() => {
    if (!detail) scroll.current?.scrollTo(0, top.current);
  }, [detail]);
  const mark = decodePreference<Position>(useSyncExternalStore(listen, snapshot), position, [0, 0]);
  const [history, setHistory] = useState(false);
  const [exceptions, setExceptions] = useState(false);
  const { rows, first, visible, older } = readingRows(page, mark, history, exceptions);
  const working = primaryAgents(state).filter((t) => t.state === "running");
  if (detail) return <Result key={id} id={id} state={state} />;
  return (
    <section className="catch-up">
      <header className="catch-head">
        <h1>Catch up</h1>
        {working.length > 0 && (
          <button className="link" onClick={() => go(paths.floor)}>
            {working.length} working
          </button>
        )}
        <button className={`btn small${changed ? " primary" : ""}`} disabled={busy} onClick={() => void read()}>
          {changed ? "Refresh activity" : "Refresh"}
        </button>
      </header>
      <CollectionActions collection={collection} />
      <div
        className="catch-scroll"
        ref={scroll}
        onScroll={(event) => {
          top.current = event.currentTarget.scrollTop;
        }}
      >
        <div className="catch-reading">
          <Questions needs={needs} />
          <section aria-label="Results">
            <ReadingControls
              collection={collection}
              mark={mark}
              history={history}
              exceptions={exceptions}
              first={first}
              toggleHistory={() => setHistory(!history)}
              toggleExceptions={() => setExceptions(!exceptions)}
            />
            {error && <p role="alert">{error}</p>}
            {visible.map((row) => (
              <ResultRow collection={collection} state={state} key={row.run_id} row={row} />
            ))}
            <ListFooter
              empty={!visible.length}
              busy={busy}
              error={error}
              exceptions={exceptions}
              marked={!!mark[0] && !history}
              older={older}
              next={() => void read(rows.at(-1)?.run_id)}
            />
          </section>
        </div>
      </div>
    </section>
  );
}
function ListFooter({
  empty,
  busy,
  error,
  exceptions,
  marked,
  older,
  next,
}: {
  empty: boolean;
  busy: boolean;
  error: string;
  exceptions: boolean;
  marked: boolean;
  older: boolean;
  next: () => void;
}) {
  if (busy) return <p role="status">Loading results…</p>;
  return (
    <>
      {empty && !error && (
        <p className="empty">
          {exceptions
            ? "No exceptions in loaded results."
            : marked
              ? "Nothing new since your mark."
              : "No results yet."}
        </p>
      )}
      {older && (
        <button className="btn small" onClick={next}>
          Older results ↓
        </button>
      )}
    </>
  );
}

function readingRows(page: api.WorkPage | undefined, mark: Position, history: boolean, exceptions: boolean) {
  const rows = page?.rows ?? [];
  const first = rows[0];
  const latest = rows.filter((row) => after(row, mark));
  const pool = history ? rows : latest;
  const visible = exceptions ? pool.filter((row) => issue(row) || row.surprises > 0) : pool;
  return { rows, first, visible, older: page?.more === true && pool.length === rows.length };
}
