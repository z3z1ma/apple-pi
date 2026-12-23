import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import type { StoredEntry, TrajectoryInfo } from "./api.ts";
import { Kbd, KEYS } from "./keys.tsx";
import { mainCovered } from "./route.ts";
import { scopes, type RecordHit, type TextHit, type Scope } from "./record-find-model.ts";
import { useRecordSearch } from "./record-find-search.ts";
import "./record-find.css";

export { revealHit } from "./record-find-reveal.ts";

export function findScope(retired: { id: string } | undefined, info: TrajectoryInfo | undefined) {
  return retired?.id ?? info?.id;
}

type Search = ReturnType<typeof useRecordSearch>;
type Props = {
  entries: StoredEntry[];
  trajectory: string | undefined;
  onJump: (hit: RecordHit, replace: boolean) => void;
};

function findStatus({ query, valid, searching, error, hit, index }: Search) {
  if (!query) return "";
  if (!valid) return "Add a word";
  if (searching) return "Searching…";
  if (error) return "Search failed";
  return hit ? `${index + 1} of ${hit.total}` : "No matches";
}

function sourceName(hit: TextHit) {
  if (hit.field === "command") return "Command";
  if (hit.field !== "text" && hit.field !== "content") return hit.field;
  if (hit.role === "assistant") return "Reply";
  if (hit.role === "toolResult") return "Output";
  return "Message";
}

function MatchSnippet({ hit, onJump }: { hit: TextHit; onJump: (hit: TextHit) => void }) {
  return (
    <button
      className="record-find-hit"
      title={`Go to #${hit.seq} · ${sourceName(hit)} · line ${hit.line}\n${hit.before}${hit.matched}${hit.after}`}
      onClick={() => onJump(hit)}
    >
      <span className="record-find-location">
        #{hit.seq} · {sourceName(hit)} · L{hit.line}
      </span>
      <span className="record-find-snippet">
        <span>
          <bdi dir="ltr">{hit.before.replace(/\s+/g, " ").replace(/ $/, "\u00a0")}</bdi>
        </span>
        <mark>{hit.matched}</mark>
        <span>{hit.after.replace(/\s+/g, " ")}</span>
      </span>
    </button>
  );
}

function SearchResult({ search }: { search: Search }) {
  const { hit, error, query, valid, searching, scope } = search;
  if (hit) return <MatchSnippet hit={hit} onJump={search.jump} />;
  if (error) return <p className="record-find-error">{error}</p>;
  if (search.loadedOnly)
    return <span>{query ? "No matches in loaded entries" : "Loaded entries only · Newest first"}</span>;
  if (query && !valid) return <span>Include a letter or number to search the word index.</span>;
  if (query && !searching)
    return <span>No indexed {scope === "All" ? "entries" : scope.toLowerCase()} found. Try the start of a word.</span>;
  return <span>Entire indexed record · Word starts · Newest first</span>;
}

function ResultPanel({ search }: { search: Search }) {
  if (search.entry)
    return (
      <div className="record-find-result" role="status">
        {search.entry.status ||
          (search.query && !search.entry.valid
            ? "Use a whole number, e.g. #123."
            : "Jump to an entry by number, e.g. 123 or #123.")}
      </div>
    );
  return (
    <div className="record-find-result">
      <SearchResult search={search} />
      {search.valid && !search.searching && (
        <button
          className="record-find-refresh"
          onClick={search.reset}
          title={search.loadedOnly ? "Search currently loaded entries" : "Search again, including new entries"}
        >
          {search.error ? "Retry" : "Refresh"}
        </button>
      )}
    </div>
  );
}

function FindActions({ search }: { search: Search }) {
  const { entry, hit, step } = search;
  if (entry)
    return (
      <button className="btn" disabled={!entry.valid} title="Go to entry (Enter)" onClick={entry.go}>
        Go
      </button>
    );
  return (
    <>
      <span className="record-find-count" role="status" aria-atomic="true" title="Matching entries · newest first">
        {findStatus(search)}
        {hit && <span className="record-find-sr"> matching entries, newest first</span>}
      </span>
      <button
        className="btn"
        disabled={!hit}
        aria-label="Previous match"
        title="Previous match · newer (Shift+Enter)"
        onClick={() => step(-1)}
      >
        ↓
      </button>
      <button
        className="btn"
        disabled={!hit}
        aria-label="Next match"
        title="Next match · older (Enter)"
        onClick={() => step(1)}
      >
        ↑
      </button>
    </>
  );
}

