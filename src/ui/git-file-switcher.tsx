import { useEffect, useId, useRef, useState } from "react";
import type { WorkspaceChange } from "../core/workspace-changes.ts";
import { statusLabels } from "./git-path-tree.ts";

function unmodified(event: React.KeyboardEvent) {
  return !event.nativeEvent.isComposing && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
}

// Offer every file in the current comparison, even when the tree is filtered.
// Only the chosen patch needs to be captured; search is entirely local.
export function GitFileSwitcher({
  files,
  path,
  choose,
  close,
}: {
  files: WorkspaceChange[];
  path: string;
  choose: (next: string) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(
    Math.max(
      0,
      files.findIndex((file) => file.path === path),
    ),
  );
  const id = useId();
  const terms = query.trim().toLowerCase().split(/\s+/);
  const matches = query.trim()
    ? files.filter((file) => terms.every((term) => file.path.toLowerCase().includes(term)))
    : files;
  const index = Math.min(active, matches.length - 1);
  const pick = (next: string) => {
    dialog.current?.close();
    choose(next);
  };
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    dialog.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [index, query]);
  return (
    <dialog
      aria-label="Go to changed file"
      className="git-file-switcher"
      ref={dialog}
      onClose={close}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}
    >
      <div>
        <header>
          <svg aria-hidden="true" viewBox="0 0 16 16">
            <circle cx="7" cy="7" r="5" />
            <path d="m11 11 4 4" />
          </svg>
          <input
            type="text"
            role="combobox"
            aria-label="Find changed file"
            autoComplete="off"
            spellCheck={false}
            aria-expanded="true"
            aria-controls={id}
            aria-activedescendant={index < 0 ? undefined : `${id}-${index}`}
            aria-autocomplete="list"
            value={query}
            placeholder="Jump to a changed file…"
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              if (!unmodified(event)) return;
              if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                event.preventDefault();
                if (matches.length)
                  setActive((index + (event.key === "ArrowUp" ? -1 : 1) + matches.length) % matches.length);
              } else if (event.key === "Enter" && matches[index]) {
                event.preventDefault();
                pick(matches[index].path);
              }
            }}
          />
          <span className="count">
            {matches.length} / {files.length}
          </span>
          <button className="git-quiet" aria-label="Close file picker" onClick={() => dialog.current?.close()}>
            Esc
          </button>
        </header>
        <div role="listbox" id={id} aria-label="Changed files">
          {matches.map((file, i) => {
            const slash = file.path.lastIndexOf("/") + 1;
            return (
              <div
                key={file.path}
                role="option"
                aria-selected={index === i}
                id={`${id}-${i}`}
                aria-current={file.path === path ? "true" : undefined}
                title={file.path}
                aria-label={`${statusLabels[file.status] ?? file.status}: ${file.path}`}
                onClick={() => pick(file.path)}
              >
                <span data-marker={file.status}>{file.status}</span>
                <strong className="git-ellipsis">{file.path.slice(slash)}</strong>
                <span className="git-ellipsis">{file.path.slice(0, slash)}</span>
                {file.path === path && <small>Current</small>}
              </div>
            );
          })}
        </div>
        {!matches.length && <p role="status">No changed files match this path.</p>}
        <footer>
          <span>↑ ↓ &nbsp; Move</span>
          <span>↵ &nbsp; Open file</span>
          <span>Type parts of a path in any order</span>
        </footer>
      </div>
    </dialog>
  );
}
