import { useEffect, useId, useRef, useState } from "react";
import { introspect, type TrajectoryInfo } from "./api.ts";
import { Kbd, KEYS } from "./keys.tsx";
import { RECORD_FIND_SQL, recordFindParams, recordHit, type RecordHit } from "./record-find-model.ts";
import "./record-find.css";

export function findScope(retired: { id: string } | undefined, info: TrajectoryInfo | undefined) {
  return retired?.id ?? info?.id;
}

// Keep React's rendered markup intact. The entry highlight and output-line picking
// remain the fallback in clients without the CSS Highlight API or split Markdown text.
function clearMatch() {
  CSS.highlights?.delete("record-match");
}
function textMatch(element: HTMLElement, matched: string) {
  if (!CSS.highlights || typeof Highlight === "undefined") return;
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const offset = node.textContent?.indexOf(matched) ?? -1;
    if (offset < 0 || node.parentElement?.closest(".mg, .entry-actions, summary, button")) continue;
    const range = document.createRange();
    range.setStart(node, offset);
    range.setEnd(node, offset + matched.length);
    if (!range.getClientRects().length) continue;
    CSS.highlights.set("record-match", new Highlight(range));
    return;
  }
}

export function revealHit(element: HTMLElement, hit: RecordHit | null, target: string | null) {
  clearMatch();
  if (!hit || hit.entry !== target) return;
  for (const details of element.querySelectorAll<HTMLDetailsElement>("details.thinking, details.raw")) {
    if (details.textContent?.toLowerCase().includes(hit.matched.toLowerCase())) details.open = true;
  }
  textMatch(element, hit.matched);
}

type Found = { query: string; index: number; hit?: RecordHit; error?: string };

function useRecordSearch(open: boolean, trajectory: string | undefined, onJump: (hit: RecordHit) => void) {
  const [text, setText] = useState("");
  const [index, setIndex] = useState(0);
  const [found, setFound] = useState<Found | null>(null);
  const jump = useRef(onJump);
  jump.current = onJump;
  const query = text.trim();
  const searching = Boolean(query && (found?.query !== query || found.index !== index));
  const hit = searching ? undefined : found?.hit;

  useEffect(() => {
    if (!open || !query || !trajectory) return;
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const result = await introspect(RECORD_FIND_SQL, abort.signal, recordFindParams(query, trajectory, index));
        if (abort.signal.aborted) return;
        if ("error" in result) return setFound({ query, index, error: result.error });
        const row = result.rows[0];
        if (!row) {
          if (index) setIndex(0); // The record changed while stepping through results.
          else setFound({ query, index });
          return;
        }
        const hit = recordHit(row);
        setFound({ query, index, hit });
        jump.current(hit);
      } catch (error) {
        if (!abort.signal.aborted) setFound({ query, index, error: String(error) });
      }
    }, 150);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [open, query, trajectory, index]);

  function step(direction: number) {
    if (!hit) return;
    if (hit.total === 1) jump.current(hit);
    else setIndex((index + direction + hit.total) % hit.total);
  }
  function change(text: string) {
    setText(text);
    if (text.trim() === query) return;
    clearMatch();
    setIndex(0);
    setFound(null);
  }
  return { text, change, query, index, found, searching, hit, jump, step };
}

function findStatus({ query, searching, found, hit, index }: ReturnType<typeof useRecordSearch>) {
  if (!query) return "Entire indexed record";
  if (searching) return "Searching…";
  if (found?.error) return "Search failed";
  return hit ? `${index + 1} of ${hit.total}` : "No matches";
}

function MatchSnippet({ hit, onJump }: { hit: RecordHit; onJump: (hit: RecordHit) => void }) {
  return (
    <button className="record-find-hit" title="Go to this match" onClick={() => onJump(hit)}>
      <span className="record-find-location">
        #{hit.seq} · {hit.field} · L{hit.line}
      </span>
      <span className="record-find-snippet">
        {hit.before}
        <mark>{hit.matched}</mark>
        {hit.after}
      </span>
    </button>
  );
}

function SearchError({ search }: { search: ReturnType<typeof useRecordSearch> }) {
  return search.query && !search.searching && search.found?.error ? (
    <p className="record-find-error">{search.found.error}</p>
  ) : null;
}

// Search a stable record id rather than a name that could have been reused after retirement.
export function RecordFind({
  trajectory,
  onJump,
}: {
  trajectory: string | undefined;
  onJump: (hit: RecordHit) => void;
}) {
  const [open, setOpen] = useState(false);
  const search = useRecordSearch(open, trajectory, onJump);
  const { text, hit, step, jump } = search;
  const field = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => clearMatch, []);
  useEffect(() => {
    if (open) field.current?.focus();
  }, [open]);
  useEffect(() => {
    function find(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (
        !trajectory ||
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== "f"
      )
        return;
      if (target.closest(".panel, .xterm, dialog, [popover]:popover-open") || document.querySelector("dialog[open]"))
        return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(true);
      field.current?.select();
    }
    addEventListener("keydown", find);
    return () => removeEventListener("keydown", find);
  }, [trajectory]);

  function close() {
    setOpen(false);
    search.change("");
    clearMatch();
    requestAnimationFrame(() => button.current?.focus());
  }
  const panel = useId();
  return (
    <>
      <button
        ref={button}
        className="btn record-find-toggle"
        disabled={!trajectory}
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
          <circle cx="7" cy="7" r="4.25" />
          <path d="m10 10 4 4" />
        </svg>
        Find <Kbd of={KEYS.record.find} />
      </button>
      <div
        id={panel}
        hidden={!open}
        className="record-find"
        role="search"
        aria-label="Find in this record"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}
      >
        <div className="record-find-controls">
          <input
            ref={field}
            type="search"
            aria-label="Find in this record"
            placeholder="Find in this record…"
            value={text}
            onChange={(event) => search.change(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              step(event.shiftKey ? -1 : 1);
            }}
          />
          <span className="record-find-count" role="status">
            {findStatus(search)}
          </span>
          <button
            className="btn"
            disabled={!hit}
            aria-label="Previous match"
            title="Previous match (Shift+Enter)"
            onClick={() => step(-1)}
          >
            ↑
          </button>
          <button
            className="btn"
            disabled={!hit}
            aria-label="Next match"
            title="Next match (Enter)"
            onClick={() => step(1)}
          >
            ↓
          </button>
          <button className="btn" aria-label="Close find" onClick={close}>
            ×
          </button>
        </div>
        <SearchError search={search} />
        {hit && <MatchSnippet hit={hit} onJump={(hit) => jump.current(hit)} />}
      </div>
    </>
  );
}
