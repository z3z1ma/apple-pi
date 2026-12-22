import { useViewRoot } from "./view-root.ts";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
          setReading({ query, result, status: result.truncated ? "Search limit reached" : "No matches" });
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
  if (!query.text) return { result: null, status: "Type to search file contents" };
  if (reading?.query !== query) return { result: null, status: "Searching…" };
  return reading;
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

function matchLabel(match: CodebaseGrepMatch) {
  const start = clipBoundary(match.text, Math.max(0, match.column - 16));
  const end = clipBoundary(match.text, Math.min(match.text.length, match.column + 120));
  return `${match.path}, line ${match.line}, column ${match.column}: ${visibleText(match.text, start, end)}`;
}

const MatchRow = memo(function MatchRow({ match }: { match: CodebaseGrepMatch }) {
  // Preserve complete short lines; on longer lines keep a late hit in view.
  const first = match.column - 1;
  const start = first <= 24 ? 0 : first - 12;
  const location = `${match.path}:${match.line}:${match.column}`;
  const split = match.path.lastIndexOf("/") + 1;
  return (
    <>
      <span className="codebase-grep-location" title={location}>
        <span className="codebase-grep-file">
          <span className="codebase-grep-filename">{match.path.slice(split)}</span>
          <span className="codebase-grep-coordinate">
            :{match.line}:{match.column}
          </span>
        </span>
        {split > 0 && (
          <span className="codebase-grep-directory" dir="rtl">
            <bdi dir="ltr">{match.path.slice(0, split)}</bdi>
          </span>
        )}
      </span>
      <span className="codebase-grep-snippet">
        <MatchText match={match} start={start} limit={240} />
      </span>
    </>
  );
});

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
  const excerpt = useRef<HTMLPreElement>(null);
  useLayoutEffect(() => {
    const pane = excerpt.current;
    if (!pane) return;
    const reveal = () => pane.querySelector("[data-match]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const observer = new ResizeObserver(reveal);
    observer.observe(pane);
    reveal();
    return () => observer.disconnect();
  }, [lines, match.line]);
  const from = Math.max(1, match.line - 4);
  const context = lines?.slice(from - 1, match.line + 8) ?? [];
  const target = lines?.[match.line - 1];
  const first = match.column - 1;
  const start = first > 36 ? first - 24 : 0;
  const location = `${match.path}:${match.line}:${match.column}`;
  return (
    <aside className="codebase-finder-preview" aria-label="Match preview">
      <div className="codebase-finder-preview-head" title={location} dir="rtl">
        <bdi dir="ltr">{location}</bdi>
      </div>
      {lines && target !== match.text && <p className="codebase-grep-changed">Line changed since search</p>}
      {target === undefined ? (
        <p>{lines === undefined ? "Reading…" : "No text preview"}</p>
      ) : (
        <pre key={match.line} ref={excerpt}>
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

// Narrow only the lines returned by the host. Never rerun a search against a different root.
function filesIn(matches: CodebaseGrepMatch[]) {
  const counts = new Map<string, number>();
  for (const { path } of matches) counts.set(path, (counts.get(path) ?? 0) + 1);
  return counts;
}

function lineCount(count: number, result: Reading["result"], status: string) {
  if (!result?.matches.length) return status;
  const total = result.matches.length;
  const shown = count === total ? `${count}` : `${count} of ${total}`;
  return `${shown} matching ${total === 1 ? "line" : "lines"}${result.truncated ? " · Search limit reached" : ""}`;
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
  const [file, setFile] = useState("");
  const { result, status } = useGrep(query);
  const files = useMemo(() => filesIn(result?.matches ?? []), [result]);
  const results = useMemo(() => {
    const matches = result?.matches ?? [];
    return file ? matches.filter((hit) => hit.path === file) : matches;
  }, [file, result]);
  function update(next: Query) {
    setFile("");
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
      listLabel={file ? `Matching lines in ${file}` : "Matching lines"}
      status={lineCount(results.length, result, status)}
      hint={query.regex ? "Regex · Smart case" : "Literal · Smart case"}
      filter={
        files.size > 1 ? (
          <select
            aria-label="Filter matching lines by file"
            title={file || "Filter matching lines by file"}
            value={file}
            onChange={(event) => {
              setFile(event.target.value);
              setActive(0);
            }}
          >
            <option value="">{files.size} files in results</option>
            {Array.from(files, ([path, count]) => (
              <option key={path} value={path}>
                {path} ({count})
              </option>
            ))}
          </select>
        ) : null
      }
      active={active}
      move={setActive}
      pick={pick}
      row={(match) => ({
        key: `${match.path}:${match.line}`,
        label: matchLabel(match),
        content: <MatchRow match={match} />,
      })}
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
