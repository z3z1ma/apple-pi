import { useCallback, useContext, useRef, useState } from "react";
import * as api from "./api.ts";
import { CatchUpSummary } from "./catch-up-mark.ts";
import { Workspace } from "./views/host.tsx";
import { Byline, Details, Presentation, type Preview, record } from "./catch-result.tsx";
import { go, openSplit, paths } from "./route.ts";
import { QuickReply } from "./notification-reply.tsx";
import { type Need } from "./attention.ts";
import { FeedNeeds } from "./feed-needs.tsx";
import { useEdition, useReading } from "./feed-edition.ts";
import { Mark } from "./marks.tsx";
import { summary } from "./reply-summary.ts";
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
    <header className="catch-head feed-head">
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
type Reading = {
  state: api.HostState;
  collection: Collection;
  seen: (id: number) => void;
  unread: (row: Preview) => boolean;
};
function Reply({ item, reading }: { item: Preview; reading: Reading }) {
  const { state, collection, seen, unread } = reading;
  const { place, row, error, retry } = useReading(item.run_id, unread(item) && !collection.selecting, seen);
  const active = state.trajectories.some((t) => t.id === item.trajectory_id);
  return (
    <article
      className="feed-reply"
      aria-label={`Reply from ${item.agent}`}
      data-selected={collection.items.has(item.run_id)}
    >
      <header className="catch-byline">
        {collection.selecting && item.entry_id && (
          <input
            type="checkbox"
            checked={collection.items.has(item.run_id)}
            aria-label={`Collect reply from ${item.agent}`}
            onChange={() => collection.toggle(item)}
          />
        )}
        <Byline state={state} row={item} />
        {unread(item) && <span className="catch-dot" role="img" aria-label="Unread" />}
        <button className="link" onClick={(e) => (e.shiftKey ? openSplit(record(item)) : go(record(item)))}>
          Open chat ↗
        </button>
      </header>
      <div className="feed-body">
        <div ref={place} aria-hidden="true" className="feed-sight" />
        {row ? (
          <Presentation row={row} state={state} />
        ) : (
          <p className="catch-meta" role="status">
            {error ? (
              <>
                {error}{" "}
                <button className="link" onClick={retry}>
                  Try again
                </button>
              </>
            ) : (
              "Loading reply…"
            )}
          </p>
        )}
      </div>
      {row && (
        <>
          {active && <QuickReply row={row} />}
          <Details row={row} />
        </>
      )}
    </article>
  );
}

