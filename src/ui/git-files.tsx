import { useLayoutEffect, useRef, useEffect, useState, type ReactNode } from "react";
import type { WorkspaceChange, WorkspaceChangesList } from "../core/workspace-changes.ts";
import { buildPathTree, statusLabels } from "./git-path-tree.ts";
import { TreeList, type TreeMenu } from "./tree-list.tsx";
import { GitFileSwitcher } from "./git-file-switcher.tsx";
import "./git-colors.css";
import "./workspace-changes.css";
import "./git-workspace.css";

type Listing = Pick<WorkspaceChangesList, "files" | "revisions" | "truncated">;
type Files = {
  value: Listing | null;
  viewed?: ReadonlySet<string>;
  onMenu?: TreeMenu;
  file: string | null;
  select: (path: string) => void;
  filter: string;
  setFilter: (value: string) => void;
};
// Folder folds are per status group. Filtering gets its own temporary folding state.
export function useDirectoryFolds(filter: string, selected: string | null, folders: string[]) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [filtered, setFiltered] = useState<{ filter: string; closed: ReadonlySet<string> }>({
    filter: "",
    closed: new Set(),
  });
  const visibleClosed = filter ? (filtered.filter === filter ? filtered.closed : new Set<string>()) : closed;
  useEffect(() => {
    if (!selected) return;
    const reveal = (old: ReadonlySet<string>) => {
      if (![...old].some((path) => selected.startsWith(path))) return old;
      return new Set([...old].filter((path) => !selected.startsWith(path)));
    };
    setClosed(reveal);
    setFiltered((old) => ({ ...old, closed: reveal(old.closed) }));
  }, [selected]);
  return {
    expanded: folders.filter((path) => !visibleClosed.has(path)),
    onExpandedChange: (open: string[]) => {
      const expanded = new Set(open);
      const next = new Set(folders.filter((path) => !expanded.has(path)));
      if (filter) setFiltered({ filter, closed: next });
      else setClosed(next);
    },
  };
}

export const matchingFiles = (value: Listing | null, filter: string) =>
  value?.files.filter((item) => item.path.toLowerCase().includes(filter.trim().toLowerCase())) ?? [];

function FileListing({
  matching,
  value,
  changes,
  flat,
}: {
  flat: boolean;
  matching: WorkspaceChange[];
  value: Listing;
  changes: Files;
}) {
  const mark = ({ path }: WorkspaceChange) =>
    changes.viewed?.has(path) ? (
      <span className="tree-detail" title="Viewed" aria-label="Viewed">
        ✓
      </span>
    ) : null;
  const tree = buildPathTree(matching, mark);
  const folds = useDirectoryFolds(changes.filter, changes.file, tree.folders);
  if (!matching.length)
    return <p className="git-empty">{value.files.length ? "No matching paths." : "No changes in this comparison."}</p>;
  return (
    <TreeList
      key={`${value.revisions?.base}:${value.revisions?.target}`}
      {...folds}
      label="Changed file tree"
      onMenu={changes.onMenu}
      className="git-file-tree"
      items={
        flat
          ? matching.map(({ path, status }) => ({
              id: path,
              label: path,
              marker: status,
              action: mark({ path, status }),
              accessibleLabel: `${statusLabels[status] ?? status}: ${path}`,
            }))
          : tree.items
      }
      selected={changes.file}
      onSelect={(id) => {
        if (matching.some((item) => item.path === id)) changes.select(id);
      }}
    />
  );
}

function changeCount(value: Listing | null, matching: number, filter: string) {
  return value ? `${filter.trim() ? `${matching} / ` : ""}${value.files.length}${value.truncated ? "+" : ""}` : "—";
}

