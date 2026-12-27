import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import * as api from "./api.ts";
import { CatchUpSummary } from "./catch-up-mark.ts";
import { Workspace } from "./views/host.tsx";
import { Details, Presentation, type Preview, record } from "./catch-result.tsx";
import { go, openSplit, paths, setParam } from "./route.ts";
import { QuickReply } from "./notification-reply.tsx";
import { type Need } from "./attention.ts";
import { inFront } from "./reading-visibility.ts";
import { FeedNeeds, type RequestPlace } from "./feed-needs.tsx";
import { useEdition, useReading } from "./feed-edition.ts";
import { Mark, agentStyle } from "./marks.tsx";
import { indexOf, elapsed, dollars } from "./facts.ts";
import { summary } from "./reply-summary.ts";
import { Activity } from "./catch-activity.tsx";
import { Register, initial, matching, sameThread, type Reading, type Filter, issue } from "./catch-register.tsx";
import { fullTime } from "./time.tsx";
import { personalKey, session } from "./identity.ts";

import "./catch-feed.css";

type Collection = ReturnType<typeof useCollection>;
function useCollection() {
  const { pick, focusComposer } = useContext(Workspace);
  const [selecting, setSelecting] = useState(false);
  const [items, setItems] = useState(new Map<number, string>());
  const toggle = useCallback((row: Preview) => {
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
function ListHeader({
  collection,
  rows,
  children,
}: {
  collection: Collection;
  rows: Preview[];
  children: React.ReactNode;
}) {
  return (
    <header className="feed-head">
      <h1>Catch up</h1>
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
          {children}
          {rows.length > 0 && (
            <button
              className="btn catch-select"
              onClick={collection.select}
              title="Select replies to attach to a draft"
              aria-label="Select replies"
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M3 5l2 2 3-4M3 13l2 2 3-4M11 5h6m-6 8h6" />
              </svg>
              Select
            </button>
          )}
        </>
      )}
    </header>
  );
}
export function CatchUnavailable({ title, error, retry }: { title: string; error: string; retry?: () => void }) {
  const denied = /\b403\b|forbidden|access denied|permission denied/i.test(error);
  return (
    <div className="catch-unavailable" role="alert">
      <div>
        <strong>{title}</strong>
        {retry && (
          <button className="link" onClick={retry}>
            Try again
          </button>
        )}
      </div>
      {denied && <p>This session doesn’t have access. Check your workspace permissions.</p>}
      <details>
        <summary>Error details</summary>
        <p>{error}</p>
      </details>
    </div>
  );
}
export function ReplyListError({ rows, error, retry }: { rows: Preview[]; error: string; retry: () => void }) {
  return (
    <CatchUnavailable
      title={rows.length ? "Couldn’t update replies" : "Replies unavailable"}
      error={error}
      retry={retry}
    />
  );
}
function Footer({ feed }: { feed: ReturnType<typeof useEdition> }) {
  if (feed.error) return <ReplyListError rows={feed.rows} error={feed.error} retry={feed.next} />;
  if (feed.busy)
    return (
      <p className="catch-meta" role="status">
        Loading replies…
      </p>
    );
  if (!feed.rows.length && !feed.more)
    return (
      <p className="catch-clear" role="status">
        No replies to show
      </p>
    );
  return feed.more ? (
    <button className="link" onClick={feed.next}>
      {feed.unread ? "More unread" : "Older replies"} ↓
    </button>
  ) : null;
}
function hasNewReplies(feed: ReturnType<typeof useEdition>, latest: number | null | undefined) {
  return latest && latest !== feed.rows[0]?.run_id && !feed.busy && (!feed.error || feed.rows.length > 0);
}

// Keep just the last visit, in memory. Neither search text nor reply bodies
// belong in a URL, browser history or preferences. Back restores the edition
// (including earlier pages) instead of selecting a different unread reply.
type Edition = ReturnType<typeof useEdition>;
type Visit = {
  scope: string;
  token: string;
  pages: Edition["pages"] | undefined;
  selected: number | undefined;
  opened: boolean;
  read: Set<number>;
  filter: Filter;
  position: { top: number; offsets: Map<number, number>; requests: RequestPlace };
};
let previous: Visit | undefined;
function resume(scope: string) {
  return previous?.scope === scope && previous.token === history.state?.catchVisit ? previous : undefined;
}
function remember(visit: Omit<Visit, "token">) {
  if (location.pathname !== paths.catchUp) return;
  const token = history.state?.catchVisit ?? crypto.randomUUID();
  if (!history.state?.catchVisit) history.replaceState({ ...history.state, catchVisit: token }, "");
  previous = { ...visit, token };
}
function useVisit(needs: Need[], state: api.HostState) {
  const scope = personalKey(JSON.stringify([session()?.sessionId, state.host.id, state.cwd]));
  const [saved] = useState(() => resume(scope));
  const [position] = useState<Visit["position"]>(
    () => saved?.position ?? { top: 0, offsets: new Map(), requests: { top: 0, all: false, expanded: new Map() } },
  );
  const [selected, select] = useState<number | undefined>(() => saved?.selected ?? (needs.length ? 0 : undefined));
  const [opened, expand] = useState(saved?.opened ?? false);
  const [filter, change] = useState(saved?.filter ?? initial);
  const [read, setRead] = useState(() => saved?.read ?? new Set<number>());
  return { scope, saved, position, selected, select, opened, expand, filter, change, read, setRead };
}
// A zero summary acknowledges the entire edition through its latest finish.
// Persist that fact locally: the next new reply must not relight the old ones.
// Dispatch IDs are *not* finish order; locate the boundary in the page instead.
function readBoundary(rows: Preview[], latest: number | null, synced: number | undefined) {
  if (!latest || !rows.length) return -1;
  const match = rows.findIndex((row) => row.run_id === latest);
  return match === -1 && synced === rows[0]?.run_id ? 0 : match;
}
function useReceipts(rows: Preview[], visit: ReturnType<typeof useVisit>) {
  const info = useContext(CatchUpSummary);
  const { read, setRead } = visit;
  const seen = useCallback((id: number) => setRead((old) => new Set(old).add(id)), [setRead]);
  // Once this exact edition has caught up with the summary, a subsequent
  // unseen latest is a newer arrival. Before then, the summary may still lag.
  const [synced, setSynced] = useState<number>();
  const first = rows[0]?.run_id;
  useLayoutEffect(() => {
    if (first && info?.latest === first) setSynced(first);
  }, [first, info?.latest]);
  const through = info?.count === 0 ? readBoundary(rows, info.latest, synced) : -1;
  useLayoutEffect(() => {
    if (through < 0) return;
    const acknowledged = rows.slice(through).filter((row) => row.unread);
    if (!acknowledged.length) return;
    setRead((old) => {
      if (acknowledged.every((row) => old.has(row.run_id))) return old;
      const next = new Set(old);
      for (const row of acknowledged) next.add(row.run_id);
      return next;
    });
  }, [rows, through, setRead]);
  const unread = (row: Preview) =>
    !!row.unread && !read.has(row.run_id) && (through < 0 || rows.indexOf(row) < through);
  return { info, unread, seen };
}
function useInbox(state: api.HostState, needs: Need[]) {
  const visit = useVisit(needs, state);
  const { scope, saved, position, selected, select, opened, expand, filter, change, read } = visit;
  const feed = useEdition(saved?.pages);
  const { info, unread, seen } = useReceipts(feed.rows, visit);
  const collection = useCollection();
  const tasks = useMemo(() => new Map(state.tasks.map((t) => [t.id, t.title])), [state.tasks]);
  const visible = useMemo(() => matching(feed.rows, tasks, filter), [feed.rows, tasks, filter]);

  const current = selected ?? (feed.rows.find((r) => r.unread) ?? feed.rows[0])?.run_id;
  const item = feed.rows.find((r) => r.run_id === current);
  const root = useRef<HTMLDivElement>(null);
  const focus = useRef<"list" | "reader" | null>(null);
  const open = (id: number) => {
    if (opened && selected === id) return focusPlace(root.current!, "reader");
    select(id);
    expand(true);
    focus.current = "reader";
  };
  function back() {
    if (!opened) return focusPlace(root.current!, "list");
    expand(false);
    focus.current = "list";
  }
  const reading: Reading = { state, tasks, unread, current, open, collection };
  useLayoutEffect(() => {
    const page = root.current;
    if (!page) return;

    if (feed.rows.length || needs.length)
      remember({
        scope,
        pages: feed.rows.length ? feed.pages : undefined,
        selected: current,
        opened,
        filter,
        read,
        position,
      });
    if (focus.current) focusPlace(page, focus.current);
    focus.current = null;
  });
  useLayoutEffect(() => {
    const page = root.current;
    if (!page) return;
    if (saved) page.querySelector(".catch-lines")?.scrollTo(0, position.top);
    else page.querySelector("button[data-run][aria-current=true]")?.scrollIntoView({ block: "nearest" });
  }, [saved, position, feed.rows[0]?.run_id]);
  useLayoutEffect(() => {
    const page = root.current;
    if (!page || !saved) return;
    page.querySelector("#feed-questions")?.scrollTo(0, position.requests.top);
    if (!saved.opened || document.activeElement !== document.body || !document.hasFocus()) return;
    const reader = page.querySelector<HTMLElement>(".feed-scroll:not([hidden])");
    if (reader && inFront(reader)) reader.focus({ preventScroll: true });
  }, [saved, position]);
  function refresh() {
    feed.refresh(() => {
      position.top = 0;
      change(initial);
      select(undefined);
      expand(false);
      root.current?.querySelector(".catch-lines")?.scrollTo(0, 0);
    });
  }
  return {
    reading,
    opened,
    info,
    filter,
    feed,
    refresh,
    seen,
    visible,
    item,
    change,
    back,
    collection,
    root,
    position,
  };
}
type Inbox = ReturnType<typeof useInbox>;
function focusPlace(page: HTMLElement, mode: "list" | "reader") {
  const item = page.querySelector<HTMLButtonElement>("button[data-run][aria-current=true]");
  item?.scrollIntoView({ block: "nearest" });
  if (mode === "reader") {
    const reader = page.querySelector<HTMLElement>(".feed-scroll:not([hidden])");
    reader?.focus({ preventScroll: true });
  } else
    (item ?? page.querySelector<HTMLElement>(".catch-register input[type=search]"))?.focus({ preventScroll: true });
}
function Progress({ inbox }: { inbox: Inbox }) {
  const { info, feed, reading, refresh } = inbox;
  if (hasNewReplies(feed, info?.latest))
    return (
      <button className="btn" onClick={refresh}>
        ↑ New replies
      </button>
    );
  const count = info?.count;
  if (!count) return feed.rows.length ? <span className="catch-progress">{count === 0 ? "All read" : ""}</span> : null;
  const pending = feed.rows.filter(reading.unread);
  const target = inbox.opened ? (pending.find((row) => row.run_id !== reading.current) ?? pending[0]) : pending[0];
  if (!target) return <span className="catch-progress">{count} unread</span>;
  return (
    <button
      className="catch-next"
      title="Go to unread reply"
      onClick={() => {
        inbox.change(initial);
        reading.open(target.run_id);
      }}
    >
      <span className="catch-light" />
      {count} unread ↓
    </button>
  );
}
function SessionFacts({ item }: { item: Preview }) {
  const status = issue(item);
  return (
    <div className="catch-facts">
      <span>{elapsed(item.started_at, Date.parse(item.ended_at))} elapsed</span>
      <span>
        {item.commands} {item.commands === 1 ? "command" : "commands"}
      </span>
      {item.usd !== null && <span>{dollars(item.usd)} recorded</span>}
      {status && <strong>{status}</strong>}
    </div>
  );
}
const dateFormat = new Intl.DateTimeFormat([], { dateStyle: "medium", timeStyle: "short" });
function Origin({ reading, item }: { reading: Reading; item: Preview }) {
  const { state, unread, tasks } = reading;
  const task = item.task_id;
  return (
    <header className="catch-origin">
      <Mark state={state} name={item.agent} id={item.trajectory_id} size="lg" />
      <div>
        <h2>{item.agent}</h2>
        <div className="catch-stamp" title={fullTime(item.ended_at)}>
          {dateFormat.format(new Date(item.ended_at))}

          <span className="feed-receipt" title="Marked read after the reply stays in view in an active window.">
            {unread(item) ? "Unread" : "Read"}
          </span>
        </div>
      </div>
      {task !== null && (
        <button
          className="catch-topic"
          onClick={(event) => (event.shiftKey ? openSplit(paths.task(task)) : go(paths.task(task)))}
        >
          <span>#{task}</span>
          {tasks.get(task) ?? "Open task"} ↗
        </button>
      )}
    </header>
  );
}
function Prompt({ row }: { row: api.WorkResult }) {
  const ask = row.asks.find((input) => !input.peer);
  if (!ask) return null;
  return (
    <button
      className="catch-prompt"
      onClick={() => setParam("panel", `work:${ask.id}`)}
      title="Follow the work from this message"
    >
      <span>
        <b>{ask.author ?? "Human"}</b> {summary(ask.body) || `Message ${ask.id}`}
      </span>
      <span>Follow work ↗</span>
    </button>
  );
}
function Reply({ inbox, item }: { inbox: Inbox; item: Preview }) {
  const { reading, collection, position } = inbox;
  const { state } = reading;
  const { place, row, error, retry } = useReading(
    item.run_id,
    reading.unread(item) && !collection.selecting,
    inbox.seen,
  );
  const matches = row?.run_id === item.run_id && row.trajectory_id === item.trajectory_id;
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!row) return;
    const element = body.current!;
    element.scrollTop = position.offsets.get(item.run_id) ?? 0;
    const remember = () => {
      if (element.clientHeight) position.offsets.set(item.run_id, element.scrollTop);
    };
    element.addEventListener("scroll", remember);
    return () => {
      remember();
      element.removeEventListener("scroll", remember);
    };
  }, [position, row, item.run_id]);
  return (
    <article
      className="feed-reply"
      style={agentStyle(state, item.agent, item.trajectory_id)}
      data-unread={reading.unread(item)}
    >
      <div
        className="catch-scroll feed-scroll"
        ref={body}
        tabIndex={0}
        role="region"
        aria-label={`Reply from ${item.agent}`}
      >
        <div className="feed-column">
          <Origin reading={reading} item={item} />
          {row && <Prompt row={row} />}
          <div className="feed-body">
            <div ref={place} aria-hidden="true" className="feed-sight" />
            {row ? (
              <Presentation row={row} state={state} />
            ) : error ? (
              <CatchUnavailable title="Reply unavailable" error={error} retry={retry} />
            ) : (
              <p className="catch-meta" role="status">
                Loading reply…
              </p>
            )}
          </div>
          {row && (
            <>
              <SessionFacts item={item} />
              <Details row={row} />
            </>
          )}
        </div>
      </div>
      {matches && (
        <div className="catch-dock">
          <QuickReply row={row} active={indexOf(state).byId.has(row.trajectory_id)} />
        </div>
      )}
    </article>
  );
}
function offset(inbox: Inbox, by: number) {
  const { reading, visible } = inbox;
  const at = visible.findIndex((r) => r.run_id === reading.current);
  return visible[at + by];
}
function Steps({ inbox }: { inbox: Inbox }) {
  const { visible, reading } = inbox;
  const at = visible.findIndex((r) => r.run_id === reading.current);
  const earlier = offset(inbox, -1),
    later = offset(inbox, 1);
  return (
    <div className="catch-steps">
      <button
        title="Previous reply · ["
        aria-label="Previous reply"
        disabled={!earlier}
        onClick={() => earlier && reading.open(earlier.run_id)}
      >
        ↑
      </button>
      <span>
        {at < 0 ? "–" : at + 1} / {visible.length}
      </span>
      <button
        title="Next reply · ]"
        aria-label="Next reply"
        disabled={!later}
        onClick={() => later && reading.open(later.run_id)}
      >
        ↓
      </button>
    </div>
  );
}
function Thread({ inbox, item }: { inbox: Inbox; item: Preview }) {
  const same = inbox.feed.rows.filter((r) => sameThread(r, item));
  if (same.length < 2) return null;
  const scoped = inbox.filter.thread && sameThread(item, inbox.filter.thread);
  return (
    <button
      className="catch-thread"
      aria-label={scoped ? "All replies" : `Show thread of ${same.length} replies`}
      title={`Show loaded replies from ${item.agent} for this ${item.task_id === null ? "conversation" : "task"}`}
      aria-pressed={!!scoped}
      onClick={() => {
        inbox.change(scoped ? initial : { ...initial, thread: item });
        inbox.back();
      }}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M2 2h9v7H6l-3 2V9H2zM7 11h3l3 2v-2h1V5" />
      </svg>
      <span>{scoped ? "All replies" : `Thread · ${same.length}`}</span>
    </button>
  );
}
function ReaderBar({ inbox }: { inbox: Inbox }) {
  const { item, back } = inbox;
  return (
    <header className="catch-toolbar">
      <button className="catch-back" onClick={back}>
        ← Replies
      </button>
      {item && inbox.visible.length > 0 && <Steps inbox={inbox} />}
      {!item && inbox.visible[0] && (
        <button className="btn" onClick={() => inbox.reading.open(inbox.visible[0]!.run_id)}>
          Read first reply →
        </button>
      )}
      {item && <Thread inbox={inbox} item={item} />}
      {item && (
        <button
          className="btn"
          title="Open chat · Shift-click for split"
          onClick={(e) => (e.shiftKey ? openSplit(record(item)) : go(record(item)))}
        >
          Open chat ↗
        </button>
      )}
    </header>
  );
}
function modified(event: KeyboardEvent<HTMLElement>) {
  return (
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.nativeEvent.isComposing
  );
}
function readerKey(event: KeyboardEvent<HTMLElement>, inbox: Inbox) {
  if (modified(event)) return;
  if (!(event.target instanceof HTMLElement) || !event.target.matches(".feed-scroll, .catch-toolbar button")) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    inbox.back();
  } else if (event.key === "[" || event.key === "]") {
    const target = offset(inbox, event.key === "[" ? -1 : 1);
    event.preventDefault();
    if (target) inbox.reading.open(target.run_id);
  }
}
function Quiet({ inbox }: { inbox: Inbox }) {
  if (inbox.feed.busy) return <p role="status">Loading replies…</p>;
  if (inbox.feed.error) return null;
  return (
    <div className="catch-quiet">
      <h2>{inbox.feed.rows.length ? "No pending requests" : "No replies yet"}</h2>
      {inbox.feed.rows.length ? (
        <button className="btn" onClick={() => inbox.reading.open(inbox.feed.rows[0]!.run_id)}>
          Read latest reply →
        </button>
      ) : (
        <p>Replies to your messages will appear here.</p>
      )}
    </div>
  );
}
function Landing({ inbox }: { inbox: Inbox }) {
  const { feed } = inbox;
  return (
    <div className="catch-landing">
      <h1>Catch up</h1>
      <div>
        <svg viewBox="0 0 80 64" width="80" height="64" aria-hidden="true">
          <path d="M14 15h42v28H14z" transform="rotate(-12 35 29)" fill="var(--bg-3)" stroke="var(--line-2)" />
          <rect x="19" y="18" width="48" height="33" rx="5" fill="var(--bg-2)" stroke="var(--line-2)" />
          <path d="M27 27h32m-32 7h20m-20 7h14" stroke="var(--fg-3)" strokeWidth="2" />
          <circle cx="61" cy="47" r="11" fill="var(--cyan)" />
          <path d="m56 47 4 4 6-8" stroke="var(--bg)" strokeWidth="2" fill="none" />
        </svg>
        {feed.error ? (
          <ReplyListError rows={feed.rows} error={feed.error} retry={feed.next} />
        ) : (
          <Quiet inbox={inbox} />
        )}
        {!feed.error && !feed.busy && (
          <button className="btn" onClick={() => go(paths.home)}>
            Open Nucleus →
          </button>
        )}
      </div>
    </div>
  );
}
export function CatchFeed({ state, needs }: { state: api.HostState; needs: Need[] }) {
  const inbox = useInbox(state, needs);
  const { reading, feed, visible, item, collection } = inbox;
  if (!feed.rows.length && !needs.length && reading.current !== 0 && !hasNewReplies(feed, inbox.info?.latest))
    return <Landing inbox={inbox} />;
  return (
    <div
      className="feed-layout"
      data-open={inbox.opened}
      ref={inbox.root}
      onScrollCapture={(event) => {
        const el = event.target;
        if (el instanceof HTMLElement && el.matches(".catch-lines") && el.clientHeight)
          inbox.position.top = el.scrollTop;
      }}
    >
      <div className="catch-index">
        <ListHeader collection={collection} rows={feed.rows}>
          <Progress inbox={inbox} />
        </ListHeader>
        <Register
          activity={<Activity state={state} rows={visible} current={reading.current} read={reading.open} />}
          reading={reading}
          rows={feed.rows}
          visible={visible}
          filter={inbox.filter}
          change={inbox.change}
          needs={needs}
        >
          <Footer feed={feed} />
        </Register>
      </div>
      <div className="catch-reader" onKeyDown={(event) => readerKey(event, inbox)}>
        <ReaderBar inbox={inbox} />
        <div
          id="feed-questions"
          onScroll={({ currentTarget }) => {
            if (currentTarget.clientHeight) inbox.position.requests.top = currentTarget.scrollTop;
          }}
          hidden={!!item}
          className="catch-scroll feed-scroll"
          tabIndex={0}
          role="region"
          aria-label="Pending requests"
        >
          <div className="feed-column">
            <FeedNeeds needs={needs} state={state} place={inbox.position.requests} />
            {!needs.length && !item && <Quiet inbox={inbox} />}
          </div>
        </div>
        {item && <Reply key={item.run_id} item={item} inbox={inbox} />}
      </div>
    </div>
  );
}
