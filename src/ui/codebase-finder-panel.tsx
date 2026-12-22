import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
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
  filter?: ReactNode;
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

function ResultHeader({
  label,
  filter,
  active,
  total,
  children,
  focusQuery,
}: {
  children: ReactNode;
  focusQuery: () => void;
  label: string;
  filter: ReactNode;
  active: number;
  total: number;
}) {
  if (!total && !filter) return null;
  return (
    <div className="codebase-finder-list-label label" onChange={focusQuery}>
      {filter ?? <span>{label}</span>}
      {children}
      {total > 0 && (
        <span className="count" aria-hidden="true">
          {active + 1} / {total}
        </span>
      )}
    </div>
  );
}

function pageSize(option: HTMLLIElement | null) {
  const list = option?.parentElement;
  if (!option || !list) return 1;
  return Math.max(1, Math.floor(list.clientHeight / option.offsetHeight));
}

function unmodified(event: KeyboardEvent) {
  return !event.nativeEvent.isComposing && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
}

function currentPreview<T>(selected: T | undefined, wide: boolean, compact: boolean) {
  if (selected === undefined || (!wide && !compact)) return undefined;
  return { result: selected, placement: wide ? "side" : "below" };
}

function FinderHelp({ status, open, hint }: { status: string; open: (() => void) | undefined; hint: ReactNode }) {
  return (
    <footer className="codebase-finder-help">
      <span role="status">{status}</span>
      {open ? (
        <button type="button" className="btn small primary codebase-preview-open" onClick={open}>
          Open
        </button>
      ) : (
        hint && <span className="codebase-finder-hint">{hint}</span>
      )}
      <span className="codebase-finder-keys">
        <Kbd of={KEYS.codebase.findMove} /> move{" "}
        <span className="codebase-finder-page">
          <span className="kbd">PgUp</span> <span className="kbd">PgDn</span> page
        </span>{" "}
        <Kbd of={KEYS.codebase.findOpen} /> open
      </span>
    </footer>
  );
}

export function FinderPanel<T>({
  label,
  placeholder,
  query,
  change,
  results,
  listLabel,
  filter,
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
  const input = useRef<HTMLInputElement>(null);
  const [compactPreview, setCompactPreview] = useState(false);
  const selected = results[active];
  const option = useRef<HTMLLIElement>(null);
  const hover = useRef<T | undefined>(undefined);
  const wide = useSyncExternalStore(listenForPreviewWidth, hasPreviewWidth);
  const visible = currentPreview(selected, wide, compactPreview);
  const showingPreview = !!visible;
  const reviewing = visible?.placement === "below";
  useEffect(() => {
    // A pointer can land on a partially visible row. Moving it must not scroll the list under the pointer.
    if (hover.current !== selected) option.current?.scrollIntoView({ block: "nearest" });
    hover.current = undefined;
  }, [active, selected, showingPreview, wide]);

  // Resizing the window or opening the on-screen keyboard can move the
  // keyboard selection out of the visible slice without changing its index.
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const observer = new ResizeObserver(() => option.current?.scrollIntoView({ block: "nearest" }));
    observer.observe(list.current!);
    return () => observer.disconnect();
  }, [listLabel]);

  function resumeKeyboard() {
    // Don't summon a software keyboard over the preview on touch devices.
    if (!matchMedia("(pointer: coarse)").matches) input.current?.focus({ preventScroll: true });
  }

  function keys(event: KeyboardEvent<HTMLInputElement>) {
    if (!unmodified(event) || selected === undefined) return;
    hover.current = undefined;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const step = event.key === "ArrowDown" ? 1 : -1;
      move((results.length + active + step) % results.length);
    } else if (event.key === "PageDown" || event.key === "PageUp") {
      const step = pageSize(option.current) * (event.key === "PageDown" ? 1 : -1);
      move(Math.min(results.length - 1, Math.max(0, active + step)));
    } else if (event.key === "Enter") pick(selected);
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
          ref={input}
          className="palette-field"
          placeholder={placeholder}
          aria-label={label}
          value={query}
          onChange={(event) => change(event.target.value)}
          onKeyDown={keys}
          role="combobox"
          aria-autocomplete="list"
          autoCapitalize="none"
          autoCorrect="off"
          enterKeyHint="go"
          aria-expanded={results.length > 0}
          aria-controls={listId}
          aria-activedescendant={selected !== undefined ? `${listId}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
        />
        <ClearQuery query={query} change={change} />
        {actions}
      </div>
      <div className="codebase-finder-body" data-preview={visible?.placement}>
        <div className="codebase-finder-results">
          <ResultHeader
            label={listLabel}
            filter={filter}
            active={active}
            total={results.length}
            focusQuery={resumeKeyboard}
          >
            {!wide && selected !== undefined && (
              <button
                type="button"
                className="link codebase-preview-toggle"
                aria-pressed={compactPreview}
                onClick={() => {
                  setCompactPreview(!compactPreview);
                  resumeKeyboard();
                }}
              >
                Preview
              </button>
            )}
          </ResultHeader>
          <ul
            ref={list}
            key={listLabel}
            className="palette-lines"
            id={listId}
            role="listbox"
            aria-label={listLabel}
            hidden={!results.length}
          >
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
                    if (reviewing || event.pointerType !== "mouse" || active === index) return;
                    hover.current = result;
                    move(index);
                  }}
                  onClick={() => {
                    if (reviewing) {
                      move(index);
                      resumeKeyboard();
                    } else pick(result);
                  }}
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
        {visible && preview(visible.result)}
      </div>
      <FinderHelp
        status={results.length > 0 ? status : ""}
        open={reviewing ? () => pick(visible.result) : undefined}
        hint={hint}
      />
    </>
  );
}
