import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { clock, taskMailPage, type HostState, type TaskMessage, type TaskMailPage } from "./api.ts";
import { humanAuthor, recipientLabel } from "./identity.ts";
import { agentStyle, Mark } from "./marks.tsx";
import { Linked } from "./instruments.tsx";
import { RefChip } from "./words.tsx";
import { SentAttachments } from "./record-attachments.tsx";
import { setParam } from "./route.ts";
import { useTaskRead } from "./task-read.ts";

function audience(message: TaskMessage) {
  const groups = Object.groupBy(message.audience, (a) => a.reason);
  return Object.entries(groups)
    .map(
      ([reason, list]) =>
        `${reason === "to" ? "" : reason + " "}${list!.map((a) => `${recipientLabel(a.name)}${a.delivered ? "" : " (pending)"}`).join(", ")}`,
    )
    .join(" · ");
}

function RequestStatus({ message }: { message: TaskMessage }) {
  if (message.decision_id) return <RefChip value={`decision:${message.decision_id}`} />;
  const status = message.dismissed_at
    ? message.dismissed_by_person_id
      ? `dismissed by ${humanAuthor({ person_id: message.dismissed_by_person_id, person_name: message.dismissed_by_person_name ?? null })}`
      : "dismissed"
    : message.answered_by === null
      ? "open"
      : `answered by m${message.answered_by}`;
  return (
    <span className={status === "open" ? "request open" : "request"}>
      request to {recipientLabel(message.responder ?? "human")} · {status}
    </span>
  );
}

function MessageAuthor({ message, state }: { message: TaskMessage; state?: HostState | undefined }) {
  return (
    <p className="author">
      {message.sender ? (
        <Mark state={state} name={message.sender} size="xs" />
      ) : (
        message.kind === "message" && <span className="you-mark" aria-hidden="true" />
      )}
      <b>{message.sender ?? (message.kind === "message" ? humanAuthor(message) : "host")}</b>
      {message.audience.length > 0 && <span>→ {audience(message)}</span>}
      {(message.decision_id || message.responder) && <RequestStatus message={message} />}
      {message.answers !== null && <span>answers request m{message.answers}</span>}
    </p>
  );
}

const messageDay = (at: string) => new Date(at).toLocaleDateString([], { dateStyle: "full" });

export function Messages({
  messages,
  state,
  dated = false,
  previous,
}: {
  messages: TaskMessage[];
  state?: HostState | undefined;
  dated?: boolean;
  previous?: string | undefined;
}) {
  return (
    <div className="task-messages">
      {messages.length === 0 && <p className="empty">No messages yet</p>}
      {messages.map((message, i) => (
        <Fragment key={message.id}>
          {dated && messageDay(message.created_at) !== (i ? messageDay(messages[i - 1]!.created_at) : previous) && (
            <h3 className="task-message-day">{messageDay(message.created_at)}</h3>
          )}
          <MessageRow message={message} state={state} />
        </Fragment>
      ))}
    </div>
  );
}

function MessageTrail({ message }: { message: TaskMessage }) {
  const hasAgent = message.audience.some(({ name }) => name !== "human" && !name.startsWith("person:"));
  if (message.kind !== "message" || message.sender || !hasAgent) return null;
  return (
    <button className="link task-follow" onClick={() => setParam("panel", `work:${message.id}`)}>
      Follow work
    </button>
  );
}

function MessageRow({ message, state }: { message: TaskMessage; state: HostState | undefined }) {
  const printed = message.kind !== "message";
  return (
    <article
      id={`m${message.id}`}
      className="task-message"
      data-kind={message.kind}
      style={message.sender ? agentStyle(state, message.sender) : undefined}
    >
      <div className="mg">
        <b>m{message.id}</b>
        <time dateTime={message.created_at} title={new Date(message.created_at).toLocaleString()}>
          {clock(message.created_at)}
        </time>
        {printed && <span className="kind">{message.kind}</span>}
      </div>
      <div className="bd">
        <div className="task-message-head">
          <MessageAuthor message={message} state={state} />
          <MessageTrail message={message} />
        </div>
        {printed ? (
          <p className="host-note">{message.body}</p>
        ) : (
          <div className="said">
            <Linked
              text={message.body}
              said={message.sender ? { ref: `message:${message.id}`, agent: message.sender } : null}
            />
            {message.refs && (
              <p className="refs">
                {(JSON.parse(message.refs) as string[]).map((ref, i) => (
                  <RefChip key={i} value={ref} />
                ))}
              </p>
            )}
          </div>
        )}
        <SentAttachments ids={message.attachments} reference={`message:${message.id}`} />
      </div>
    </article>
  );
}

const pageSize = 24;
type Source = { task: number; state: HostState | undefined };
type Request = Source & { query: string };

