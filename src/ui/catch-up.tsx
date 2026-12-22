import { createPortal } from "react-dom";
import { summary } from "./reply-summary.ts";
import { useCallback, useContext, useEffect, useLayoutEffect, createContext, useRef, useState } from "react";
import { watchReading } from "./feed-edition.ts";
import { legacyCutoff, markRead, CatchUpSummary } from "./catch-up-mark.ts";
import * as api from "./api.ts";
import { type Need, useDeferredNeeds } from "./attention.ts";
import { useAllNeeds } from "./network-needs.ts";
import { QuickReply } from "./notification-reply.tsx";
import { Byline, Details, Presentation, type Preview, record, resultPath, preview } from "./catch-result.tsx";
import { CatchFeed, CatchUnavailable, ReplyListError } from "./catch-feed.tsx";
import { navigationKey, moveRows } from "./catch-register.tsx";
import { go, openSplit, paths, setParam } from "./route.ts";
import { When } from "./time.tsx";
import "./catch-up.css";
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
        <button className="link" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show ${needs.length - 4} more`}
        </button>
      )}
    </section>
  );
}

function ResultRow({ state, row, open }: { state: api.HostState; row: Preview; open: (row: Preview) => void }) {
  return (
    <article className="catch-row" data-unread={!!row.unread}>
      <button
        className="catch-open"
        data-run={row.run_id}
        onClick={(event) => {
          if (event.shiftKey) openSplit(resultPath(row));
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
        if (row?.run_id !== id) {
          setResult({ id, error: "The returned reply doesn’t match the requested run." });
          return;
        }
        setResult({ id, row });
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
      <button className="catch-back" autoFocus={!!close} onClick={back}>
        ← {close ? "Notifications" : "Catch up"}
      </button>
      {row && (
        <>
          {close && (
            <button
              className="link"
              onClick={() => {
                close();
                // Expanding the very same URL doesn’t reinitialize DraftDock.
                if (document.querySelector('.main[data-place="catchUp"] > form.composer:not([hidden])'))
                  dispatchEvent(new Event("toggle-draft"));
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
function ReaderBody({ state, row }: { state: api.HostState; row: api.WorkResult }) {
  const sight = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!row.notification) return;
    return watchReading(sight.current!, row.run_id, () => setError(""), setError);
  }, [row]);
  return (
    <>
      {error && <p role="alert">{error}</p>}
      <div className="feed-body">
        <div ref={sight} aria-hidden="true" className="feed-sight" />
        <Presentation row={row} state={state} />
      </div>
    </>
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
  const reply = row && <QuickReply key={row.run_id} row={row} active={active} />;
  return (
    <>
      <ReaderHeader back={back} row={row} close={close} />
      <div className="catch-scroll" role="region" aria-label="Reply" tabIndex={0}>
        <article className="catch-reading">
          {result?.error && <CatchUnavailable title="Reply unavailable" error={result.error} />}
          {!result && <p role="status">Loading reply…</p>}
          {row && (
            <>
              <div className="catch-byline">
                <Byline state={state} row={row} />
              </div>
              <ReaderBody row={row} state={state} />
              {!close && <Details row={row} />}
            </>
          )}
        </article>
      </div>
      {close ? (
        reply
      ) : (
        <div className="catch-dock" data-run={row?.run_id}>
          {reply}
        </div>
      )}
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
  const snapshot = useContext(CatchUpSummary)?.snapshot;
  const [page, setPage] = useState<api.WorkPage & { count?: number | undefined }>({ rows: [], more: false });
  const [busy, setBusy] = useState(true);
  const [failure, setFailure] = useState<{ error: string; before: number | undefined }>();
  const request = useRef(0);
  const read = useCallback(
    async (before?: number) => {
      const token = ++request.current;
      setBusy(true);
      setFailure(undefined);
      try {
        const next = await api.workReturns(before, ...legacyCutoff());
        if (request.current === token)
          setPage((old) => ({
            rows: before ? [...old.rows, ...next.rows] : next.rows,
            more: next.more,
            count: snapshot?.count,
          }));
      } catch (e) {
        if (request.current === token) setFailure({ error: String(e), before });
      } finally {
        if (request.current === token) setBusy(false);
      }
    },
    [snapshot],
  );
  useLayoutEffect(() => {
    void read();
  }, [read]);
  const { rows } = page;
  const recent = rows.filter((row) => row.unread);
  const missing = page.count !== undefined && page.count > recent.length;
  const last = page.more ? rows.at(-1)?.run_id : undefined;
  const { olderUnread, loadUnread, olderError, fetching } = useMoreUnread(page, missing);
  const unread = [...recent, ...(olderUnread?.rows ?? [])];
  return {
    rows,
    unread,
    olderUnread,
    busy,
    error: failure?.error,
    retry: () => void read(failure?.before),
    last,
    read,
    loadUnread,
    olderError,
    fetching,
    loading: busy && !rows.length,
  };
}
function useMoreUnread(page: api.WorkPage, missing: boolean) {
  const [olderUnread, setOlderUnread] = useState<api.WorkPage>();
  const [olderError, setOlderError] = useState<{ message: string; before: number }>();
  const [fetching, setFetching] = useState(false);
  const extra = useRef(0);
  const loadUnread = useCallback(async (before: number) => {
    const token = ++extra.current;
    setFetching(true);
    setOlderError(undefined);
    try {
      const next = await api.workReturns(before, ...legacyCutoff(), true);
      if (token === extra.current)
        setOlderUnread((old) => (old ? { rows: [...old.rows, ...next.rows], more: next.more } : next));
    } catch (e) {
      if (token === extra.current) setOlderError({ message: String(e), before });
    } finally {
      if (token === extra.current) setFetching(false);
    }
  }, []);
  useLayoutEffect(() => {
    setOlderUnread(undefined);
    setOlderError(undefined);
    setFetching(false);
    const last = page.more && page.rows.at(-1)?.run_id;
    if (last && missing) void loadUnread(last);
    return () => {
      extra.current++;
    };
  }, [page, missing, loadUnread]);
  return { olderUnread, loadUnread, olderError, fetching };
}
function ReadAll({ first }: { first: Preview | undefined }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const info = useContext(CatchUpSummary);
  if (!first || !info?.count || first.run_id !== info.latest) return null;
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
      {error && <span role="alert">Couldn’t mark all as read: {error}</span>}
    </>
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
      {feed.olderUnread?.more && !feed.olderError && (
        <button
          className="link"
          disabled={feed.fetching || feed.busy}
          onClick={() => void feed.loadUnread(last.run_id)}
        >
          More unread ↓
        </button>
      )}
    </section>
  );
}
function InboxStatus({ feed, waiting }: { feed: ReturnType<typeof useReturns>; waiting: boolean }) {
  const info = useContext(CatchUpSummary);
  if (!info) return <p role="status">Unread count unavailable while disconnected.</p>;
  if (info.error) return <CatchUnavailable title="Unread count unavailable" error={info.error} retry={info.retry} />;
  if (info.count === undefined) return <p role="status">Checking for unread replies…</p>;
  if (feed.unread.length || waiting || feed.busy || feed.error || feed.olderError) return null;
  return (
    <p className="catch-clear" role="status">
      {info.count === 0 ? "No unread replies" : `${info.count} unread`}
    </p>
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
  const { rows, busy, error, last, read, olderError } = feed;
  const unread = feed.unread;
  const earlier = rows.filter((row) => !row.unread);
  return (
    <>
      {error && <ReplyListError rows={rows} error={error} retry={feed.retry} />}
      {error && !!rows.length && (
        <p className="catch-meta">Showing the last loaded replies. Read status may be out of date.</p>
      )}
      <InboxStatus feed={feed} waiting={waiting} />
      <Unread rows={unread} feed={feed} render={render} />
      {olderError && (
        <CatchUnavailable
          title="Older unread replies unavailable"
          error={olderError.message}
          retry={() => void feed.loadUnread(olderError.before)}
        />
      )}
      {feed.fetching && <p role="status">Loading older unread replies…</p>}
      {!!earlier.length && (
        <section>
          <h2 className="label">Earlier</h2>
          {earlier.map(render)}
        </section>
      )}
      {feed.loading && <p role="status">Loading replies…</p>}
      {last && !error && (
        <button className="link" disabled={busy} onClick={() => void read(last)}>
          Older replies ↓
        </button>
      )}
    </>
  );
}
function moveInInbox(event: React.KeyboardEvent<HTMLDivElement>) {
  if (!navigationKey(event)) return;
  const { target, currentTarget } = event;
  if (currentTarget.querySelector(".catch-back") || !(target instanceof HTMLElement)) return;
  if (target !== currentTarget && !target.matches(".catch-scroll, .catch-question, .catch-open")) return;
  moveRows(event, ".catch-question, .catch-open");
}
function Notifications({ state, needs, close }: { state: api.HostState; needs: Need[]; close: () => void }) {
  const feed = useReturns();
  const { rows } = feed;
  const [id, open] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const top = useRef(0);
  const compact = useResult(id);
  const from = useRef(0);
  useLayoutEffect(() => {
    if (id) {
      from.current = id;
      return;
    }
    const list = scroll.current;
    if (!list || !from.current) return;
    list.scrollTo(0, top.current);
    // The receipt may have moved this reply from Unread to Earlier.
    const opener = list.querySelector<HTMLButtonElement>(`.catch-open[data-run="${from.current}"]`);
    (opener ?? list).focus({ preventScroll: true });
    if (opener?.matches(":focus-visible")) opener.scrollIntoView({ block: "nearest" });
  }, [id]);
  if (id) return <Reader key={id} state={state} result={compact} close={close} back={() => open(0)} />;
  const render = (row: Preview) => <ResultRow key={row.run_id} state={state} row={row} open={() => open(row.run_id)} />;
  return (
    <>
      <header className="catch-head">
        <h1>Notifications</h1>
        <ReadAll first={feed.busy || feed.error ? undefined : rows[0]} />
      </header>
      <div
        className="catch-scroll"
        role="region"
        aria-label="Requests and replies"
        tabIndex={0}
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
      <button
        className="catch-footer"
        onClick={() => {
          close();
          go(paths.catchUp);
        }}
      >
        Open Catch up <span>↗</span>
      </button>
    </>
  );
}
export function CatchUp({ state, needs }: { state: api.HostState; needs: Need[] }) {
  const all = useAllNeeds(needs);
  const full = useContext(OpenReply);
  const id = resultId();
  return (
    <section className="catch-up">
      {id ? (
        <Reader key={id} state={state} result={full} close={undefined} back={() => setParam("result", null)} />
      ) : (
        <CatchFeed state={state} needs={all} />
      )}
    </section>
  );
}
export function NotificationBell({ state, needs }: { state: api.HostState; needs: Need[] }) {
  const info = useContext(CatchUpSummary);
  const count = info?.count;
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
  const label = info?.error
    ? "Notifications · unread count unavailable"
    : count
      ? `Notifications · ${count} unread ${count === 1 ? "reply" : "replies"}`
      : "Notifications";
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
          onKeyDown={moveInInbox}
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
