import { useReadReport, useUnreadReport } from "./workspace-report.ts";
import { useReadingComposer, type SentTurn } from "./reading-composer.ts";
import { useId, useEffect, useEffectEvent, memo, useState, useLayoutEffect, type ReactNode } from "react";
import type { SupervisorReview } from "../browser-contract.ts";
import type { HostState } from "./api.ts";
import type { Need } from "./attention.ts";
import { ReadingPlace, readingPlace } from "./reading-place.ts";
import { canReadUnderstanding } from "./identity.ts";
import type { Agent } from "./nucleus/model.ts";
import { useReviewed, useSupervision } from "./use-supervision.ts";
import { useReplies, type Archive } from "./use-replies.ts";
import { ReplyInput, extraWakes } from "./reply-input.tsx";
import { TurnInput } from "./turn-input.tsx";
import { TurnPage } from "./turn-page.tsx";
import { useFlick } from "./flick.ts";
import { Tool, outside } from "./nucleus/controls.tsx";
import { go, paths } from "./route.ts";
import { When } from "./time.tsx";
import { RefChip, Words } from "./words.tsx";
import "./workspace-deck.css";

type Props = {
  state: HostState;
  scope: string;
  sent: SentTurn | undefined;
  agent: Agent | undefined;
  need: Need | undefined;
  close: () => void;
  inspector: ReactNode;
};

type Page = {
  body: string;
  at: string | undefined;
  entry: string | undefined;
  place: ReadingPlace;
  report?: string;
  refs?: string[];
};
function reply(agent: Agent | undefined): Page | undefined {
  if (!agent?.t.last_text) return;
  const { last_text: body, last_text_at: at, last_text_id: entry } = agent.t;
  return { body, at, entry, place: readingPlace() };
}
function report(r: SupervisorReview): Page {
  return {
    body: r.body!,
    at: r.ended ?? r.started ?? r.requested,
    entry: r.reply,
    place: readingPlace(),
    report: r.id,
    refs: r.refs ?? [],
  };
}