function FileFilter({ changes, flat, toggle }: { changes: Files; flat: boolean; toggle: () => void }) {
  return (
    <div className="git-search">
      <input
        type="search"
        aria-label="Filter changed paths"
        placeholder="Filter paths"
        title="Filter paths · Enter opens the first match"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape" && changes.filter) {
            event.stopPropagation();
            event.preventDefault();
            changes.setFilter("");
          }
          if (event.key !== "Enter") return;
          event.preventDefault();
          const match = matchingFiles(changes.value, changes.filter)[0];
          if (match) {
            changes.select(match.path);
            const root = event.currentTarget.closest(".git-workspace");
            requestAnimationFrame(() =>
              root?.querySelector<HTMLElement>(".git-diff-pane")?.focus({ preventScroll: true }),
            );
          }
        }}
        value={changes.filter}
        onChange={(e) => changes.setFilter(e.target.value)}
      />
      <button
        className="btn small"
        aria-label="Flat file list"
        title={flat ? "Show folders" : "Show full paths"}
        aria-pressed={flat}
        onClick={toggle}
      >
        <svg width="14" height="14" viewBox="0 0 16 16" stroke="currentColor" fill="none" aria-hidden="true">
          <path d={flat ? "M1 3h5v4H1zM3 7v6h4M7 11h7v4H7z" : "M1 3h2m2 0h10M1 8h2m2 0h10M1 13h2m2 0h10"} />
        </svg>
      </button>
    </div>
  );
}

export function GitFiles({
  changes,
  flat,
  setFlat,
  status,
  footer,
  waiting,
}: {
  changes: Files;
  flat: boolean;
  setFlat: (value: boolean) => void;
  status?: ReactNode;
  footer?: ReactNode;
  waiting?: boolean;
}) {
  const value = changes.value;
  const matching = matchingFiles(value, changes.filter);
  return (
    <section className="git-files" aria-label="Files in comparison">
      <header className="git-pane-title label">
        <span>
          {changeCount(value, matching.length, changes.filter)} {value?.files.length === 1 ? "file" : "files"}
        </span>
        {!!changes.viewed?.size && <span className="count">{changes.viewed.size} viewed</span>}
      </header>
      {!waiting && <FileFilter changes={changes} flat={flat} toggle={() => setFlat(!flat)} />}
      {status}
      {value && (
        <>
          <FileListing flat={flat} matching={matching} value={value} changes={changes} />
          {value.truncated && <p className="fact-line git-empty">First {value.files.length} paths</p>}
          {footer}
        </>
      )}
    </section>
  );
}

function DiffFileTitle({
  value,
  path,
  pickFile,
  context,
}: {
  value: Listing | null;
  path: string;
  pickFile: () => void;
  context: ReactNode;
}) {
  const slash = path.lastIndexOf("/");
  return (
    <div className="git-diff-file">
      <h3 title={path} aria-label={path}>
        <button
          type="button"
          className="git-choose-file"
          aria-haspopup="dialog"
          aria-label={`Go to changed file: ${path}`}
          aria-keyshortcuts="g"
          title={`${path} · Jump to file (G)`}
          disabled={!value?.files.length}
          onClick={pickFile}
        >
          <span className="git-ellipsis">{path.slice(slash + 1)}</span>
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="m3 5 3 3 3-3" />
          </svg>
          {slash >= 0 && <span className="git-path-prefix git-ellipsis">{path.slice(0, slash)}</span>}
        </button>
      </h3>
      <div className="git-diff-context fact-line">
        {slash >= 0 && (
          <span className="git-ellipsis" title={path.slice(0, slash + 1)}>
            {path.slice(0, slash + 1)}
          </span>
        )}
        {context}
      </div>
    </div>
  );
}

