import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { CodebaseSearch } from "../core/codebase.ts";
import { codebaseFile, codebaseSearch } from "./api.ts";
import { Kbd, KEYS } from "./keys.tsx";
import "./codebase-quick-open.css";

const PREVIEW_MEDIA = "(min-width: 900px)";

function usePreviewWidth() {
  const [wide, setWide] = useState(() => matchMedia(PREVIEW_MEDIA).matches);
  useEffect(() => {
    const media = matchMedia(PREVIEW_MEDIA);
    const changed = () => setWide(media.matches);
    media.addEventListener("change", changed);
    return () => media.removeEventListener("change", changed);
  }, []);
  return wide;
}

function FilePreview({ path }: { path: string }) {
  const [text, setText] = useState<string | null>();
  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => {
      void codebaseFile(path, abort.signal).then(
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
  }, [path]);
  return (
    <aside className="codebase-finder-preview" aria-label="File preview">
      <div className="fact-line" title={path}>
        {path}
      </div>
      {text ? (
        <pre>{text}</pre>
      ) : (
        <p className="fact-line">{text === null ? "No text preview" : text === "" ? "Empty file" : "Reading…"}</p>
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

function FileMatch({ path, positions }: { path: string; positions?: number[] | undefined }) {
  const at = path.lastIndexOf("/") + 1;
  const directory = path.slice(0, at);
  const matches = new Set(positions);
  return (
    <>
      <span className="what">
        <MatchText text={path.slice(at)} matches={matches} offset={Array.from(directory).length} />
      </span>
      {directory && (
        <span className="codebase-quick-path" title={path}>
          <MatchText text={directory} matches={matches} />
        </span>
      )}
    </>
  );
}

type SearchReading = { query: string } & ({ value: CodebaseSearch } | { error: string });
function readingFor(reading: SearchReading | undefined, query: string) {
  if (reading?.query !== query) return { status: "Finding files…" };
  if ("error" in reading) return { status: reading.error };
  return { data: reading.value, status: "No matching files" };
}

function useFindFiles(open: boolean, query: string, recent: readonly string[]) {
  const [reading, setReading] = useState<SearchReading>();
  const showRecent = !query.trim() && recent.length > 0;
  useEffect(() => {
    if (!open || showRecent) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      void codebaseSearch(query, abort.signal).then(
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
  }, [query, open, showRecent]);
  const { data, status } = readingFor(reading, query);
  return { results: showRecent ? recent : (data?.paths ?? []), matches: data?.matches, showRecent, status };
}

function resultPositions(matches: CodebaseSearch["matches"] | undefined, path: string) {
  return matches && Object.hasOwn(matches, path) ? matches[path] : undefined;
}

export function QuickOpen({
  open,
  close,
  recent,
  pick,
}: {
  open: boolean;
  close: () => void;
  recent: readonly string[];
  pick: (path: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const { results, matches, showRecent, status } = useFindFiles(open, query, recent);
  const wide = usePreviewWidth();
  const path = results[active];
  useEffect(() => {
    if (open) {
      if (!dialog.current?.open) dialog.current?.showModal();
      input.current?.focus();
    } else {
      dialog.current?.close();
      setQuery("");
      setActive(0);
    }
  }, [open]);
  useEffect(() => {
    dialog.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active, path]);
  const choose = (selected: string) => {
    pick(selected);
    close();
  };
  function keys(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && results.length) {
      event.preventDefault();
      setActive((n) => (results.length + n + (event.key === "ArrowDown" ? 1 : -1)) % results.length);
    } else if (event.key === "Enter" && path) {
      event.preventDefault();
      choose(path);
    } else return;
    event.stopPropagation();
  }
  return (
    <dialog
      ref={dialog}
      className="palette codebase-quick-open"
      aria-label="Find file"
      onClose={close}
      onKeyDown={keys}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="palette-head">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="6.5" cy="6.5" r="4" />
          <path d="m10 10 4 4" />
        </svg>
        <input
          ref={input}
          className="palette-field"
          placeholder="Fuzzy find a file…"
          aria-label="Find a file"
          value={query}
          onChange={(e) => {
            setActive(0);
            setQuery(e.target.value);
          }}
          role="combobox"
          aria-expanded={true}
          aria-controls="codebase-file-results"
          aria-activedescendant={path ? `codebase-result-${active}` : undefined}
          autoComplete="off"
        />
        <button type="button" className="codebase-file-more" aria-label="Close Find file" onClick={close}>
          ×
        </button>
      </div>
      <div className="codebase-finder-body" data-preview={wide || undefined}>
        <div className="codebase-finder-results">
          {showRecent && <div className="codebase-quick-group label">Recently opened</div>}
          <ul
            className="palette-lines"
            id="codebase-file-results"
            role="listbox"
            aria-label={showRecent ? "Recently opened files" : "Matching files"}
          >
            {results.map((result, i) => (
              <li
                key={result}
                role="option"
                aria-label={result}
                aria-selected={i === active}
                id={`codebase-result-${i}`}
                onMouseMove={() => setActive(i)}
                onClick={() => choose(result)}
              >
                <FileMatch path={result} positions={resultPositions(matches, result)} />
              </li>
            ))}
          </ul>
          {!results.length && (
            <p className="codebase-quick-status fact-line" role="status">
              {status}
            </p>
          )}
        </div>
        {open && wide && path && <FilePreview key={path} path={path} />}
      </div>
      <footer className="codebase-finder-help fact-line">
        <span>
          <Kbd of={KEYS.codebase.findMove} /> move · <Kbd of={KEYS.codebase.findOpen} /> open
        </span>
        <span className="codebase-finder-syntax">
          <code>'term</code> exact · <code>!term</code> exclude
        </span>
      </footer>
    </dialog>
  );
}
