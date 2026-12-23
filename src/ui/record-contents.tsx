import {
  type RefObject,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Workspace } from "./views/host.tsx";
import { introspect, showRefusal, clock, replies, entriesWindow, message } from "./api.ts";
import { conversationalHuman } from "./chat-focus.ts";
import {
  finalOf,
  entryLine,
  headText,
  wordsOf,
  assistantOf,
  itemsOf,
  turnsOf,
  setupEntry,
  type Turn,
} from "./record-facts.ts";
import { InertProse } from "./inert-prose.tsx";
import { paths, go } from "./route.ts";
import "./record-contents.css";
import "./short-chat.css";

type Chapter = {
  id: string;
  seq: number;
  at: string;
  prompt: string;
  reply: string;
  answer?: string | undefined;
  human: boolean;
  context?: number | undefined;
};
const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
function localChapters(turns: Turn[]): Chapter[] {
  return turns
    .flatMap((turn) => {
      const human = turn.items.filter(conversationalHuman);
      const reply = finalOf(turn);
      const rows = human.length ? human : [turn.head ?? turn.items[0]!];
      return rows.map((item, i) => {
        const start = item.entries[0];
        const end = i === rows.length - 1 ? reply : null;
        return {
          id: start.entry.id,
          seq: start.seq,
          at: start.entry.timestamp,
          prompt: human.length ? headText(item) || entryLine(start) : turn.head ? entryLine(start) : "Record activity",
          reply: end ? wordsOf(assistantOf(end)) : "",
          answer: end?.entries[0].entry.id,
          human: Boolean(human.length),
        };
      });
    })
    .reverse();
}
// Reply history is the same permission-scoped, paged projection as the reading deck.
// Only show input attributed by the host. Never infer a question from proximity.
function ReplyContext({ id }: { id: number }) {
  const [question, setQuestion] = useState("");
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      void message(id).then(
        (row) => {
          if (live) setQuestion(row.body);
        },
        () => {},
      );
    }, 140);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [id]);
  return question ? (
    <h2>
      {question.slice(0, 900)}
      {question.length > 900 ? "…" : ""}
    </h2>
  ) : null;
}
function text(s: string) {
  return s
    .replace(/\*\*|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
// Page by actual human turns, not raw entries: a single request can generate thousands of tool events.
// Use the same lineage boundary as readWindow; do not read outputs, attachments, or model reasoning.
const requestQuery = `SELECT e.id,e.seq,json_extract(e.entry,'$.timestamp'),
 substr(CASE WHEN e.type='custom_message' THEN json_extract(e.entry,'$.content')
 WHEN json_type(e.entry,'$.message.content')='text' THEN json_extract(e.entry,'$.message.content')
 ELSE json_extract(e.entry,'$.message.content[0].text') END,1,2400)
 FROM lineage l JOIN entries e ON e.trajectory_id=l.ancestor_id
 WHERE l.trajectory_id=?1 AND e.seq<=coalesce(l.through_seq,?2) AND e.seq<?2
 AND (e.source='human' OR e.role='user' OR (e.source='peer' AND json_extract(e.entry,'$.details.sender') LIKE '%/human'))
 ORDER BY e.seq DESC LIMIT 12`;
function useRequests(scope: string | undefined) {
  const [requests, setRequests] = useState<Chapter[]>([]);
  const [before, setBefore] = useState(Number.MAX_SAFE_INTEGER);
  const [status, setStatus] = useState<"loading" | "fallback" | "more" | "done">("loading");
  useEffect(() => {
    if (!scope) return;
    const controller = new AbortController();
    const failed = () => {
      if (!controller.signal.aborted) setStatus("fallback");
    };
    setStatus("loading");
    async function readPage(id: string, cursor: number) {
      const result = await introspect(requestQuery, controller.signal, [id, cursor]);
      if (controller.signal.aborted) return;
      if ("error" in result) return failed();
      const rows = result.rows.map(([id, seq, at, body]) => {
        const content = String(body ?? "");
        const prompt = content.replace(/^From: [^\n]*\n\n/, "").trim() || "Open request";
        return {
          id: String(id),
          seq: Number(seq),
          at: String(at),
          prompt: prompt + (content.length === 2400 ? "…" : ""),
          reply: "",
          human: true,
        };
      });
      if (rows.length && !(rows.at(-1)!.seq < cursor)) return failed();
      setRequests((previous) => previous.concat(rows));
      setStatus(rows.length === 12 ? "more" : "done");
    }
    void readPage(scope, before).catch(failed);
    return () => controller.abort();
  }, [scope, before]);
  return { requests, status: scope ? status : "fallback", more: () => setBefore(requests.at(-1)?.seq ?? 0) };
}
// Observe the end of the results rather than scroll events. This also fills a
// short list after a resize or a filter, one page at a time. Defer sparse
// searches while typing and cancel them on tab changes or leaving the edge.
function PageEdge({ read, query }: { read: () => void; query: string }) {
  const edge = useRef<HTMLDivElement>(null);
  const next = useEffectEvent(read);
  useEffect(() => {
    const target = edge.current!;
    let timer: number;
    let active = true;
    const observer = new IntersectionObserver(
      ([entry]) => {
        clearTimeout(timer);
        if (!active || !entry?.isIntersecting) return;
        timer = window.setTimeout(
          () => {
            observer.disconnect();
            next();
          },
          query.trim() ? 300 : 0,
        );
      },
      { root: target.parentElement, rootMargin: "0px 0px 280px" },
    );
    observer.observe(target);
    return () => {
      active = false;
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [query]);
  return <div className="index-edge" ref={edge} aria-hidden="true" />;
}

async function replyPage(scope: string, before: number | undefined) {
  const result = await replies(scope, before);
  if (result.hasMore && (result.items.at(-1)?.seq ?? Infinity) >= (before ?? Infinity))
    throw new Error("Invalid cursor");
  return {
    more: result.hasMore,
    rows: result.items.map((r) => ({
      id: r.entry,
      seq: r.seq,
      at: r.at,
      prompt: "",
      reply: r.body,
      human: false,
      context: r.humans?.at(-1)?.id,
    })),
  };
}

async function activityPage(scope: string, before: number) {
  const page = await entriesWindow(scope, { before });
  const next = page[0]?.seq ?? 0;
  if (next >= before) throw new Error("Invalid cursor");
  return { next, rows: localChapters(turnsOf(itemsOf(page.filter((row) => !setupEntry(row.entry))))) };
}

function ResultsEnd({
  loading,
  failed,
  available,
  read,
  query,
  empty,
}: {
  loading: boolean;
  failed: boolean | undefined;
  available: boolean;
  read: () => void;
  query: string;
  empty: string | null;
}) {
  if (loading) return <p role="status">Loading…</p>;
  if (failed)
    return (
      <p role="alert">
        Couldn’t read this page.{" "}
        <button className="index-retry" onClick={read}>
          Retry
        </button>
      </p>
    );
  if (available) return <PageEdge read={read} query={query} />;
  return empty ? <p>{query.trim() ? "No matches." : empty}</p> : null;
}

type ChapterTab = "Requests" | "Replies" | "Activity";
function initialTab(local: Chapter[], indexPage: ReturnType<typeof useRequests>) {
  return local.some((c) => c.human) || indexPage.requests.length || indexPage.status === "loading"
    ? "Requests"
    : "Activity";
}
function useChapterPages(
  local: Chapter[],
  scope: string | undefined,
  first: number,
  field: RefObject<HTMLInputElement | null>,
) {
  const indexPage = useRequests(scope);
  const [remote, setRemote] = useState<Chapter[]>([]);
  const [older, setOlder] = useState<Chapter[]>([]);
  const [cursor, setCursor] = useState(() => first);
  const [busy, setBusy] = useState(false);
  const [failures, setFailures] = useState<Record<string, boolean>>({});
  const [more, setMore] = useState(true);
  const [chosenTab, setTab] = useState<ChapterTab>();
  const tab = chosenTab ?? initialTab(local, indexPage);
  const error = failures[tab];
  const indexed = tab === "Requests" && indexPage.status !== "fallback";
  const fetching = busy || (indexed && indexPage.status === "loading");
  async function earlier() {
    if (indexed) return indexPage.more();
    if (!scope || busy) return;
    setBusy(true);
    if (error) {
      field.current?.focus({ preventScroll: true });
      setFailures((old) => ({ ...old, [tab]: false }));
    }
    try {
      if (tab === "Replies") {
        const page = await replyPage(scope, remote.at(-1)?.seq);
        setRemote((old) => old.concat(page.rows));
        setMore(page.more);
      } else {
        const page = await activityPage(scope, cursor);
        setOlder((old) => old.concat(page.rows));
        setCursor(page.next);
      }
    } catch {
      setFailures((old) => ({ ...old, [tab]: true }));
    } finally {
      setBusy(false);
    }
  }
  const chapters = useMemo(() => {
    if (tab === "Replies")
      return remote.length || !error
        ? remote
        : local.filter((c) => c.answer && c.reply).map((c) => ({ ...c, id: c.answer!, answer: undefined }));
    const combined = new Map(older.map((c) => [c.id, c]));
    if (tab === "Requests") for (const c of indexPage.requests) if (!combined.has(c.id)) combined.set(c.id, c);
    for (const chapter of local) combined.set(chapter.id, chapter);
    return [...combined.values()].filter((c) => tab === "Activity" || c.human).sort((a, b) => b.seq - a.seq);
  }, [remote, local, older, tab, indexPage.requests, error]);
  const page = indexed ? indexPage.requests.length : tab === "Replies" ? remote.length : cursor;
  const hasMore = indexed ? indexPage.status !== "done" : tab === "Replies" ? more : cursor > 0;
  return {
    tab,
    setTab,
    chapters,
    earlier,
    fetching,
    pageKey: `${tab}:${page}`,
    available: Boolean(scope && hasMore),
    error,
  };
}
function chapterSelection(
  chapters: Chapter[],
  query: string,
  selected: string | undefined,
  tab: ChapterTab,
  origin: number,
) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const rows = chapters.filter((row) => terms.every((t) => `${row.prompt} ${row.reply}`.toLowerCase().includes(t)));
  const choice =
    rows.find((c) => c.id === selected) ??
    (!terms.length && tab !== "Replies" ? rows.find((c) => c.seq <= origin) : undefined) ??
    rows[0];
  const at = choice ? rows.indexOf(choice) : -1;
  return { rows, choice, at };
}
type PreviewProps = { choice: Chapter | undefined; name: string };
function ChapterPreview({ choice, name }: PreviewProps) {
  return choice ? (
    <>
      <div className="index-meta">
        {date.format(Date.parse(choice.at))} · {clock(choice.at)} <span>#{choice.seq}</span>
      </div>
      {choice.prompt && (
        <h2 data-long={choice.prompt.length > 200}>
          {choice.prompt.slice(0, 2400)}
          {choice.prompt.length > 2400 ? "…" : ""}
        </h2>
      )}
      {choice.context && <ReplyContext key={choice.context} id={choice.context} />}
      {choice.reply && (
        <>
          <h3>{name}</h3>
          <InertProse text={choice.reply.slice(0, 6000) + (choice.reply.length > 6000 ? "…" : "")} />
        </>
      )}
    </>
  ) : (
    <p>Choose a message to preview it here.</p>
  );
}
function ChapterActions({
  choice,
  name,
  tab,
  open,
  dismiss,
}: PreviewProps & { tab: ChapterTab; open: (id: string) => void; dismiss: () => void }) {
  const workspace = useContext(Workspace);
  return (
    <footer>
      <span>↑ ↓ &nbsp; Preview &nbsp; · &nbsp; Esc &nbsp; Return</span>
      {choice && tab !== "Activity" && document.querySelector("form.composer") && (
        <button
          className="index-attach"
          onClick={() => {
            dismiss();
            if (!workspace.pick(`entry:${name}/${choice.id}`)) showRefusal("Draft unavailable");
            else requestAnimationFrame(() => workspace.focusComposer?.());
          }}
        >
          Attach {tab === "Replies" ? "reply" : "request"}
        </button>
      )}
      {choice?.answer && choice.reply && <button onClick={() => open(choice.answer!)}>Open reply</button>}
      <button className="index-go" disabled={!choice} onClick={() => choice && open(choice.id)}>
        {tab === "Replies" ? "Go to reply" : "Go to message"} ↵
      </button>
    </footer>
  );
}

function Index({ turns, reading, scope, name, first, seek, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const shelf = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLElement>(null);
  const local = useMemo(() => localChapters(turns), [turns]);
  const [origin] = useState(() => turns[reading]?.items.at(-1)?.entries.at(-1)?.seq ?? 0);
  const [query, setQuery] = useState("");
  const [selected, select] = useState<string>();
  const [preview, setPreview] = useState(false);
  const { tab, setTab, chapters, earlier, fetching, pageKey, available, error } = useChapterPages(
    local,
    scope,
    first,
    field,
  );
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    field.current?.focus();
    return () => node.close();
  }, []);
  const { rows, choice, at } = chapterSelection(chapters, query, selected, tab, origin);
  useLayoutEffect(() => {
    shelf.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
    paper.current?.scrollTo(0, 0);
  }, [choice?.id, preview]);
  function moveSelection(direction: 1 | -1, target: HTMLElement) {
    const next = rows[at + direction];
    if (next) {
      select(next.id);
      if (target.closest(".index-row")) {
        shelf.current
          ?.querySelectorAll<HTMLButtonElement>(".index-row")
          [rows.indexOf(next)]?.focus({ preventScroll: true });
      }
    }
  }
  function open(id: string) {
    const index = turns.findIndex((turn) => turn.key === choice?.seq);
    dialog.current?.close();
    if (index >= 0 && choice?.id === id) seek(index);
    else go(paths.trajectory(name, id));
  }
  return (
    <dialog
      ref={dialog}
      className="conversation-index"
      aria-label={`Contents of ${name}`}
      onClose={(e) => {
        if (!e.currentTarget.open) close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) dialog.current?.close();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          dialog.current?.close();
          return;
        }
        if (e.target === paper.current) return;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          moveSelection(e.key === "ArrowDown" ? 1 : -1, e.target as HTMLElement);
        } else if (e.key === "Enter" && choice && e.target === field.current) {
          e.preventDefault();
          open(choice.id);
        }
      }}
    >
      <div className="index-inner" data-preview={preview}>
        <header>
          <strong>Contents</strong>
          <span>{name}</span>
          <button className="index-switch" onClick={() => setPreview(!preview)}>
            {preview ? "Show list" : "Preview"}
          </button>
          <button aria-label="Close contents" onClick={() => dialog.current?.close()}>
            ×
          </button>
        </header>
        <div className="index-body">
          <div className="index-spine">
            <div className="index-filter">
              <input
                ref={field}
                aria-label="Filter requests and replies"
                onFocus={() => setPreview(false)}
                type="search"
                placeholder="Filter previews…"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  select(undefined);
                }}
              />
              <div>
                {(["Requests", "Replies", "Activity"] as const).map((kind) => (
                  <button
                    key={kind}
                    aria-pressed={tab === kind}
                    onClick={() => {
                      select(undefined);
                      setTab(kind);
                      shelf.current?.scrollTo(0, 0);
                    }}
                  >
                    {kind}
                  </button>
                ))}
                <span role="status">
                  {rows.length}
                  {available ? "+" : ""}
                </span>
              </div>
            </div>
            <div className="index-list" ref={shelf}>
              {rows.map((c, i) => {
                const day = date.format(Date.parse(c.at));
                return (
                  <div key={c.id}>
                    {(!i || day !== date.format(Date.parse(rows[i - 1]!.at))) && <h3>{day}</h3>}
                    <button
                      className="index-row"
                      tabIndex={c === choice ? 0 : -1}
                      aria-current={c === choice}
                      onClick={() => select(c.id)}
                      onDoubleClick={() => open(c.id)}
                    >
                      <time>{clock(c.at).slice(0, 5)}</time>
                      <span>{text((c.prompt || c.reply).slice(0, 320))}</span>
                    </button>
                  </div>
                );
              })}
              <ResultsEnd
                key={pageKey}
                loading={fetching}
                failed={error}
                available={available}
                read={() => void earlier()}
                query={query}
                empty={rows.length ? null : `No ${tab.toLowerCase()}.`}
              />
            </div>
          </div>
          <section className="index-paper" tabIndex={0} ref={paper} aria-live="polite">
            <ChapterPreview choice={choice} name={name} />
          </section>
        </div>
        <ChapterActions choice={choice} name={name} tab={tab} open={open} dismiss={() => dialog.current?.close()} />
      </div>
    </dialog>
  );
}
type Props = {
  first: number;
  turns: Turn[];
  reading: number;
  scope: string | undefined;
  name: string;
  seek: (index: number) => void;
};
export function Contents(props: Props & { position: number; partial: boolean }) {
  const [show, setShow] = useState(false);
  return (
    <>
      <button
        className="turn-contents"
        aria-label="Conversation contents"
        title={
          props.partial
            ? `Browse requests and replies · ${props.turns.length} sections loaded`
            : "Browse requests and replies"
        }
        aria-haspopup="dialog"
        onClick={() => setShow(true)}
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          aria-hidden="true"
        >
          <path d="M1 3h2m2 0h10M1 8h2m2 0h8M1 13h2m2 0h10" />
        </svg>
        <span>Contents</span>
        <small>
          {props.position + 1} / {props.turns.length}
          {props.partial && "+"}
        </small>
      </button>
      {show && <Index {...props} close={() => setShow(false)} />}
    </>
  );
}