type Thread = { key: string; head: Preview; past: Preview[] };
function threads(rows: Preview[]) {
  const groups = Map.groupBy(rows, (r) => `${r.trajectory_id}:${r.task_id}`);
  return Array.from(groups, ([key, items]) => ({ key, head: items[0]!, past: items.slice(1) }));
}
function sections(rows: Preview[]) {
  const { fresh = [], earlier = [] } = Object.groupBy(threads(rows), (g) =>
    g.head.unread || g.past.some((r) => r.unread) ? "fresh" : "earlier",
  );
  return { fresh, earlier };
}
function Topic({ state, head }: { state: api.HostState; head: Preview }) {
  const task = state.tasks.find((t) => t.id === head.task_id);
  return task ? (
    <button className="link feed-topic" onClick={() => go(paths.task(task.id))}>
      {task.title}
    </button>
  ) : null;
}
function Conversation({ thread, reading }: { thread: Thread; reading: Reading }) {
  const { head, past } = thread;
  const [expanded, setExpanded] = useState(false);
  const pending = past.filter(reading.unread).length;
  return (
    <section className="feed-thread" id={`thread-${head.run_id}`} tabIndex={-1}>
      <Topic state={reading.state} head={head} />
      <Reply key={head.run_id} item={head} reading={reading} />
      {!!past.length && (
        <details className="feed-history" onToggle={(event) => setExpanded(event.currentTarget.open)}>
          <summary>
            {past.length} earlier {past.length === 1 ? "reply" : "replies"}
            {pending > 0 && ` · ${pending} unread`}
          </summary>
          {expanded && past.map((item) => <Reply key={item.run_id} item={item} reading={reading} />)}
        </details>
      )}
    </section>
  );
}
function jump(id: string) {
  const el = document.getElementById(id);
  el?.focus({ preventScroll: true });
  el?.scrollIntoView({ block: "start" });
}
function topic(state: api.HostState, head: Preview) {
  return state.tasks.find((t) => t.id === head.task_id)?.title ?? summary(head.body.split("\n", 1)[0]!);
}
function Index({ groups, reading, needs }: { groups: Thread[]; reading: Reading; needs: Need[] }) {
  if (groups.length < 2) return null;
  return (
    <nav className="feed-index" aria-label="Jump to conversation">
      <h2 className="label">In this feed</h2>
      {!!needs.length && (
        <button onClick={() => jump("feed-questions")}>
          <span className="feed-wait" /> Needs you <span className="count">{needs.length}</span>
        </button>
      )}
      {groups.map(({ key, head, past }) => (
        <button key={key} onClick={() => jump(`thread-${head.run_id}`)}>
          <Mark state={reading.state} id={head.trajectory_id} name={head.agent} size="xs" />
          <span className="feed-jump">
            {head.agent}
            <span>{topic(reading.state, head)}</span>
          </span>
          {(reading.unread(head) || past.some(reading.unread)) && <span className="catch-dot" aria-label="Unread" />}
        </button>
      ))}
    </nav>
  );
}
function Footer({ feed }: { feed: ReturnType<typeof useEdition> }) {
  if (feed.error)
    return (
      <p role="alert">
        {feed.error}{" "}
        <button className="link" onClick={feed.next}>
          Try again
        </button>
      </p>
    );
  if (feed.busy) return <p role="status">Loading replies…</p>;
  return feed.more ? (
    <button className="link" onClick={feed.next}>
      {feed.unread ? "More unread" : "Older replies"} ↓
    </button>
  ) : null;
}
export function CatchFeed({ state, needs }: { state: api.HostState; needs: Need[] }) {
  const feed = useEdition();
  const info = useContext(CatchUpSummary);
  const collection = useCollection();
  const scroll = useRef<HTMLDivElement>(null);
  const [read, setRead] = useState(new Set<number>());
  const seen = useCallback((id: number) => setRead((old) => new Set(old).add(id)), []);
  const unread = (row: Preview) => !!row.unread && info?.count !== 0 && !read.has(row.run_id);
  const reading = { state, collection, seen, unread };
  const { fresh, earlier } = sections(feed.rows);
  const render = (thread: Thread) => <Conversation key={thread.key} thread={thread} reading={reading} />;
  return (
    <>
      <ListHeader collection={collection} rows={feed.rows}>
        {info?.latest && info.latest !== feed.rows[0]?.run_id && !feed.busy ? (
          <button
            className="btn small"
            onClick={() => {
              feed.refresh();
              scroll.current?.scrollTo(0, 0);
            }}
          >
            ↑ New replies
          </button>
        ) : (
          <Progress count={info?.count} waiting={!!needs.length} />
        )}
      </ListHeader>
      <div className="catch-scroll feed-scroll" ref={scroll} tabIndex={0}>
        <div className="feed-layout">
          <div className="feed-column">
            <div id="feed-questions" tabIndex={-1}>
              <FeedNeeds needs={needs} state={state} />
            </div>
            {!!fresh.length && <h2 className="label">New replies</h2>}
            {fresh.map(render)}
            {!!earlier.length && <h2 className="label">Earlier</h2>}
            {earlier.map(render)}
            <Footer feed={feed} />
          </div>
          <Index groups={[...fresh, ...earlier]} reading={reading} needs={needs} />
        </div>
      </div>
    </>
  );
}
function Progress({ count, waiting }: { count: number | undefined; waiting: boolean }) {
  if (count === undefined || (!count && waiting)) return null;
  return (
    <span className="count" role="status">
      {count ? `${count} unread` : "You’re all caught up"}
    </span>
  );
}