function placeholder({ entry, loadedOnly }: Search) {
  if (entry) return "Entry number…";
  return loadedOnly ? "Find in loaded entries…" : "Find in this record…";
}

function acceptsShortcut(event: KeyboardEvent) {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.isComposing || event.defaultPrevented) return false;
  if (mainCovered()) return false;
  const target = event.target as HTMLElement;
  return !target.closest(".panel, .xterm, dialog, [popover]:popover-open") && !document.querySelector("dialog[open]");
}

function useFindKeys(enabled: boolean, open: boolean, focus: () => void, step: Search["step"]) {
  const find = useEffectEvent((event: KeyboardEvent) => {
    const key = event.key.toLowerCase();
    if ((key !== "f" && key !== "g") || !acceptsShortcut(event)) return;
    if (key === "f" && !event.shiftKey) focus();
    else if (key === "g" && open) step(event.shiftKey ? -1 : 1);
    else return;
    event.preventDefault();
    event.stopPropagation();
  });
  useEffect(() => {
    if (!enabled) return;
    addEventListener("keydown", find);
    return () => removeEventListener("keydown", find);
  }, [enabled]);
}

// A name can be reused after retirement. Reset the search, including its pending
// request and highlight, when the reader switches to a different stable record id.
export function RecordFind(props: Props) {
  return <FindBar key={props.trajectory} {...props} />;
}
function FindBar({ trajectory, entries, onJump }: Props) {
  const [open, setOpen] = useState(false);
  // One Back step returns to the reading position before Find. Do not
  // overwrite a link opened independently while the search bar stays up.
  const destination = useRef<string | null>(null);
  const search = useRecordSearch(trajectory, entries, (hit) => {
    const from = location.href;
    onJump(hit, destination.current === from);
    if (location.href !== from) destination.current = location.href;
  });
  const { text, entry, step } = search;
  const field = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useId();
  const help = useId();
  useEffect(() => {
    if (open) field.current?.focus();
  }, [open]);
  function focus() {
    setOpen(true);
    field.current?.select();
  }
  useFindKeys(Boolean(trajectory) && !search.loadedOnly && !search.error, open, focus, step);
  function close() {
    destination.current = null;
    setOpen(false);
    search.change("");
    search.filter("All");
    requestAnimationFrame(() => {
      // Closing Find can restore a full-height draft in place of the record.
      const trigger = button.current;
      if (!trigger) return;
      const target = trigger.getClientRects().length
        ? trigger
        : trigger
            .closest(".main")
            ?.querySelector<HTMLTextAreaElement>(':scope > .composer[data-expanded="true"] textarea[name="text"]');
      target?.focus({ preventScroll: true });
    });
  }
  return (
    <>
      <button
        ref={button}
        className="btn record-find-toggle"
        disabled={!trajectory}
        aria-expanded={open}
        aria-controls={panel}
        title="Find text or jump to an entry number"
        onClick={() => (open ? close() : focus())}
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
          <circle cx="7" cy="7" r="4.25" />
          <path d="m10 10 4 4" />
        </svg>
        Find {!search.loadedOnly && <Kbd of={KEYS.record.find} />}
      </button>
      <div
        id={panel}
        hidden={!open}
        className="record-find record-find-local"
        role="search"
        aria-label="Find in this record"
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}
      >
        <div className="record-find-controls">
          <div className="record-find-query">
            <select
              aria-label="Search in"
              value={search.scope}
              onChange={(event) => {
                search.filter(event.target.value as Scope);
                field.current?.focus();
                if (event.target.value === "Entry #") field.current?.select();
              }}
            >
              {scopes.map((scope) => (
                <option key={scope}>{scope}</option>
              ))}
            </select>
            <input
              ref={field}
              type="search"
              aria-label={entry ? "Entry number" : "Find in this record"}
              inputMode={entry ? "numeric" : "search"}
              aria-describedby={help}
              placeholder={placeholder(search)}
              value={text}
              maxLength={256}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => search.change(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                step(event.shiftKey ? -1 : 1);
              }}
            />
          </div>
          <FindActions search={search} />
          <button className="btn" aria-label="Close find" title="Close find (Esc)" onClick={close}>
            ×
          </button>
        </div>
        <ResultPanel search={search} />
        <span id={help} className="record-find-sr">
          {entry ? (
            "Enter to go to this entry. Escape to close."
          ) : (
            <>
              {search.loadedOnly ? "Search only loaded entries." : "Search indexed word starts in all history."} One
              match per entry. Enter for older, Shift+Enter for newer, Escape to close.
            </>
          )}
        </span>
      </div>
    </>
  );
}
