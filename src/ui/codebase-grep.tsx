import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import type { CodebaseGrepMatch } from "../core/codebase.ts";
import { codebaseFile, codebaseGrep } from "./api.ts";
import { Kbd, KEYS } from "./keys.tsx";
import "./codebase-quick-open.css";
import "./codebase-grep.css";

const PREVIEW_MEDIA = "(min-width: 900px)";
const EMPTY_QUERY = { text: "", regex: false };
type Query = typeof EMPTY_QUERY;
type Reading = {
  query: Query;
  result: Awaited<ReturnType<typeof codebaseGrep>> | null;
  status: string;
};

function searchError(error: unknown) {
  if (!(error instanceof Error)) return "Search failed";
  const diagnostic = error.message.trim();
  const parse = /^regex parse error:/i.test(diagnostic.replace(/^rg: /, ""));
  const reason = parse ? diagnostic.match(/^error: (.+)$/m)?.[1] : diagnostic;
  const message = parse ? `Invalid regular expression${reason ? `: ${reason}` : ""}` : reason || "Search failed";
  return message.length > 300 ? `${message.slice(0, 299).toWellFormed()}…` : message;
}

function useGrep(open: boolean, query: Query) {
  const [reading, setReading] = useState<Reading>();
  useEffect(() => {
    if (!open || !query.text) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      void codebaseGrep(query.text, query.regex, abort.signal).then(
        (result) => {
          if (abort.signal.aborted) return;
          const count = result.matches.length;
          const status = result.truncated
            ? `${count} shown · Search limit reached`
            : count === 0
              ? "No matches"
              : `${count} matching ${count === 1 ? "line" : "lines"}`;
          setReading({ query, result, status });
        },
        (error: unknown) => {
          if (abort.signal.aborted) return;
          setReading({ query, result: null, status: searchError(error) });
        },
      );
    }, 130);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [open, query]);
  if (!query.text) return { results: [], status: "Type to search file contents" };
  if (reading?.query !== query) return { results: [], status: "Searching…" };
  return { results: reading.result?.matches ?? [], status: reading.status };
}

function listenForPreviewWidth(listener: () => void) {
  const media = matchMedia(PREVIEW_MEDIA);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

function hasPreviewWidth() {
  return matchMedia(PREVIEW_MEDIA).matches;
}

function clipBoundary(text: string, at: number) {
  // Do not cut a surrogate pair at the excerpt edge; match offsets themselves are already UTF-16.
  return at > 0 && /[\uDC00-\uDFFF]/u.test(text[at] ?? "") ? at - 1 : at;
}

function visibleText(text: string, start: number, end: number) {
  // Ripgrep counts a lone CR as part of the line, not as a line break.
  return text.slice(start, end).replaceAll("\r", "␍");
}

function MatchText({ match, start, limit }: { match: CodebaseGrepMatch; start: number; limit: number }) {
  start = clipBoundary(match.text, start);
  const end = clipBoundary(match.text, Math.min(match.text.length, start + limit));
  const parts = [];
  if (start > 0) parts.push("…");
  let at = start;
  for (const [from, to] of match.ranges) {
    if (from > end || (from === end && end < match.text.length)) break;
    if (to < at) continue;
    const hitStart = Math.max(from, at);
    const hitEnd = Math.min(to, end);
    parts.push(
      visibleText(match.text, at, hitStart),
      <mark key={`${from}:${to}`}>{visibleText(match.text, hitStart, hitEnd)}</mark>,
    );
    at = hitEnd;
  }
  parts.push(visibleText(match.text, at, end));
  if (end < match.text.length) parts.push("…");
  return parts;
}

function MatchRow({ match }: { match: CodebaseGrepMatch }) {
  // A hit late on a long line should still be visible in the one-line result.
  const start = Math.max(0, (match.ranges[0]?.[0] ?? 0) - 14);
  const location = `${match.path}:${match.line}:${match.column}`;
  return (
    <>
      <span className="codebase-grep-location" title={location}>
        <span>{match.path}</span>
        <span>
          :{match.line}:{match.column}
        </span>
      </span>
      <span className="codebase-grep-snippet">
        <MatchText match={match} start={start} limit={240} />
      </span>
    </>
  );
}

function usePreviewFile(path: string) {
  const [lines, setLines] = useState<string[] | null>();
  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => {
      void codebaseFile(path, abort.signal).then(
        (file) => {
          if (!abort.signal.aborted) setLines(file.text.split(/\r?\n/));
        },
        () => {
          if (!abort.signal.aborted) setLines(null);
        },
      );
    }, 160);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [path]);
  return lines;
}

function previewContext(text: string) {
  const end = clipBoundary(text, Math.min(text.length, 4096));
  return `${visibleText(text, 0, end)}${end < text.length ? "…" : ""}`;
}

