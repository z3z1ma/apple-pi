import { useViewRoot } from "./view-root.ts";
import { memo, useEffect, useState } from "react";
import type { CodebaseSearch } from "../core/codebase.ts";
import { codebaseFile, codebaseSearch } from "./api.ts";
import { FinderPanel } from "./codebase-finder-panel.tsx";

function FilePreview({ path }: { path: string }) {
  const root = useViewRoot();
  const [text, setText] = useState<string | null>();
  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => {
      void codebaseFile(root, path, abort.signal).then(
        (file) => {
          if (!abort.signal.aborted)
            setText(
              file.text
                .slice(0, 4096)
                .split(/\r\n|\r|\n/, 28)
                .join("\n"),
            );
        },
        () => {
          if (!abort.signal.aborted) setText(null);
        },
      );
    }, 160);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [root, path]);
  return (
    <aside className="codebase-finder-preview" aria-label="File preview">
      <div className="codebase-finder-preview-head" title={path} dir="rtl">
        <bdi dir="ltr">{path}</bdi>
      </div>
      {text ? (
        <pre>
          {text.split("\n").map((line, index) => (
            <span className="codebase-quick-line" key={index} data-number={index + 1}>
              {line}
            </span>
          ))}
        </pre>
      ) : (
        <p>{text === null ? "No text preview" : text === "" ? "Empty file" : "Reading…"}</p>
      )}
    </aside>
  );
}

function MatchText({ text, matches, offset = 0 }: { text: string; matches: ReadonlySet<number>; offset?: number }) {
  if (!matches.size) return text;
  const runs: { hit: boolean; text: string }[] = [];
  Array.from(text).forEach((char, i) => {
    const hit = matches.has(i + offset);
    const last = runs.at(-1);
    if (last?.hit === hit) last.text += char;
    else runs.push({ hit, text: char });
  });
  return runs.map((run, i) => (run.hit ? <mark key={i}>{run.text}</mark> : run.text));
}

const FileMatch = memo(function FileMatch({ path, positions }: { path: string; positions?: number[] | undefined }) {
  const at = path.lastIndexOf("/") + 1;
  const directory = path.slice(0, at);
  const matches = new Set(positions);
  return (
    <>
      <span className="what" title={path}>
        <MatchText text={path.slice(at)} matches={matches} offset={Array.from(directory).length} />
      </span>
      {directory && (
        <span className="codebase-quick-path" title={path} dir="rtl">
          <bdi dir="ltr">
            <MatchText text={directory} matches={matches} />
          </bdi>
        </span>
      )}
    </>
  );
});

type SearchReading = { query: string } & ({ value: CodebaseSearch } | { error: string });
function readingFor(reading: SearchReading | undefined, query: string) {
  if (reading?.query !== query) return { status: "Finding files…" };
  if ("error" in reading) return { status: reading.error };
  return { data: reading.value, status: "No matching files" };
}

function useFindFiles(query: string, recent: readonly string[], showRecent: boolean) {
  const root = useViewRoot();
  const [reading, setReading] = useState<SearchReading>();
  useEffect(() => {
    // Re-entering the same query (including the empty Project list) must wait
    // for a fresh reading. The previous paths may no longer exist.
    setReading(undefined);
    if (showRecent) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      void codebaseSearch(root, query, abort.signal).then(
        (value) => {
          if (!abort.signal.aborted) setReading({ query, value });
        },
        (error: Error) => {
          if (!abort.signal.aborted) setReading({ query, error: error.message });
        },
      );
    }, 75);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [root, query, showRecent]);
  const { data, status } = readingFor(reading, query);
  return {
    results: showRecent ? recent : (data?.paths ?? []),
    matches: showRecent ? undefined : data?.matches,
    status,
  };
}

function resultPositions(matches: CodebaseSearch["matches"] | undefined, path: string) {
  return matches && Object.hasOwn(matches, path) ? matches[path] : undefined;
}

export function QuickOpen({
  query,
  change,
  recent,
  pick,
}: {
  query: string;
  change: (query: string) => void;
  recent: readonly string[];
  pick: (path: string) => void;
}) {
  const [active, setActive] = useState(0);
  const [browse, setBrowse] = useState(false);
  const canBrowse = !query.trim() && recent.length > 0;
  const showRecent = canBrowse && !browse;
  const { results, matches, status } = useFindFiles(query, recent, showRecent);
  const listLabel = showRecent ? "Recently opened files" : query.trim() ? "Matching files" : "Project files";
  return (
    <FinderPanel
      label="Find a file"
      placeholder="Type a file name or path…"
      query={query}
      change={(next) => {
        setActive(0);
        setBrowse(false);
        change(next);
      }}
      results={results}
      listLabel={listLabel}
      filter={
        canBrowse ? (
          <select
            aria-label="Browse files"
            value={browse ? "project" : "recent"}
            onChange={(event) => {
              setActive(0);
              setBrowse(event.target.value === "project");
            }}
          >
            <option value="recent">Recently opened files</option>
            <option value="project">Project files</option>
          </select>
        ) : null
      }
      status={results.length ? `${results.length} ${results.length === 1 ? "file" : "files"} shown` : status}
      active={Math.min(active, Math.max(0, results.length - 1))}
      move={setActive}
      pick={pick}
      row={(path) => ({
        key: path,
        label: path,
        content: <FileMatch path={path} positions={resultPositions(matches, path)} />,
      })}
      preview={(path) => <FilePreview key={path} path={path} />}
      hint={
        <>
          <code>'term</code> exact · <code>!term</code> exclude · <code>.ts$</code> suffix
        </>
      }
    />
  );
}
