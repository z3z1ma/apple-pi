import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import * as api from "./api.ts";
import { CatchUpSummary } from "./catch-up-mark.ts";
import { Workspace } from "./views/host.tsx";
import { Byline, Details, Presentation, type Preview, preview, record } from "./catch-result.tsx";
import { go, openSplit, paths } from "./route.ts";
import { QuickReply } from "./notification-reply.tsx";
import { type Need } from "./attention.ts";
import { FeedNeeds } from "./feed-needs.tsx";
import { useEdition, useReading } from "./feed-edition.ts";
import { Mark } from "./marks.tsx";
import { indexOf } from "./facts.ts";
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
              Select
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
  tasks: Map<number, string>;
  seen: (id: number) => void;
  unread: (row: Preview) => boolean;
};
function Reply({ item, reading }: { item: Preview; reading: Reading }) {
  const { state, collection, seen, unread } = reading;
  const pending = unread(item);
  const { place, row, error, retry } = useReading(item.run_id, pending && !collection.selecting, seen);
  const active = indexOf(state).byId.has(item.trajectory_id);
  return (
    <article
      className="feed-reply"
      id={`feed-reply-${item.run_id}`}
      tabIndex={-1}
      aria-label={`Reply from ${item.agent}`}
      data-unread={pending}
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
        <span
          className="feed-receipt"
          title="Unread replies are marked read after they stay in view in an active window."
        >
          {pending ? "Unread" : "Read"}
        </span>
        <button className="link" onClick={(e) => (e.shiftKey ? openSplit(record(item)) : go(record(item)))}>
          Open chat ↗
        </button>
      </header>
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
function Conversation({ thread, reading }: { thread: Thread; reading: Reading }) {
  const { head, past } = thread;
  const task = head.task_id;
  const title = task === null ? undefined : reading.tasks.get(task);
  return (
    <section className="feed-thread" id={`thread-${head.run_id}`} tabIndex={-1}>
      {task !== null && title !== undefined && (
        <button className="link feed-topic" onClick={() => go(paths.task(task))}>
          {title}
        </button>
      )}
      <Reply key={head.run_id} item={head} reading={reading} />
      {!!past.length && <History thread={thread} reading={reading} />}
    </section>
  );
}
function History({ thread, reading }: { thread: Thread; reading: Reading }) {
  const { head, past } = thread;
  const [expanded, setExpanded] = useState(false);
  const pending = past.filter(reading.unread);
  return (
    <details className="feed-history" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary id={`history-${head.run_id}`}>
        {expanded ? "Hide" : "Show"} {past.length} earlier {past.length === 1 ? "reply" : "replies"}
        {pending.length > 0 && <strong> · {pending.length} unread</strong>}
        {!expanded && pending[0] && <span className="feed-fold-preview">{preview(pending[0])}</span>}
      </summary>
      {expanded && past.map((item) => <Reply key={item.run_id} item={item} reading={reading} />)}
    </details>
  );
}
const previews = new WeakMap<Preview, { text: string; lower: string }>();
function searchPreview(row: Preview) {
  const cached = previews.get(row);
  if (cached) return cached;
  const text = summary(row.body);
  const value = { text, lower: text.toLocaleLowerCase() };
  previews.set(row, value);
  return value;
}
function topic(head: Preview, tasks: Reading["tasks"]) {
  const task = head.task_id === null ? "" : `#${head.task_id}`;
  const title = (head.task_id !== null && tasks.get(head.task_id)) || summary(head.body.split("\n", 1)[0]!) || task;
  return { title, task };
}
// Search only the loaded index. Never filter, reorder or expand the reading
// surface: mounting a reply or bringing it on screen has receipt semantics.
function destination({ head, past }: Thread, tasks: Reading["tasks"], filter: string) {
  const { title, task } = topic(head, tasks);
  const id = `thread-${head.run_id}`;
  if (!filter || `${head.agent} ${title} ${task}`.toLocaleLowerCase().includes(filter)) return { id, title };
  for (const row of [head, ...past]) {
    const { text, lower } = searchPreview(row);
    const at = lower.indexOf(filter);
    if (at < 0) continue;
    const snippet = at > 24 ? `…${text.slice(at - 16)}` : text;
    if (row === head) return { id, title: snippet };
    return { id: `history-${head.run_id}`, title: `Earlier · ${snippet}`, reply: `feed-reply-${row.run_id}` };
  }
  return null;
}
function jump(id: string, reply?: string) {
  const target = reply ? document.getElementById(reply) : null;
  const el = target?.getClientRects().length ? target : document.getElementById(id);
  el?.focus({ preventScroll: true });
  el?.scrollIntoView({ block: "start" });
}
export function navigationKey(event: KeyboardEvent<HTMLElement>) {
  return (
    !event.defaultPrevented &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    !event.nativeEvent.isComposing &&
    ["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)
  );
}
export function moveRows(event: KeyboardEvent<HTMLElement>, selector: string, field?: HTMLInputElement | null) {
  const { target, currentTarget, key } = event;
  const rows = [...currentTarget.querySelectorAll<HTMLElement>(selector)];
  if (!rows.length) return;
  const index = rows.findIndex((row) => row === target);
  event.preventDefault();
  if (key === "Home" || (index < 0 && key === "ArrowDown")) return rows[0]!.focus();
  if (key === "End" || index < 0) return rows.at(-1)!.focus();
  const next = index + (key === "ArrowDown" ? 1 : -1);
  (next < 0 ? field : rows[next])?.focus();
}
function moveInIndex(event: KeyboardEvent<HTMLElement>) {
  if (!navigationKey(event)) return;
  const { target, currentTarget, key } = event;
  if (target instanceof HTMLButtonElement) return moveRows(event, "button", currentTarget.querySelector("input"));
  if (!(target instanceof HTMLInputElement) || !key.startsWith("Arrow")) return;
  const select = currentTarget.querySelector("select");
  if (select?.getClientRects().length) {
    event.preventDefault();
    if (!select.disabled) select.focus();
  } else moveRows(event, "button[data-thread]");
}
// Follow the first visible conversation, not the last jump. The index never
// scrolls itself or moves keyboard focus as the reader works through the feed.
function useLocation(scroll: RefObject<HTMLDivElement | null>, anchors: string) {
  const [current, setCurrent] = useState("");
  useEffect(() => {
    const root = scroll.current;
    if (!root || !anchors) return;
    const sections = [
      ...root.querySelectorAll(":scope > .feed-column > :is(.feed-thread, #feed-questions:not(:empty))"),
    ];
    const visible = new Set<Element>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target);
          else visible.delete(entry.target);
        }
        setCurrent(sections.find((section) => visible.has(section))?.id ?? "");
      },
      { root, rootMargin: "-16px 0px 0px" },
    );
    for (const section of sections) observer.observe(section);
    return () => observer.disconnect();
  }, [scroll, anchors]);
  return current;
}
function indexAnchors(groups: Thread[], needs: Need[]) {
  if (groups.length < 2 && !(needs.length && groups.length)) return "";
  return `${!!needs.length}:${groups.map((g) => g.head.run_id).join()}`;
}
function Index({
  groups,
  reading,
  needs,
  scroll,
}: {
  groups: Thread[];
  reading: Reading;
  needs: Need[];
  scroll: RefObject<HTMLDivElement | null>;
}) {
  const [query, setQuery] = useState("");
  const anchors = indexAnchors(groups, needs);
  const current = useLocation(scroll, anchors);
  if (!anchors) return null;
  const filter = query.trim().toLocaleLowerCase();
  const found = groups.flatMap((group) => {
    const match = destination(group, reading.tasks, filter);
    if (!match) return [];
    const earlier = group.past.filter(reading.unread);
    const unread = Number(reading.unread(group.head)) + earlier.length;
    const folded = unread > 0 && unread === earlier.length;
    const target =
      !filter && folded ? { id: `history-${group.head.run_id}`, reply: `feed-reply-${earlier[0]!.run_id}` } : {};
    const status = unread ? `${unread} unread${folded ? " earlier" : ""}` : "";
    return [{ ...match, ...target, key: group.key, head: group.head, status }];
  });
  const total = filter ? `${found.length} of ${groups.length}` : groups.length;
  return (
    <nav className="feed-index" aria-label="Jump to conversation" onKeyDown={moveInIndex}>
      <input
        type="search"
        aria-label="Find in this feed"
        title="Search loaded agents, tasks and reply previews. Enter to jump to the first match."
        placeholder="Agent, task or preview…"
        enterKeyHint="go"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
          if (event.key === "Escape" && query) {
            event.preventDefault();
            setQuery("");
          }
          if (event.key === "Enter" && found[0]) {
            event.preventDefault();
            jump(found[0].id, found[0].reply);
          }
        }}
      />
      <select
        aria-label="Jump to conversation"
        disabled={!found.length && !needs.length}
        value=""
        onChange={(event) => {
          const id = event.target.value;
          jump(id, found.find((item) => item.id === id)?.reply);
        }}
      >
        <option value="" disabled>
          {found.length ? `Jump to… · ${total}` : "No matches"}
        </option>
        {!!needs.length && <option value="feed-questions">Needs you · {needs.length}</option>}
        {found.map(({ key, head, title, id, status }) => (
          <option key={key} value={id}>
            {head.agent}
            {status ? ` · ${status}` : ""} · {title}
          </option>
        ))}
      </select>
      <div className="feed-links">
        <h2>
          Conversations{" "}
          <span className="count" role="status">
            {total}
          </span>
        </h2>
        {!!needs.length && (
          <button
            aria-current={current === "feed-questions" ? "location" : undefined}
            onClick={() => jump("feed-questions")}
          >
            <span className="feed-wait" /> Needs you <span className="count">{needs.length}</span>
          </button>
        )}
        {found.map(({ key, head, title, id, reply, status }) => (
          <button
            key={key}
            data-thread={id}
            aria-current={current === `thread-${head.run_id}` ? "location" : undefined}
            title={`${head.agent} · ${title}`}
            onClick={() => jump(id, reply)}
          >
            <Mark state={reading.state} id={head.trajectory_id} name={head.agent} size="xs" />
            <span className="feed-jump">
              {head.agent}
              {status && <strong>{status}</strong>}
              <span>{title}</span>
            </span>
          </button>
        ))}
        {!found.length && <p role="status">No matching conversations in loaded replies.</p>}
      </div>
    </nav>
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
export function CatchFeed({ state, needs }: { state: api.HostState; needs: Need[] }) {
  const feed = useEdition();
  const info = useContext(CatchUpSummary);
  const collection = useCollection();
  const scroll = useRef<HTMLDivElement>(null);
  const [read, setRead] = useState(new Set<number>());
  const seen = useCallback((id: number) => setRead((old) => new Set(old).add(id)), []);
  const unread = (row: Preview) => !!row.unread && info?.count !== 0 && !read.has(row.run_id);
  const tasks = useMemo(() => new Map(state.tasks.map((task) => [task.id, task.title])), [state.tasks]);
  const reading = { state, collection, seen, unread, tasks };
  const { fresh, earlier } = sections(feed.rows);
  const render = (thread: Thread) => <Conversation key={thread.key} thread={thread} reading={reading} />;
  return (
    <>
      <ListHeader collection={collection} rows={feed.rows}>
        {hasNewReplies(feed, info?.latest) ? (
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
          <Progress count={info?.count} waiting={!!needs.length || !!feed.error || !feed.rows.length} />
        )}
      </ListHeader>
      <div className="feed-layout">
        <Index groups={[...fresh, ...earlier]} reading={reading} needs={needs} scroll={scroll} />
        <div
          className="catch-scroll feed-scroll"
          aria-label="Requests and replies"
          role="region"
          ref={scroll}
          tabIndex={0}
        >
          <div className="feed-column">
            <div id="feed-questions" tabIndex={-1}>
              <FeedNeeds needs={needs} state={state} />
            </div>
            {!!fresh.length && <h2 className="label">Unread when loaded</h2>}
            {fresh.map(render)}
            {!!earlier.length && <h2 className="label">Earlier</h2>}
            {earlier.map(render)}
            <Footer feed={feed} />
          </div>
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