// Keep one reading in memory. Browser history only receives an opaque token,
// never the text, subject or inline-view state.
type Reading = {
  follow?: SentTurn | undefined;
  reply: Page | undefined;
  report: Page | undefined;
  archive: Archive;
  tab: "Results" | "Turn" | "Supervisor" | "Details";
};
let last: { scope: string; selected: string | undefined; token: string; reading: Reading } | undefined;
export function returning(scope: string) {
  return last?.scope === scope && last.token === history.state?.reading ? last : undefined;
}
export function forgetReading() {
  last = undefined;
}
function useReading({ scope, agent, sent }: Props) {
  const [reading, set] = useState<Reading>(() => {
    const saved = returning(scope);
    if (saved && saved.selected === agent?.id) return saved.reading;
    const live = agent?.t.state === "running" && new URLSearchParams(location.search).get("filter") !== agent.id;
    return {
      reply: live ? undefined : reply(agent),
      report: undefined,
      archive: { items: [], hasMore: false },
      tab: !agent ? "Supervisor" : new URLSearchParams(location.search).has("filter") ? "Results" : "Details",
    };
  });
  useLayoutEffect(() => {
    if (sent) set((old) => ({ ...old, tab: "Turn", follow: sent }));
  }, [sent]);
  const past = useReplies(
    reading.tab === "Results" ? agent?.id : undefined,
    agent?.t.last_text_id,
    reading.reply,
    reading.archive,
  );
  useLayoutEffect(() => {
    const token = history.state?.reading ?? String(performance.now());
    last = { scope, selected: agent?.id, reading: { ...reading, archive: past.data }, token };
    if (!history.state?.reading) history.replaceState({ ...history.state, reading: token }, "");
  }, [scope, agent?.id, reading, past.data]);
  return { reading, set, past };
}
const Body = memo(function Body({
  text,
  author,
  entry,
}: {
  text: string;
  author: string | undefined;
  entry: string | undefined;
}) {
  return <Words text={text} said={author && entry ? { agent: author, ref: `entry:${author}/${entry}` } : null} />;
});
// A short, complete bold opening sentence can carry the title even when
// the author continued on the same line. Never detach a fragment of prose.
function lead(text: string) {
  return /^\*\*([^*\n]{1,154}[.!?])\*\*(?:\s|$)/.exec(text.trimStart())?.[1];
}
function scrollCard(deck: HTMLElement, e: KeyboardEvent) {
  if (!["ArrowUp", "ArrowDown", " "].includes(e.key)) return;
  if (e.key === " " && (e.target as Element).closest('button,a,summary,[role="button"]')) return;
  const body = deck.querySelector<HTMLElement>(".nu-pages");
  if (!body || body.scrollHeight <= body.clientHeight) return;
  const page = Math.max(48, body.clientHeight - 48);
  const delta = e.key === " " ? (e.shiftKey ? -page : page) : e.key === "ArrowUp" ? -48 : 48;
  e.preventDefault();
  body.scrollTop += delta;
}
export function ReadingOrb({ state, resume }: { state: HostState; resume: () => void }) {
  const unread = useUnreadReport(state);
  const ice = useId();
  return (
    <button
      className="nu-orb"
      title={unread ? "Unread workspace report" : "Workspace reports"}
      aria-label="Workspace reports"
      aria-description={unread ? "Unread workspace report" : undefined}
      onClick={resume}
    >
      {unread && <i className="nu-dot" aria-hidden="true" />}
      <svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <defs>
          <radialGradient id={ice} cx="33%" cy="24%" r="80%">
            <stop stopColor="light-dark(#fff, #527297)" />
            <stop offset=".34" stopColor="light-dark(#fcfeff, #1c3551)" />
            <stop offset=".75" stopColor="light-dark(#d2ebfb, #081426)" />
            <stop offset="1" stopColor="light-dark(#94c1e3, #23436b)" />
          </radialGradient>
        </defs>
        <g transform="rotate(-24 32 32)" stroke="currentColor">
          <ellipse cx="32" cy="32" rx="28" ry="10" opacity=".55" />
          <g className="nu-crystal" strokeLinejoin="round">
            <path d="M32 14 46 21 50 35 40 48 24 48 14 35 18 21Z" fill={`url(#${ice})`} />
            <path
              d="M14 35 25 29 32 14 40 25 50 35M18 21 25 29 40 25 46 21M25 29 34 40 40 25M14 35 34 40 50 35M24 48 34 40 40 48"
              opacity=".74"
            />
            <path d="M25 29h0M40 25h0M34 40h0M32 14h0M40 48h0M14 35h0M50 35h0" strokeLinecap="round" strokeWidth="3" />
          </g>
          <path d="M4 32a28 10 0 0 0 56 0" strokeWidth="1.5" />
          <ellipse
            className="nu-spark"
            cx="32"
            cy="32"
            rx="28"
            ry="10"
            pathLength="100"
            strokeDasharray=".1 99.9"
            strokeDashoffset="-46"
            strokeWidth="4"
            strokeLinecap="round"
          />
        </g>
      </svg>
    </button>
  );
}
function cycleTabs({ tabs, tab, show }: Book, e: KeyboardEvent) {
  if (!tabs.length || !["[", "]"].includes(e.key)) return false;
  e.preventDefault();
  const step = e.key === "]" ? 1 : -1;
  show(tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length]!);
  return true;
}
function useKeys(ref: React.RefObject<HTMLElement | null>, book: Book) {
  const navigate = useEffectEvent((deck: HTMLElement, e: KeyboardEvent) => {
    if (cycleTabs(book, e)) return;
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return scrollCard(deck, e);
    if (e.shiftKey && e.key === "ArrowLeft" && book.canJump) {
      e.preventDefault();
      return book.newest();
    }
    if (e.shiftKey || book.count < 2 || book.index < 0) return;
    e.preventDefault();
    book.turn(e.key === "ArrowLeft" ? -1 : 1);
  });
  useEffect(() => {
    function key(e: KeyboardEvent) {
      const deck = ref.current;
      if (!deck || outside(e)) return;
      if ((e.target as Element).closest('.inline-view, [role="separator"], [role="slider"], .output')) return;
      navigate(deck, e);
    }
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [ref]);
}
function verticalWheel(e: WheelEvent) {
  return (
    !e.defaultPrevented &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !e.shiftKey &&
    Math.abs(e.deltaY) > Math.abs(e.deltaX)
  );
}
// The page and its embedded controls scroll natively. Treat the surrounding
// sky, toolbar and reading controls as extensions of that page, not the rail.
function useReadingWheel(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const surface = ref.current?.closest<HTMLElement>(".nucleus");
    if (!surface) return;
    function wheel(e: WheelEvent) {
      if (!verticalWheel(e)) return;
      if (
        (e.target as Element).closest(".nu-stage") &&
        getComputedStyle(ref.current!.closest(".nu-reading")!).position === "relative"
      )
        return;
      if ((e.target as Element).closest(".nu-pages, dialog, [popover], input, textarea, select, [contenteditable]"))
        return;
      const page = ref.current?.querySelector<HTMLElement>(".nu-pages");
      if (!page || page.scrollHeight <= page.clientHeight) return;
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? page.clientHeight : 1;
      page.scrollTop += e.deltaY * scale;
    }
    surface.addEventListener("wheel", wheel, { passive: true });
    return () => surface.removeEventListener("wheel", wheel);
  }, [ref]);
}
function useOutsideClick(ref: React.RefObject<HTMLElement | null>, close: () => void) {
  const exit = useEffectEvent(close);
  useEffect(() => {
    function dismiss(e: MouseEvent) {
      if (!ref.current || e.composedPath().includes(ref.current)) return;
      const target = e.target as Element;
      if (
        !target.closest(".nucleus") ||
        target.closest('button, a, input, textarea, select, [contenteditable], dialog, [role="dialog"]')
      )
        return;
      // A sky click dismisses without opening the agent underneath.
      if (target.matches(".nu-stage canvas")) {
        const reading = ref.current.closest('.nu-reading[data-size="side"]');
        if (reading && getComputedStyle(reading).position === "relative") return;
        e.stopPropagation();
      }
      exit();
    }
    document.addEventListener("click", dismiss, true);
    return () => document.removeEventListener("click", dismiss, true);
  }, [ref]);
}

