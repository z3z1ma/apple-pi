import { useEffect, useRef, useState } from "react";
import type { CodebaseGrepMatch } from "../core/codebase.ts";
import { CodebaseGrep } from "./codebase-grep.tsx";
import { QuickOpen } from "./codebase-quick-open.tsx";
import { Kbd, KEYS } from "./keys.tsx";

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
  const dialog = useRef<HTMLDialogElement>(null);
  const [pathQuery, setPathQuery] = useState("");
  const [textQuery, setTextQuery] = useState(EMPTY_TEXT);
  useEffect(() => {
    const element = dialog.current;
    if (!mode || !element) return;
    const input = element.querySelector<HTMLInputElement>('input[role="combobox"]');
    if (!element.open) element.showModal();
    input?.focus();
  }, [mode]);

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
              <button type="button" aria-pressed={mode === "file"} onClick={() => select("file")}>
                File names <Kbd of={KEYS.codebase.quickFile} />
              </button>
              <button type="button" aria-pressed={mode === "grep"} onClick={() => select("grep")}>
                File contents <Kbd of={KEYS.codebase.grep} />
              </button>
            </div>
            <button type="button" className="codebase-file-more" aria-label="Close search" onClick={close}>
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="m4 4 8 8m0-8-8 8" />
              </svg>
            </button>
          </header>
          {mode === "file" ? (
            <QuickOpen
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
