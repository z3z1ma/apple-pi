import { useReadReport, useUnreadReport } from "./workspace-report.ts";
import { useReadingComposer } from "./reading-composer.ts";
import { memo, useId, useEffect, useEffectEvent, useState, useLayoutEffect, type ReactNode } from "react";
import type { SupervisorReview } from "../browser-contract.ts";
import type { HostState } from "./api.ts";
import { ReadingPlace, readingPlace } from "./reading-place.ts";
import { useSupervision } from "./use-supervision.ts";
import { useFlick } from "./flick.ts";
import { Tool, outside } from "./nucleus/controls.tsx";
import { go, paths } from "./route.ts";
import { When } from "./time.tsx";
import { RefChip, Words } from "./words.tsx";
import "./workspace-deck.css";

type Props = {
  state: HostState;
  scope: string;
  selected: string | undefined;
  close: () => void;
  inspector: ReactNode;
};

function report(r: SupervisorReview) {
  return {
    body: r.body!,
    at: r.ended ?? r.started ?? r.requested,
    place: readingPlace(),
    id: r.id,
    refs: r.refs ?? [],
  };
}
type Page = ReturnType<typeof report>;

// Keep one reading in memory. Browser history only receives an opaque token,
// never the text, subject or inline-view state.
let last: { scope: string; selected: string | undefined; token: string; page: Page | undefined } | undefined;
export function returning(scope: string) {
  return last?.scope === scope && last.token === history.state?.reading ? last : undefined;
}
export function forgetReading() {
  last = undefined;
}
function useBookmark({ scope, selected }: Props, page: Page | undefined) {
  useLayoutEffect(() => {
    const token = history.state?.reading ?? String(performance.now());
    last = { scope, selected, page, token };
    if (!history.state?.reading) history.replaceState({ ...history.state, reading: token }, "");
  }, [scope, selected, page]);
}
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
function useKeys(ref: React.RefObject<HTMLElement | null>, book: Book) {
  const navigate = useEffectEvent((deck: HTMLElement, e: KeyboardEvent) => {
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

function useBook({ state, scope, selected }: Props) {
  const [page, set] = useState(() => (selected ? undefined : returning(scope)?.page));
  const [direction, move] = useState(0);
  const { data, error, more, refresh } = useSupervision(state, !selected, "workspace", page?.id);
  const cards = data?.reviews.filter((r) => r.body && (r.agent ?? "workspace") === "workspace") ?? [];
  const index = cards.findIndex((r) => r.id === page?.id);
  const latest = cards[0];
  // Freeze the displayed report even when a live refresh changes the head.
  useEffect(() => {
    if (!page && latest) set(report(latest));
  }, [page, latest]);
  function open(r: SupervisorReview | undefined, step: number) {
    if (!r) return;
    move(step);
    set(report(r));
  }
  return {
    page,
    direction,
    index,
    count: cards.length,
    canJump: !!latest && index !== 0,
    newest: () => open(latest, -1),
    turn: (step: 1 | -1) => open(cards[index + step], step),
    status: error
      ? "Reports unavailable. Check the connection and host version."
      : data
        ? "No reports yet."
        : "Loading reports…",
    retryReports: error ? refresh : undefined,
    more: data?.hasMore ? more : undefined,
  };
}
type Book = ReturnType<typeof useBook>;
function Pager({ count, index, turn }: Book) {
  if (count < 2 || index < 0) return null;
  return (
    <div className="deck-pager">
      <button
        aria-label="Newer report"
        title="Newer report · ←   /   Latest · Shift + ←"
        disabled={index === 0}
        onClick={() => turn(-1)}
      >
        ←
      </button>
      <span>
        {index + 1} / {count}
      </span>
      <button aria-label="Older report" title="Older report · →" disabled={index === count - 1} onClick={() => turn(1)}>
        →
      </button>
    </div>
  );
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
function Header({ book, selected, close, wide, toggle }: Props & { book: Book; wide: boolean; toggle: () => void }) {
  const { composerHidden, toggleComposer } = useReadingComposer();
  const label = composerHidden ? "Show composer" : "Hide composer";
  return (
    <header>
      {selected && <span className="nu-subject">Details</span>}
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
      {selected && <Measure wide={wide} toggle={toggle} />}
      <Tool icon="close" label="Close reading" hint="Close reading · Esc" action={close} />
    </header>
  );
}
function Actions({ book }: { book: Book }) {
  const { page } = book;
  return (
    <>
      {book.canJump && (
        <button title="Latest report · Shift + ←" onClick={book.newest}>
          Latest report
        </button>
      )}
      {book.retryReports && <button onClick={book.retryReports}>Retry reports</button>}
      {book.more && <button onClick={book.more}>Load older reports</button>}
      <button className="deck-open" aria-label="Open Supervisor" onClick={() => go(paths.supervisor(page?.id))}>
        Open Supervisor ↗
      </button>
    </>
  );
}
function Sources({ page }: { page: Page }) {
  if (!page.refs.length) return null;
  return (
    <div className="refs">
      <span className="nu-subject">Sources</span>
      {page.refs.map((ref) => (
        <RefChip value={ref} key={ref} />
      ))}
    </div>
  );
}
// The live map updates often; only reparse Markdown when the report changes.
const ReportBody = memo(Words);
function Article({ book }: { book: Book }) {
  const { page, status } = book;
  return (
    <article className="nu-article" data-lead={!!lead(page?.body ?? "")}>
      <div className="deck-body nu-pages" ref={page?.place.scroll} tabIndex={0}>
        <div className="nu-byline">
          <span className="nu-subject">Workspace / Supervisor</span>
          {page?.at && <When at={page.at} />}
        </div>
        {page ? (
          <ReadingPlace value={page.place}>
            <ReportBody text={page.body} />
            <Sources page={page} />
          </ReadingPlace>
        ) : (
          <p role="status">{status}</p>
        )}
      </div>
      <footer>
        <Actions book={book} />
      </footer>
    </article>
  );
}
export function WorkspaceDeck(props: Props) {
  const book = useBook(props);
  useBookmark(props, book.page);
  const [wide, setWide] = useState(!props.selected);
  const enabled = book.count > 1 && book.index >= 0;
  const ref = useFlick(enabled, book.turn);
  useReadReport(props.state, book.page?.id, ref);
  useLayoutEffect(() => {
    if (document.activeElement?.closest(".composer")) return;
    ref.current?.querySelector<HTMLElement>(".nu-pages")?.focus({ preventScroll: true });
  }, [ref]);
  useReadingWheel(ref);
  useKeys(ref, book);
  useOutsideClick(ref, props.close);
  return (
    <div className="nu-reading" data-size={wide ? "large" : "side"}>
      <section className="workspace-deck" ref={ref} aria-label="Reading" data-direction={book.direction}>
        <div className="deck-hand" tabIndex={-1}>
          <div className="nu-journal nu-reader">
            <Header {...props} book={book} wide={wide} toggle={() => setWide(!wide)} />
            {props.selected ? props.inspector : <Article book={book} key={book.page?.id} />}
          </div>
        </div>
      </section>
    </div>
  );
}