function Preview({ match }: { match: CodebaseGrepMatch }) {
  const lines = usePreviewFile(match.path);
  const from = Math.max(1, match.line - 4);
  const context = lines?.slice(from - 1, match.line + 8) ?? [];
  const target = lines?.[match.line - 1];
  const first = match.ranges[0]?.[0] ?? 0;
  const start = first > 36 ? first - 24 : 0;
  const location = `${match.path}:${match.line}:${match.column}`;
  return (
    <aside className="codebase-finder-preview" aria-label="Match preview">
      <div className="fact-line" title={location}>
        {location}
      </div>
      {target === undefined ? (
        <p className="fact-line">{lines === undefined ? "Reading…" : "No text preview"}</p>
      ) : (
        <pre key={match.line}>
          {context.map((text, index) => {
            const line = from + index;
            const selected = line === match.line;
            return (
              <span className="codebase-grep-preview-line" data-match={selected || undefined} key={line}>
                <span className="codebase-grep-line-number">{line}</span>
                <code>
                  {selected && text === match.text ? (
                    <MatchText match={match} start={start} limit={4096} />
                  ) : (
                    previewContext(text)
                  )}
                </code>
              </span>
            );
          })}
        </pre>
      )}
    </aside>
  );
}

export function CodebaseGrep({
  open,
  close,
  pick,
}: {
  open: boolean;
  close: () => void;
  pick: (match: CodebaseGrepMatch) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const option = useRef<HTMLLIElement>(null);
  const resultsId = useId();
  const [query, setQuery] = useState(EMPTY_QUERY);
  const [active, setActive] = useState(0);
  const { results, status } = useGrep(open, query);
  const wide = useSyncExternalStore(listenForPreviewWidth, hasPreviewWidth);
  const match = results[active];
  useEffect(() => {
    if (open) {
      if (!dialog.current?.open) dialog.current?.showModal();
      input.current?.focus();
    } else {
      dialog.current?.close();
      setQuery(EMPTY_QUERY);
      setActive(0);
    }
  }, [open]);
  useEffect(() => {
    option.current?.scrollIntoView({ block: "nearest" });
  }, [match]);
  function choose(selected: CodebaseGrepMatch) {
    dialog.current?.close();
    close();
    pick(selected);
  }
  function update(next: Query) {
    setActive(0);
    setQuery(next);
  }
  function keys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && results.length) {
      event.preventDefault();
      setActive((n) => (results.length + n + (event.key === "ArrowDown" ? 1 : -1)) % results.length);
    } else if (event.key === "Enter" && match) {
      event.preventDefault();
      choose(match);
    } else return;
    event.stopPropagation();
  }
  return (
    <dialog
      ref={dialog}
      className="palette codebase-grep"
      aria-label="Search in Files"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="palette-head">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2 3h11M2 7h5m-5 4h3m7 1 2 2" />
          <circle cx="10" cy="10" r="2.5" />
        </svg>
        <input
          ref={input}
          className="palette-field"
          placeholder="Search in files…"
          aria-label="Search file contents"
          value={query.text}
          onChange={(event) => update({ ...query, text: event.target.value })}
          onKeyDown={keys}
          role="combobox"
          aria-expanded={true}
          aria-controls={resultsId}
          aria-activedescendant={match ? `${resultsId}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
        />
        <button
          type="button"
          className="codebase-file-more codebase-grep-regex"
          aria-label="Use regular expression"
          aria-pressed={query.regex}
          title="Use regular expression"
          onClick={() => {
            update({ ...query, regex: !query.regex });
            input.current?.focus();
          }}
        >
          .*
        </button>
        <button type="button" className="codebase-file-more" aria-label="Close Search in Files" onClick={close}>
          ×
        </button>
      </div>
      <div className="codebase-finder-body" data-preview={wide || undefined}>
        <div className="codebase-finder-results">
          <ul className="palette-lines" id={resultsId} role="listbox" aria-label="Matching lines">
            {results.map((result, index) => (
              <li
                ref={index === active ? option : undefined}
                key={`${result.path}:${result.line}`}
                role="option"
                aria-selected={index === active}
                id={`${resultsId}-${index}`}
                onPointerMove={(event) => {
                  if (event.pointerType === "mouse") setActive(index);
                }}
                onClick={() => choose(result)}
              >
                <MatchRow match={result} />
              </li>
            ))}
          </ul>
        </div>
        {open && wide && match && <Preview key={match.path} match={match} />}
      </div>
      <footer className="codebase-finder-help fact-line">
        <span className="codebase-grep-status" role="status">
          {status}
        </span>
        <span className="codebase-finder-syntax codebase-grep-keys">
          <Kbd of={KEYS.codebase.findMove} /> move · <Kbd of={KEYS.codebase.findOpen} /> open
        </span>
      </footer>
    </dialog>
  );
}
