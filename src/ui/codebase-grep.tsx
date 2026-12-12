import { useViewRoot } from "./view-root.ts";
import { useEffect, useState } from "react";
import type { CodebaseGrepMatch } from "../core/codebase.ts";
import { codebaseFile, codebaseGrep } from "./api.ts";
import { FinderPanel } from "./codebase-finder-panel.tsx";
import "./codebase-grep.css";

type Query = { text: string; regex: boolean };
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

function useGrep(query: Query) {
  const root = useViewRoot();
  const [reading, setReading] = useState<Reading>();
  useEffect(() => {
    if (!query.text) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      void codebaseGrep(root, query.text, query.regex, abort.signal).then(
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
  }, [root, query]);
  if (!query.text) return { results: [], status: "Type to search file contents" };
  if (reading?.query !== query) return { results: [], status: "Searching…" };
  return { results: reading.result?.matches ?? [], status: reading.status };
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
  // Preserve complete short lines; on longer lines keep a late hit in view.
  const start = match.text.length <= 40 ? 0 : Math.max(0, (match.ranges[0]?.[0] ?? 0) - 14);
  const location = `${match.path}:${match.line}:${match.column}`;
  const split = match.path.lastIndexOf("/") + 1;
  return (
    <>
      <span className="codebase-grep-location" title={location}>
        <span className="codebase-grep-filename">{match.path.slice(split)}</span>
        <span className="codebase-grep-coordinate">
          :{match.line}:{match.column}
        </span>
        {split > 0 && <span className="codebase-grep-directory">{match.path.slice(0, split)}</span>}
      </span>
      <span className="codebase-grep-snippet">
        <MatchText match={match} start={start} limit={240} />
      </span>
    </>
  );
}

function usePreviewFile(path: string) {
  const root = useViewRoot();
  const [lines, setLines] = useState<string[] | null>();
  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => {
      void codebaseFile(root, path, abort.signal).then(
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
  }, [root, path]);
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
      <div className="codebase-finder-preview-head" title={location}>
        {location}
      </div>
      {target === undefined ? (
        <p>{lines === undefined ? "Reading…" : "No text preview"}</p>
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
  query,
  change,
  pick,
}: {
  query: Query;
  change: (query: Query) => void;
  pick: (match: CodebaseGrepMatch) => void;
}) {
  const [active, setActive] = useState(0);
  const { results, status } = useGrep(query);
  function update(next: Query) {
    setActive(0);
    change(next);
  }
  return (
    <FinderPanel
      label="Search file contents"
      placeholder={query.regex ? "Type a regular expression…" : "Type text to find in files…"}
      query={query.text}
      change={(text) => update({ ...query, text })}
      results={results}
      listLabel="Matching lines"
      status={status}
      active={active}
      move={setActive}
      pick={pick}
      row={(match) => ({ key: `${match.path}:${match.line}`, content: <MatchRow match={match} /> })}
      preview={(match) => <Preview key={match.path} match={match} />}
      actions={
        <button
          type="button"
          className="codebase-file-more codebase-grep-regex"
          aria-label="Use regular expression"
          aria-pressed={query.regex}
          title="Use regular expression"
          onClick={(event) => {
            update({ ...query, regex: !query.regex });
            event.currentTarget.parentElement?.querySelector("input")?.focus();
          }}
        >
          .*
        </button>
      }
    />
  );
}
