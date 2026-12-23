import { useEffect, useId, useRef, useState } from "react";
import type { CodebaseGrepMatch } from "../core/codebase.ts";
import { CodebaseGrep } from "./codebase-grep.tsx";
import { QuickOpen } from "./codebase-quick-open.tsx";
import { Kbd, KEYS } from "./keys.tsx";
import { useViewRoot } from "./view-root.ts";

type Mode = "file" | "grep";
const EMPTY_TEXT = { text: "", regex: false };

export function CodebaseFinder({
  mode,
  select,
  recent,
  openFile,
  openMatch,
}: {
  mode: Mode | null;
  select: (mode: Mode | null) => void;
  recent: readonly string[];
  openFile: (path: string) => void;
  openMatch: (match: CodebaseGrepMatch) => void;
}) {
  const root = useViewRoot();
  const rootId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [pathQuery, setPathQuery] = useState("");
  const [textQuery, setTextQuery] = useState(EMPTY_TEXT);
  useEffect(() => {
    const element = dialog.current;
    if (!mode || !element) return;
    const input = element.querySelector<HTMLInputElement>('input[role="combobox"]');
    if (!element.open) element.showModal();
    input?.focus();
  }, [mode, root]);

  function scope(next: Mode) {
    if (next === mode) dialog.current?.querySelector<HTMLInputElement>('input[role="combobox"]')?.focus();
    else select(next);
  }

  function close() {
    dialog.current?.close();
    select(null);
  }

  // A keyboard toggle can close the finder without invoking its own close handler.
  useEffect(() => {
    if (mode) return;
    dialog.current?.close();
    setPathQuery("");
    setTextQuery(EMPTY_TEXT);
  }, [mode]);

  return (
    <dialog
      ref={dialog}
      className="palette codebase-finder"
      aria-label={mode === "file" ? "Find file" : "Search in Files"}
      aria-describedby={mode ? rootId : undefined}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      {mode && (
        <>
          <header className="codebase-finder-head">
            <div className="codebase-finder-modes" role="group" aria-label="Search scope">
              <button
                type="button"
                aria-label="File names"
                aria-pressed={mode === "file"}
                onClick={() => scope("file")}
              >
                <span>
                  <span className="codebase-finder-prefix">File </span>names
                </span>{" "}
                <Kbd of={KEYS.codebase.quickFile} />
              </button>
              <button
                type="button"
                aria-label="File contents"
                aria-pressed={mode === "grep"}
                onClick={() => scope("grep")}
              >
                <span>
                  <span className="codebase-finder-prefix">File </span>contents
                </span>{" "}
                <Kbd of={KEYS.codebase.grep} />
              </button>
            </div>
            <span id={rootId} className="codebase-finder-root" title={root}>
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M1.5 4a1 1 0 0 1 1-1H6l1.5 2h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1Z" />
              </svg>
              <span dir="rtl">
                <bdi dir="ltr">{root}</bdi>
              </span>
            </span>
            <button type="button" className="codebase-file-more" aria-label="Close search" onClick={close}>
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="m4 4 8 8m0-8-8 8" />
              </svg>
            </button>
          </header>
          {mode === "file" ? (
            <QuickOpen
              key={root}
              query={pathQuery}
              change={setPathQuery}
              recent={recent}
              pick={(path) => {
                close();
                openFile(path);
              }}
            />
          ) : (
            <CodebaseGrep
              key={root}
              query={textQuery}
              change={setTextQuery}
              pick={(match) => {
                close();
                openMatch(match);
              }}
            />
          )}
        </>
      )}
    </dialog>
  );
}
