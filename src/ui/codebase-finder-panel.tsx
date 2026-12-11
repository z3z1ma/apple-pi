import { useEffect, useId, useRef, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { Kbd, KEYS } from "./keys.tsx";
import "./codebase-finder.css";

const PREVIEW_MEDIA = "(min-width: 900px)";

function listenForPreviewWidth(listener: () => void) {
  const media = matchMedia(PREVIEW_MEDIA);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

function hasPreviewWidth() {
  return matchMedia(PREVIEW_MEDIA).matches;
}

type FinderPanelProps<T> = {
  label: string;
  placeholder: string;
  query: string;
  change: (query: string) => void;
  results: readonly T[];
  listLabel: string;
  status: string;
  active: number;
  move: (index: number) => void;
  pick: (result: T) => void;
  row: (result: T) => { key: string; label?: string; content: ReactNode };
  preview: (result: T) => ReactNode;
  actions?: ReactNode;
  hint?: ReactNode;
};

function ClearQuery({ query, change }: { query: string; change: (query: string) => void }) {
  if (!query) return null;
  return (
    <button
      type="button"
      className="palette-clear"
      onClick={(event) => {
        change("");
        event.currentTarget.parentElement?.querySelector("input")?.focus();
      }}
    >
      Clear
    </button>
  );
}

export function FinderPanel<T>({
  label,
  placeholder,
  query,
  change,
  results,
  listLabel,
  status,
  active,
  move,
  pick,
  row,
  preview,
  actions,
  hint,
}: FinderPanelProps<T>) {
  const listId = useId();
  const selected = results[active];
  const option = useRef<HTMLLIElement>(null);
  const wide = useSyncExternalStore(listenForPreviewWidth, hasPreviewWidth);
  useEffect(() => {
    option.current?.scrollIntoView({ block: "nearest" });
  }, [active, selected]);

  function keys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && results.length) {
      const step = event.key === "ArrowDown" ? 1 : -1;
      move((results.length + active + step) % results.length);
    } else if (event.key === "Enter" && selected !== undefined) pick(selected);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <>
      <div className="palette-head codebase-finder-query">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="6.5" cy="6.5" r="4" />
          <path d="m10 10 4 4" />
        </svg>
        <input
          className="palette-field"
          placeholder={placeholder}
          aria-label={label}
          value={query}
          onChange={(event) => change(event.target.value)}
          onKeyDown={keys}
          role="combobox"
          aria-expanded={results.length > 0}
          aria-controls={listId}
          aria-activedescendant={selected !== undefined ? `${listId}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
        />
        <ClearQuery query={query} change={change} />
        {actions}
      </div>
      <div className="codebase-finder-body" data-preview={(wide && selected !== undefined) || undefined}>
        <div className="codebase-finder-results">
          {results.length > 0 && (
            <div className="codebase-finder-list-label label">
              {listLabel}
              <span className="count" aria-hidden="true">
                {active + 1} / {results.length}
              </span>
            </div>
          )}
          <ul className="palette-lines" id={listId} role="listbox" aria-label={listLabel} hidden={!results.length}>
            {results.map((result, index) => {
              const item = row(result);
              return (
                <li
                  ref={index === active ? option : undefined}
                  key={item.key}
                  role="option"
                  aria-label={item.label}
                  aria-selected={index === active}
                  id={`${listId}-${index}`}
                  onPointerMove={(event) => {
                    if (event.pointerType === "mouse") move(index);
                  }}
                  onClick={() => pick(result)}
                >
                  {item.content}
                </li>
              );
            })}
          </ul>
          {!results.length && (
            <div className="codebase-finder-empty" role="status">
              {status}
            </div>
          )}
        </div>
        {wide && selected !== undefined && preview(selected)}
      </div>
      <footer className="codebase-finder-help">
        <span role="status">{results.length > 0 ? status : ""}</span>
        {hint && <span className="codebase-finder-hint">{hint}</span>}
        <span className="codebase-finder-keys">
          <Kbd of={KEYS.codebase.findMove} /> move <Kbd of={KEYS.codebase.findOpen} /> open
        </span>
      </footer>
    </>
  );
}