function inScope(r: SupervisorReview, scope: string) {
  return r.body && ((r.agent ?? "workspace") === scope || r.subjects?.includes(scope));
}
function reportStatus(loaded: boolean) {
  return loaded ? "No reports yet." : "Loading reports…";
}
function useReports(props: Props, active: boolean, page: Page | undefined) {
  const scope = props.agent?.id ?? "workspace";
  const { data, error, more, refresh } = useSupervision(props.state, active, scope, page?.report);
  const cards = data?.reviews.filter((r) => inScope(r, scope)) ?? [];
  const index = cards.findIndex((r) => r.id === page?.report);
  const status = error ? "Reports unavailable. Check the connection and host version." : reportStatus(!!data);
  return { cards, index, status, retryReports: error ? refresh : undefined, more: data?.hasMore ? more : undefined };
}
function readerTabs(agent: Props["agent"]): Reading["tab"][] {
  if (!agent) return [];
  return canReadUnderstanding() ? ["Turn", "Results", "Supervisor", "Details"] : ["Turn", "Results", "Details"];
}
function hasNewerReply(agent: Props["agent"], page: Page | undefined) {
  return !!agent?.t.last_text && !!page && page.entry !== agent.t.last_text_id;
}
function useBook(props: Props) {
  const { reading, set, past } = useReading(props);
  const { agent } = props;
  const reports = reading.tab === "Supervisor";
  const history = useReports(props, reports, reading.report);
  const latest = history.cards[0];
  const browsing = reading.tab === "Results";
  // Freeze an open page, including the first answer arriving while we wait.
  useEffect(() => {
    if (browsing && !reading.reply && agent?.t.last_text) set((old) => ({ ...old, reply: reply(agent) }));
    else if (reports && !reading.report && latest) set((old) => ({ ...old, report: report(latest) }));
  }, [reading, browsing, reports, agent, latest, set]);
  const [direction, move] = useState(0);
  function open(r: SupervisorReview, step = 0) {
    move(step);
    set({ ...reading, report: report(r) });
  }
  function turn(step: 1 | -1) {
    if (browsing) {
      const item = past.data.items[past.index + step];
      if (item) {
        move(step);
        set({ ...reading, reply: item });
      }
      return;
    }
    const next = history.cards[history.index + step];
    if (next) open(next, step);
  }
  function refresh() {
    move(-1);
    set({
      ...reading,
      tab: "Results",
      reply: past.data.items.find((item) => item.entry === agent?.t.last_text_id) ?? reply(agent),
    });
  }
  return {
    tabs: readerTabs(agent),
    canJump: reports ? !!latest && history.index !== 0 : browsing && hasNewerReply(agent, reading.reply),
    newest: () => {
      if (reports && latest) open(latest, -1);
      else if (browsing) refresh();
    },
    ...history,
    ...reading,
    direction,
    turn,
    reports,
    show: (tab: Reading["tab"]) => {
      move(0);
      set({ ...reading, tab, follow: undefined });
    },
    page: reports ? reading.report : reading.reply,
    latest,
    index: reports ? history.index : past.index,
    count: reports ? history.cards.length : browsing ? past.data.items.length : 0,
    past,
    refresh,
  };
}
type Book = ReturnType<typeof useBook>;
function Pager({ count, index, turn, reports, past }: Book) {
  if (count < 2 || index < 0) return null;
  const noun = reports ? "report" : "reply";
  return (
    <div className="deck-pager">
      <button
        aria-label={`Newer ${noun}`}
        title={`Newer ${noun} · ←   /   Latest · Shift + ←`}
        disabled={index === 0}
        onClick={() => turn(-1)}
      >
        ←
      </button>
      <span>
        {index + 1} / {count}
        {!reports && past.data.hasMore ? "+" : ""}
      </span>
      <button
        aria-label={`Older ${noun}`}
        title={`Older ${noun} · →`}
        disabled={index === count - 1}
        onClick={() => turn(1)}
      >
        →
      </button>
    </div>
  );
}
function reviewLabel(reviewed: boolean | undefined) {
  if (reviewed === undefined) return "Supervisor";
  return reviewed ? "Last turn reviewed" : "Last turn not yet reviewed";
}
function Measure({ wide, toggle }: { wide: boolean; toggle: () => void }) {
  const label = wide ? "Dock reader beside map" : "Expand reader";
  return (
    <button className="deck-measure" title={label} aria-label={label} onClick={toggle}>
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.45"
      >
        <path d={wide ? "M1 6h5V1m9 9h-5v5M1 1l5 5m9 9-5-5" : "M1 6V1h5m4 14h5v-5M1 1l5 5m9 9-5-5"} />
      </svg>
    </button>
  );
}
function Header({
  book,
  agent,
  state,
  close,
  wide,
  toggle,
}: Props & { book: Book; wide: boolean; toggle: () => void }) {
  const { composerHidden, toggleComposer } = useReadingComposer();
  const live = agent?.t.state === "running";
  const reviewed = useReviewed(agent?.t.last_completion?.runId, state);
  const label = composerHidden ? "Show composer" : "Hide composer";
  return (
    <header>
      {book.tabs.map((tab) => (
        <button
          key={tab}
          data-tab={tab}
          aria-pressed={book.tab === tab}
          aria-description={tab === "Supervisor" ? reviewLabel(reviewed) : undefined}
          title={`${tab === "Turn" && live ? "Working" : tab === "Supervisor" ? reviewLabel(reviewed) : tab} · [ ] switch tabs`}
          onClick={() => book.show(tab)}
        >
          {tab === "Turn" && live && <i className="nu-dot" aria-hidden="true" />}
          {tab === "Supervisor" && reviewed !== undefined && (
            <i className="nu-dot" data-reviewed={reviewed} aria-hidden="true" />
          )}
          {tab}
        </button>
      ))}
      <Pager {...book} />
      <button className="deck-fold" aria-label={label} title={label} onClick={toggleComposer}>
        <svg
          width="18"
          height="18"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <path d="M2 3h16v14H2zM2 12h16" />
          <path d={composerHidden ? "M7 9l3-3 3 3" : "M7 6l3 3 3-3"} />
        </svg>
        <span>{label}</span>
      </button>
      {agent && <Measure wide={wide} toggle={toggle} />}
      <Tool icon="close" label="Close reading" hint="Close reading · Esc" action={close} />
    </header>
  );
}
function ReplyActions({ book }: { book: Book }) {
  return (
    <>
      {book.past.error && (
        <button title="Reply history unavailable. Check the host version and connection." onClick={book.past.retry}>
          Retry history
        </button>
      )}
      {book.canJump && (
        <button title="Latest reply · Shift + ←" onClick={book.refresh}>
          {book.count > 1 ? "Latest reply" : "Newer reply"}
        </button>
      )}
    </>
  );
}
function Actions({ book }: { book: Book }) {
  const { page } = book;
  if (!book.reports) return <ReplyActions book={book} />;
  return (
    <>
      {book.canJump && (
        <button title="Latest report · Shift + ←" onClick={book.newest}>
          Latest report
        </button>
      )}
      {book.retryReports && <button onClick={book.retryReports}>Retry reports</button>}
      {book.more && <button onClick={book.more}>Load older reports</button>}
      <button className="deck-open" aria-label="Open Supervisor" onClick={() => go(paths.supervisor(page?.report))}>
        Open Supervisor ↗
      </button>
    </>
  );
}
function Sources({ page }: { page: Page }) {
  if (!page.refs?.length) return null;
  return (
    <div className="refs">
      <span className="nu-subject">Sources</span>
      {page.refs.map((ref) => (
        <RefChip value={ref} key={ref} />
      ))}
    </div>
  );
}
function Byline({ subject, book }: { subject: string; book: Book }) {
  const { page, reports } = book;
  const item = reports ? undefined : book.past.data.items[book.index];
  return (
    <>
      {item && <ReplyInput data={item} />}
      <div className="nu-byline">
        <span className="nu-subject">
          {subject} / {reports ? "Supervisor" : "Results"}
        </span>
        {item && extraWakes(item) && <TurnInput data={item} />}
        {page?.at && <When at={page.at} />}
      </div>
    </>
  );
}
function Content({ book, agent }: { book: Book; agent: Agent | undefined }) {
  const { page, reports, status } = book;
  const subject = agent?.name ?? "Workspace";
  return (
    <div className="deck-body nu-pages" ref={page?.place.scroll} tabIndex={0}>
      <Byline book={book} subject={subject} />
      {page ? (
        <ReadingPlace value={page.place}>
          <Body text={page.body} author={reports ? undefined : subject} entry={page.entry} />
          <Sources page={page} />
        </ReadingPlace>
      ) : (
        <p role="status">{reports ? status : `No replies yet. ${agent?.activity ?? ""}`}</p>
      )}
    </div>
  );
}
function Article({ book, agent, need }: Props & { book: Book }) {
  const { page } = book;
  return (
    <article className="nu-article" data-lead={!!lead(page?.body ?? "")}>
      <Content book={book} agent={agent} />
      <footer>
        {need && (
          <button className="nu-needs" title={need.what} onClick={need.act}>
            Needs you
          </button>
        )}
        <Actions book={book} />
        {agent && (
          <button
            className="deck-open"
            aria-label="Open conversation"
            onClick={() => go(paths.trajectory(agent.id, page?.entry))}
          >
            Open conversation ↗
          </button>
        )}
      </footer>
    </article>
  );
}
export function WorkspaceDeck(props: Props) {
  const book = useBook(props);
  const [wide, setWide] = useState(!props.agent);
  const enabled = book.count > 1 && book.index >= 0;
  const ref = useFlick(enabled, book.turn);
  useReadReport(props.state, book.page?.report, ref);
  useLayoutEffect(() => {
    if (document.activeElement?.closest(".composer")) return;
    ref.current?.querySelector<HTMLElement>(".nu-pages")?.focus({ preventScroll: true });
  }, [ref, book.tab]);
  useReadingWheel(ref);
  useKeys(ref, book);
  useOutsideClick(ref, props.close);
  const key = book.reports ? `report:${book.page?.report}` : `reply:${book.page?.entry}`;
  return (
    <div className="nu-reading" data-size={wide ? "large" : "side"}>
      <section className="workspace-deck" ref={ref} aria-label="Reading" data-direction={book.direction}>
        <div className="deck-hand" tabIndex={-1}>
          <div className="nu-journal nu-reader">
            <Header {...props} book={book} wide={wide} toggle={() => setWide(!wide)} />
            {book.tab === "Details" ? (
              props.inspector
            ) : book.tab === "Turn" && props.agent ? (
              <TurnPage follow={book.follow} agent={props.agent} need={props.need} read={book.refresh} />
            ) : (
              <Article {...props} book={book} key={key} />
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