// Older hosts ignore the cursor and return the whole thread in ascending order.
// Keep one copy for the tab, never ask for the entire thread per scroll or keystroke.
function localMatches(mail: TaskMessage[], query: string) {
  const words = query.toLowerCase();
  return mail
    .toReversed()
    .filter(
      (m) => !words || [m.sender, m.person_name, m.body, `m${m.id}`].some((v) => v?.toLowerCase().includes(words)),
    );
}
function pageAt(rows: TaskMessage[], offset: number) {
  return { rows: rows.slice(offset, offset + pageSize), more: rows.length > offset + pageSize };
}

function SearchMail({ value, change }: { value: string; change: (value: string) => void }) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <div className="mail-search" role="search" onClick={() => field.current?.focus()}>
      <svg aria-hidden="true" viewBox="0 0 20 20">
        <circle cx="8.5" cy="8.5" r="5.75" />
        <path d="m13 13 4.5 4.5" />
      </svg>
      <input
        ref={field}
        type="search"
        autoComplete="off"
        spellCheck={false}
        maxLength={512}
        value={value}
        aria-label="Search task messages"
        placeholder="Search by text, author or ID"
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (value) change("");
          else e.currentTarget.blur();
        }}
      />
      {value && (
        <button type="button" aria-label="Clear message search" onClick={() => change("")}>
          <svg aria-hidden="true" viewBox="0 0 20 20">
            <path d="m5 5 10 10M15 5 5 15" />
          </svg>
        </button>
      )}
    </div>
  );
}