function DiffFileSteps({
  path,
  value,
  filter,
  step,
}: {
  path: string;
  value: Listing | null;
  filter: string;
  step: (direction: number) => void;
}) {
  const matching = matchingFiles(value, filter);
  const index = matching.findIndex((item) => item.path === path);
  return (
    <>
      <span className="count" aria-live="polite" title={index < 0 ? "File outside the current list" : undefined}>
        {index < 0 ? (value && filter.trim() ? "Filtered" : "—") : `${index + 1} / ${matching.length}`}
      </span>
      <span className="git-step-hint" aria-hidden="true">
        <kbd>[</kbd> <kbd>]</kbd> Files
      </span>
      <button
        className="btn small"
        aria-label="Previous changed file"
        aria-keyshortcuts="["
        title={`Previous file ([)${matching[index - 1] ? ` · ${matching[index - 1]!.path}` : ""}`}
        disabled={!matching.length || index === 0}
        onClick={() => step(-1)}
      >
        ‹
      </button>
      <button
        className="btn small"
        aria-label="Next changed file"
        aria-keyshortcuts="]"
        title={`Next file (])${matching[index + 1] ? ` · ${matching[index + 1]!.path}` : ""}`}
        disabled={!matching.length || index >= matching.length - 1}
        onClick={() => step(1)}
      >
        ›
      </button>
    </>
  );
}

export function GitDiffTitle({
  path,
  value,
  filter,
  step,
  pickFile,
  expanded,
  toggle,
  back,
  context,
  actions,
}: {
  path: string;
  value: Listing | null;
  filter: string;
  step: (direction: number) => void;
  pickFile: () => void;
  expanded: boolean;
  toggle: () => void;
  back?: ReactNode;
  context?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="git-diff-title">
      {back}
      <DiffFileTitle path={path} value={value} pickFile={pickFile} context={context} />
      <div className="git-diff-nav" role="group" aria-label="Changed file navigation">
        <DiffFileSteps path={path} value={value} filter={filter} step={step} />
        {actions}
        <button
          className="btn small git-expand-diff"
          aria-pressed={expanded}
          title={expanded ? "Show files" : "Expand diff"}
          aria-label={expanded ? "Show files" : "Expand diff"}
          onClick={toggle}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path
              d={
                expanded
                  ? "M6 2v4H2m12 0h-4V2M6 14v-4H2m12 0h-4v4"
                  : "M2 6V2h4m4 0h4v4M2 10v4h4m4 0h4v-4M2 2l4 4m8-4-4 4m4 8-4-4m-8 4 4-4"
              }
            />
          </svg>
        </button>
      </div>
    </header>
  );
}
export function useFileNavigation({ value: list, file, filter, setFilter, select: openFile }: Files) {
  const [picking, setPicking] = useState(false);
  const pickFile = () => setPicking(true);
  const step = (by: number) => {
    const matching = matchingFiles(list, filter);
    const at = matching.findIndex((item) => item.path === file);
    const next = matching[at < 0 ? (by > 0 ? 0 : matching.length - 1) : at + by];
    if (next) openFile(next.path);
  };
  const switcher = picking && list && file && (
    <GitFileSwitcher
      files={list.files}
      path={file}
      choose={(path) => {
        if (filter.trim() && !path.toLowerCase().includes(filter.trim().toLowerCase())) {
          setFilter("");
        }
        openFile(path);
      }}
      close={() => setPicking(false)}
    />
  );
  return { filter, step, pickFile, switcher, list };
}

export function usePatchPosition(
  anchor: React.RefObject<HTMLElement | null>,
  patch: { file: string; revision: string } | undefined,
) {
  // Revisiting an unchanged capture should return to the same passage. Never
  // use a remembered scroll position for a different revision of the file.
  const positions = useRef(new Map<string, { left: number; top: number }>());
  useLayoutEffect(() => {
    const scroll = anchor.current?.closest(".git-diff-pane")?.querySelector<HTMLElement>(".d-captured-scroll");
    if (!patch || !scroll) return;
    const key = JSON.stringify([patch.file, patch.revision]);
    const saved = positions.current.get(key);
    scroll.scrollTo(saved ?? { top: 0, left: 0 });
    const remember = () => {
      const readings = positions.current;
      readings.delete(key);
      readings.set(key, { top: scroll.scrollTop, left: scroll.scrollLeft });
      if (readings.size > 50) readings.delete(readings.keys().next().value!);
    };
    scroll.addEventListener("scroll", remember, { passive: true });
    return () => scroll.removeEventListener("scroll", remember);
  }, [patch?.file, patch?.revision]);
}
