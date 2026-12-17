import { createPortal } from "react-dom";
import { summary } from "./reply-summary.ts";
import { useCallback, useContext, useEffect, useLayoutEffect, createContext, useRef, useState } from "react";
import { legacyCutoff, markRead, CatchUpSummary } from "./catch-up-mark.ts";
import * as api from "./api.ts";
import { type Need, useDeferredNeeds } from "./attention.ts";
import { useAllNeeds } from "./network-needs.ts";
import { QuickReply } from "./notification-reply.tsx";
import { dollars, elapsed } from "./facts.ts";
import { Mark } from "./marks.tsx";
import { go, openSplit, paths, setParam } from "./route.ts";
import { fullTime, When } from "./time.tsx";
import { AnnotationButton } from "./annotations.tsx";
import { InlineRenderer } from "./render-context.ts";
import { InlineView } from "./instruments.tsx";
import { safeViews } from "./views/safe.tsx";
import { Workspace } from "./views/host.tsx";
import { Words, RefChip } from "./words.tsx";
import "./catch-up.css";

type Row = Omit<api.WorkPage["rows"][number], "presentation" | "unread">;
function Questions({ needs, close }: { needs: Need[]; close?: (() => void) | undefined }) {
  const deferred = useDeferredNeeds(needs);
  const [all, setAll] = useState(false);
  if (!needs.length) return null;
  return (
    <section className="catch-questions" aria-label="Pending requests">
      <h2 className="label">
        Needs you <span className="count">{needs.length}</span>
      </h2>
      {needs.slice(0, all ? needs.length : 4).map((need) => (
        <button
          key={need.key}
          className="catch-question"
          onClick={() => {
            close?.();
            need.act();
          }}
        >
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
function preview(row: Row) {
  return summary(row.body) || (row.body.includes("```view") ? "View in reply" : "Open reply");
}
function Byline({ state, row }: { state: api.HostState; row: Row }) {
  return (
    <>
      <Mark state={state} name={row.agent} id={row.trajectory_id} size="sm" />
      <b>{row.agent}</b>
      {issue(row) && <span className="fail-fact">{row.outcome === "failure" ? "Failed" : "Interrupted"}</span>}
      <When at={row.ended_at} />
    </>
  );
}

type Collection = ReturnType<typeof useCollection>;
function useCollection() {
  const { pick, focusComposer } = useContext(Workspace);
  const [selecting, setSelecting] = useState(false);
  const [items, setItems] = useState(new Map<number, string>());
  const toggle = useCallback((row: Row) => {
    setItems((old) => {
      const next = new Map(old);
      if (!next.delete(row.run_id) && row.entry_id) next.set(row.run_id, `entry:${row.trajectory_id}/${row.entry_id}`);
      return next;
    });
  }, []);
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
type Preview = api.WorkPage["rows"][number];
function ResultRow({
  state,
  row,
  collection,
  open,
}: {
  state: api.HostState;
  row: Preview;
  collection: Collection;
  open: (row: Preview) => void;
}) {
  const selected = collection.items.has(row.run_id);
  return (
    <article className="catch-row" data-unread={!!row.unread} data-selected={selected}>
      {collection.selecting && row.entry_id && (
        <input
          type="checkbox"
          checked={selected}
          aria-label={`Collect reply from ${row.agent}`}
          onChange={() => collection.toggle(row)}
        />
      )}
      <button
        className="catch-open"
        onClick={(event) => {
          if (collection.selecting && row.entry_id) collection.toggle(row);
          else if (event.shiftKey) openSplit(resultPath(row));
          else open(row);
        }}
      >
        <span className="catch-byline">
          <Byline state={state} row={row} />
          {!!row.unread && <span role="img" aria-label="Unread" className="catch-dot" />}
        </span>
        <span className="catch-preview" data-host={!row.authored}>
          {preview(row)}
        </span>
      </button>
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
export function useResult(id: number) {
  const [result, setResult] = useState<{ id: number; row?: api.WorkResult; error?: string }>();
  useEffect(() => {
    if (!id) {
      setResult(undefined);
      return;
    }
    let active = true;
    api.workReturn(id).then(
      (row) => {
        if (!active) return;
        setResult({ id, row });
        if (row.notification)
          void markRead(id).catch((e) => {
            if (active) setResult({ id, row, error: `Couldn't mark as read: ${String(e)}` });
          });
      },
      (e) => {
        if (active) setResult({ id, error: String(e) });
      },
    );
    return () => {
      active = false;
    };
  }, [id]);
  return result?.id === id ? result : undefined;
}
export const OpenReply = createContext<ReturnType<typeof useResult>>(undefined);
function Details({ row }: { row: api.WorkResult }) {
  return (
    <details className="catch-details">
      <summary>Details</summary>
      <p className="catch-meta">
        {fullTime(row.ended_at)} · {elapsed(row.started_at, Date.parse(row.ended_at))} elapsed
        {row.usd !== null && ` · ${dollars(row.usd)} recorded`} · {row.commands}{" "}
        {row.commands === 1 ? "command" : "commands"}
      </p>
      <ResultActions row={row} />
      <WakeMessages row={row} />
      <ResultEvidence row={row} />
    </details>
  );
}
function ReaderHeader({
  row,
  back,
  close,
}: {
  row: api.WorkResult | undefined;
  back: () => void;
  close: (() => void) | undefined;
}) {
  return (
    <header className="catch-head">
      <button className="catch-back" onClick={back}>
        ← {close ? "Notifications" : "Catch up"}
      </button>
      {row && (
        <>
          {close && (
            <button
              className="link"
              onClick={() => {
                close();
                go(resultPath(row));
              }}
            >
              Expand
            </button>
          )}
          <button
            className="btn"
            onClick={() => {
              close?.();
              go(record(row));
            }}
          >
            Open chat ↗
          </button>
        </>
      )}
    </header>
  );
}
function Reader({
  state,
  result,
  back,
  close,
}: {
  state: api.HostState;
  result: ReturnType<typeof useResult>;
  back: () => void;
  close: (() => void) | undefined;
}) {
  const row = result?.row;
  const active = state.trajectories.some((t) => t.id === row?.trajectory_id);
  return (
    <>
      <ReaderHeader back={back} row={row} close={close} />
      <div className="catch-scroll" tabIndex={0}>
        <article className="catch-reading">
          {result?.error && <p role="alert">{result.error}</p>}
          {!result && <p role="status">Loading reply…</p>}
          {row && (
            <>
              <div className="catch-byline">
                <Byline state={state} row={row} />
              </div>
              <Presentation row={row} state={state} />
              {!close && <Details row={row} />}
            </>
          )}
        </article>
      </div>
      {close && row && active && <QuickReply key={row.run_id} row={row} />}
    </>
  );
}

export function resultId() {
  const id = Number(new URLSearchParams(location.search).get("result"));
  return Number.isSafeInteger(id) && id > 0 ? id : 0;
}

// One chronological stream. Fetch older unread replies separately only when
// they would be buried behind a page of already-read conversations.
function useReturns() {
  const summary = useContext(CatchUpSummary);
  const [page, setPage] = useState<api.WorkPage>({ rows: [], more: false });
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const request = useRef(0);
  const read = useCallback(async (before?: number) => {
    const token = ++request.current;
    setBusy(true);
    setError("");
    try {
      const next = await api.workReturns(before, ...legacyCutoff());
      if (request.current === token)
        setPage((old) => (before ? { rows: [...old.rows, ...next.rows], more: next.more } : next));
    } catch (e) {
      if (request.current === token) setError(String(e));
    } finally {
      if (request.current === token) setBusy(false);
    }
  }, []);
  useEffect(() => {
    void read();
  }, [read, summary]);
  const { rows } = page;
  const recent = rows.filter((row) => row.unread);
  const missing = (summary?.count ?? 0) - recent.length;
  const last = page.more ? rows.at(-1)?.run_id : undefined;
  const { olderUnread, loadUnread } = useMoreUnread(last, missing, setError);
  const unread = [...recent, ...(olderUnread?.rows ?? [])];
  return { rows, unread, olderUnread, busy, error, last, read, loadUnread, loading: busy && !rows.length };
}
function useMoreUnread(last: number | undefined, missing: number, setError: (message: string) => void) {
  const [olderUnread, setOlderUnread] = useState<api.WorkPage & { cursor: number }>();
  const extra = useRef(0);
  const loadUnread = useCallback(
    async (before: number, append: boolean) => {
      const token = ++extra.current;
      try {
        const next = await api.workReturns(before, ...legacyCutoff(), true);
        if (token === extra.current && last)
          setOlderUnread((old) => ({
            cursor: last,
            rows: append && old ? [...old.rows, ...next.rows] : next.rows,
            more: next.more,
          }));
      } catch (e) {
        if (token === extra.current && last) setError(String(e));
      }
    },
    [last, setError],
  );
  useEffect(() => {
    setOlderUnread(undefined);
    if (last && missing > 0) void loadUnread(last, false);
    return () => {
      extra.current++;
    };
  }, [last, missing, loadUnread]);
  return { olderUnread: olderUnread?.cursor === last ? olderUnread : undefined, loadUnread };
}
function ReadAll({ first }: { first: Preview | undefined }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const count = useContext(CatchUpSummary)?.count;
  if (!first || !count) return null;
  return (
    <>
      <button
        className="link"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            await markRead(first.run_id, true);
          } catch (e) {
            setError(String(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        Mark all as read
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  );
}
function ListHeader({ compact, collection, rows }: { compact: boolean; collection: Collection; rows: Preview[] }) {
  return (
    <header className="catch-head">
      <h1>{compact ? "Notifications" : "Catch up"}</h1>
      {collection.selecting ? (
        <>
          <button className="btn primary small" disabled={!collection.items.size} onClick={collection.attach}>
            Attach {collection.items.size} to draft
          </button>
          <button className="link" onClick={collection.clear}>
            Cancel
          </button>
        </>
      ) : (
        <>
          <ReadAll first={rows[0]} />
          {!compact && rows.length > 0 && (
            <button
              className="catch-select"
              onClick={collection.select}
              title="Select replies to attach to a draft"
              aria-label="Select replies"
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M3 5l2 2 3-4M3 13l2 2 3-4M11 5h6m-6 8h6" />
              </svg>
            </button>
          )}
        </>
      )}
    </header>
  );
}
function Unread({
  rows,
  feed,
  render,
}: {
  rows: Preview[];
  feed: ReturnType<typeof useReturns>;
  render: (row: Preview) => React.ReactNode;
}) {
  const last = rows.at(-1);
  if (!last) return null;
  return (
    <section>
      <h2 className="label">Unread</h2>
      {rows.map(render)}
      {feed.olderUnread?.more && (
        <button className="link" onClick={() => void feed.loadUnread(last.run_id, true)}>
          More unread ↓
        </button>
      )}
    </section>
  );
}
function Sections({
  feed,
  waiting,
  render,
}: {
  feed: ReturnType<typeof useReturns>;
  waiting: boolean;
  render: (row: Preview) => React.ReactNode;
}) {
  const { rows, busy, error, last, read } = feed;
  const unread = feed.unread;
  const earlier = rows.filter((row) => !row.unread);
  return (
    <>
      {error && (
        <p role="alert">
          {error}{" "}
          <button className="link" onClick={() => void read()}>
            Try again
          </button>
        </p>
      )}
      <Unread rows={unread} feed={feed} render={render} />
      {!unread.length && !waiting && !busy && !error && <p className="catch-clear">You’re all caught up</p>}
      {!!earlier.length && (
        <section>
          <h2 className="label">Earlier</h2>
          {earlier.map(render)}
        </section>
      )}
      {feed.loading && <p role="status">Loading replies…</p>}
      {last && (
        <button className="link" disabled={busy} onClick={() => void read(last)}>
          Older replies ↓
        </button>
      )}
    </>
  );
}
function ReplyList({
  state,
  needs,
  close,
  id,
  open,
}: {
  state: api.HostState;
  needs: Need[];
  close?: () => void;
  id: number;
  open: (id: number) => void;
}) {
  const feed = useReturns();
  const { rows } = feed;
  const collection = useCollection();
  const scroll = useRef<HTMLDivElement>(null);
  const top = useRef(0);
  const full = useContext(OpenReply);
  const compact = useResult(close ? id : 0);
  useLayoutEffect(() => {
    if (!id) scroll.current?.scrollTo(0, top.current);
  }, [id]);
  if (id) return <Reader key={id} state={state} result={close ? compact : full} close={close} back={() => open(0)} />;
  const render = (row: Preview) => (
    <ResultRow key={row.run_id} state={state} row={row} collection={collection} open={() => open(row.run_id)} />
  );
  return (
    <>
      <ListHeader compact={!!close} collection={collection} rows={rows} />
      <div
        className="catch-scroll"
        ref={scroll}
        onScroll={(event) => {
          top.current = event.currentTarget.scrollTop;
        }}
      >
        <div className="catch-reading">
          <Questions needs={needs} close={close} />
          <Sections feed={feed} waiting={!!needs.length} render={render} />
        </div>
      </div>
      {close && (
        <button
          className="catch-footer"
          onClick={() => {
            close();
            go(paths.catchUp);
          }}
        >
          Open Catch up <span>↗</span>
        </button>
      )}
    </>
  );
}
export function CatchUp({ state, needs }: { state: api.HostState; needs: Need[] }) {
  const all = useAllNeeds(needs);
  return (
    <section className="catch-up">
      <ReplyList state={state} needs={all} id={resultId()} open={(id) => setParam("result", id ? String(id) : null)} />
    </section>
  );
}
function Notifications({ state, needs, close }: { state: api.HostState; needs: Need[]; close: () => void }) {
  const [id, open] = useState(0);
  return <ReplyList state={state} needs={needs} close={close} id={id} open={open} />;
}

export function NotificationBell({ state, needs }: { state: api.HostState; needs: Need[] }) {
  const count = useContext(CatchUpSummary)?.count;
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const close = useCallback(() => box.current?.hidePopover(), []);
  useEffect(() => {
    if (!open) return;
    box.current?.focus({ preventScroll: true });
    addEventListener("route", close);
    addEventListener("popstate", close);
    return () => {
      removeEventListener("route", close);
      removeEventListener("popstate", close);
    };
  }, [close, open]);
  const label = count ? `Notifications · ${count} unread ${count === 1 ? "reply" : "replies"}` : "Notifications";
  return (
    <>
      <button
        className="btn notification-bell"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        popoverTarget="notification-inbox"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M5 8a5 5 0 0 1 10 0c0 4 2 4 2 6H3c0-2 2-2 2-6ZM8 16.5a2.4 2.4 0 0 0 4 0M10 1.5V3" />
        </svg>
        {!!count && <b>{count > 99 ? "99+" : count}</b>}
      </button>
      {createPortal(
        <div
          popover="auto"
          role="dialog"
          aria-label="Notifications"
          id="notification-inbox"
          ref={box}
          tabIndex={-1}
          onToggle={(event) => setOpen(event.newState === "open")}
        >
          {open && (
            <section className="catch-up">
              <Notifications state={state} needs={needs} close={close} />
            </section>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}