// Preserve each measured page as a spacer while its message renderers are away.
// Don't tear keyboard focus out of a link just because the reader scrolled.
function Leaf({ children }: { children: React.ReactNode }) {
  const container = useRef<HTMLDivElement>(null);
  const [height, collapse] = useState<number>();
  useLayoutEffect(() => {
    const el = container.current!;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        if (entry.isIntersecting) collapse(undefined);
        else if (!el.contains(document.activeElement) && entry.boundingClientRect.height)
          collapse(entry.boundingClientRect.height);
      },
      { root: el.closest(".task-view"), rootMargin: "1200px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="mail-leaf" ref={container} style={{ height }}>
      {height === undefined && children}
    </div>
  );
}

function Continuation({
  task,
  query,
  before,
  local,
  append,
}: {
  task: number;
  query: string;
  before: number;
  local: TaskMailPage | undefined;
  append: (page: TaskMailPage) => void;
}) {
  const edge = useRef<HTMLDivElement>(null);
  const [near, approach] = useState(false);
  const [failed, fail] = useState(false);
  const deliver = useRef(append);
  useLayoutEffect(() => {
    deliver.current = append;
  }, [append]);
  useEffect(() => {
    const el = edge.current!;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) approach(true);
      },
      { root: el.closest(".task-view"), rootMargin: "900px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const offline = !!local;
  useEffect(() => {
    if (!near || failed) return;
    if (offline) {
      deliver.current(local!);
      return;
    }
    const abort = new AbortController();
    taskMailPage(task, query, pageSize, before, abort.signal).then(
      (result) => {
        if (abort.signal.aborted) return;
        if (Array.isArray(result)) {
          fail(true);
          return;
        }
        deliver.current(result);
      },
      () => {
        if (!abort.signal.aborted) fail(true);
      },
    );
    return () => abort.abort();
  }, [task, query, before, near, failed, offline]);
  return (
    <div className="mail-edge" ref={edge} role="status">
      {failed ? (
        <span>
          Couldn’t read older messages.{" "}
          <button className="link" onClick={() => fail(false)}>
            Retry
          </button>
        </span>
      ) : near ? (
        "Reading older messages…"
      ) : null}
    </div>
  );
}

type Slice = Request & { rows: TaskMessage[]; previous: string | undefined };
// Message IDs are immutable, but a request can be answered or dismissed and
// deliveries can settle after this page scrolls away. Revalidate only pages
// carrying unsettled state, while mounted, bounded by their original newest ID.
function Refreshing({ rows, previous, state, task, query }: Slice) {
  const before = rows[0]!.id + 1;
  const { data, failed, retry } = useTaskRead(
    state,
    async () => {
      const result = await taskMailPage(task, query, rows.length, before);
      if (Array.isArray(result))
        return localMatches(result, query)
          .filter((m) => m.id < before)
          .slice(0, rows.length);
      return result.rows;
    },
    String(before),
    10000,
  );
  return (
    <>
      {failed && (
        <p role="status">
          Delivery status may be out of date.{" "}
          <button className="link" onClick={retry}>
            Retry
          </button>
        </p>
      )}
      <Messages messages={data ?? rows} state={state} previous={previous} dated />
    </>
  );
}
function pending(m: TaskMessage) {
  return (m.responder && !m.dismissed_at && m.answered_by === null) || m.audience.some((a) => !a.delivered);
}
function SliceBody({ live, ...props }: Slice & { live: boolean }) {
  if (live && props.rows.some(pending)) return <Refreshing {...props} />;
  return <Messages messages={props.rows} previous={props.previous} state={props.state} dated />;
}
function Feed({
  task,
  state,
  query,
  top,
  local,
  fresh,
  pinned,
}: Batch & Request & { fresh: TaskMessage[] | undefined; pinned: boolean }) {
  const [rest, store] = useState<TaskMailPage[]>([]);
  const pages = [top, ...rest];
  const updates = useMemo(() => fresh && new Map(fresh.map((m) => [m.id, m])), [fresh]);
  const last = pages.at(-1)!;
  const before = last.rows.at(-1)?.id;
  const advance = (page: TaskMailPage) => store((old) => (old.length === rest.length ? [...old, page] : old));
  if (!top.rows.length)
    return (
      <p className="empty" role="status">
        {query ? "No matching messages" : "No messages yet"}
      </p>
    );
  return (
    <div className="mail-pages">
      {pages.map(({ rows }, i) => {
        const previous = pages[i - 1]?.rows.at(-1);
        return rows.length ? (
          <Leaf key={rows[0]!.id}>
            <SliceBody
              task={task}
              query={query}
              rows={updates ? rows.map((m) => updates.get(m.id) ?? m) : rows}
              state={state}
              previous={previous && messageDay(previous.created_at)}
              live={!updates && (i > 0 || pinned)}
            />
          </Leaf>
        ) : null;
      })}
      {last.more && before !== undefined && (
        <Continuation
          key={before}
          task={task}
          query={query}
          before={before}
          local={local && pageAt(local, pages.length * pageSize)}
          append={advance}
        />
      )}
    </div>
  );
}

type Batch = { top: TaskMailPage; local: TaskMessage[] | undefined };
function batch(data: TaskMessage[] | TaskMailPage, query: string): Batch {
  if (!Array.isArray(data)) return { top: data, local: undefined };
  const local = localMatches(data, query);
  return { top: pageAt(local, 0), local };
}
function MailResults({ task, query, state, first, refresh }: { first: Batch; refresh: () => void } & Request) {
  const [snapshot, choose] = useState(first);
  const latest = first.top.rows[0]?.id;
  const changed = snapshot.top.rows[0]?.id !== latest;
  const active = changed ? snapshot : first;
  const view = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!changed || !snapshot.top.rows.length) choose(first);
  }, [changed, first, snapshot]);
  function showLatest() {
    choose(first);
    view.current?.closest(".task-view")?.scrollTo(0, 0);
    refresh();
  }
  return (
    <div ref={view} className="mail-results">
      {changed && (
        <div className="mail-fresh">
          <button onClick={showLatest}>↑ Show latest messages</button>
        </div>
      )}
      <Feed
        key={active.top.rows[0]?.id}
        task={task}
        state={state}
        query={query}
        {...active}
        fresh={first.local}
        pinned={changed}
      />
    </div>
  );
}
function Results({ task, query, state, legacy }: { legacy: TaskMessage[] | undefined } & Request) {
  const { data, failed, retry } = useTaskRead(
    legacy ? undefined : state,
    () => (legacy ? Promise.resolve(legacy) : taskMailPage(task, query, pageSize)),
    query,
    10000,
  );
  const first = useMemo(() => (legacy || data ? batch((legacy ?? data)!, query) : undefined), [legacy, data, query]);
  return (
    <>
      {failed && (
        <p role="status">
          Couldn’t refresh messages.{" "}
          <button className="link" onClick={retry}>
            Retry
          </button>
        </p>
      )}
      {!first && !failed && (
        <p className="mail-edge" role="status">
          Searching…
        </p>
      )}
      {first && <MailResults task={task} state={state} query={query} first={first} refresh={retry} />}
    </>
  );
}
function MailHeading({ first }: { first: Batch | undefined }) {
  const n = first?.local?.length ?? first?.top.rows.length;
  const exact = first?.local !== undefined || !first?.top.more;
  return (
    <div>
      <h2>Message board{exact && n !== undefined && <span>{n.toLocaleString()}</span>}</h2>
      <span>Newest first</span>
    </div>
  );
}
export function TaskHistory({ task, state }: Source) {
  const [filter, search] = useState("");
  const [query, apply] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => apply(filter.trim()), filter ? 180 : 0);
    return () => clearTimeout(timer);
  }, [filter]);
  const { data, failed, retry } = useTaskRead(state, () => taskMailPage(task, "", pageSize), String(task), 10000);
  const first = useMemo(() => data && batch(data, ""), [data]);

  return (
    <section className="task-record task-conversation" aria-label="Message board">
      <header className="mail-tools">
        <MailHeading first={first} />
        <SearchMail value={filter} change={search} />
      </header>
      {failed && (
        <p role="status">
          Couldn’t refresh messages.{" "}
          <button className="link" onClick={retry}>
            Retry
          </button>
        </p>
      )}
      {!data && !failed && (
        <p className="mail-edge" role="status">
          Reading messages…
        </p>
      )}
      {query ? (
        <Results key={query} task={task} state={state} query={query} legacy={Array.isArray(data) ? data : undefined} />
      ) : (
        first && <MailResults task={task} state={state} query="" first={first} refresh={retry} />
      )}
    </section>
  );
}
