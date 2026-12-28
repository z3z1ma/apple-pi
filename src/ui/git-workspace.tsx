import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  changeSourceLabel,
  sameMutationState,
  emptyTreeBase,
  type GitCommit,
  type RevisionPair,
  type WorkspaceHistory,
  type WorkspaceChange,
  type WorkspaceChangesList,
} from "../core/workspace-changes.ts";
import { workObject } from "../core/work-object.ts";
import { commitPair, comparisonDraft, type StartComparison } from "./git-comparison.ts";
import { GitSync } from "./git-sync.tsx";
import { GitChangesSplit, GitLayout, GitSplit, useGitLayout } from "./git-layout.tsx";
import { GitFileSwitcher } from "./git-file-switcher.tsx";
import { ProjectFolder } from "./project-folder.tsx";
import { workspaceHistory, type HostState } from "./api.ts";
import { projectPath, useViewRoot } from "./view-root.ts";
import { GitHistory, GIT_WORKING_COPY_ID } from "./git-history.tsx";
import { buildPathTree, statusLabels } from "./git-path-tree.ts";
import { RefBrowser } from "./git-refs.tsx";
import { Copy } from "./controls.tsx";
import { GitWorkingTree, useDirectoryFolds } from "./git-working-tree.tsx";
import { CodebaseGlyph, GitGlyph } from "./marks.tsx";
import { CommitLinks } from "./git-commit-links.tsx";
import { go, paths } from "./route.ts";
import { When } from "./shell.tsx";
import { SplitPanes } from "./split-panes.tsx";
import { TreeList } from "./tree-list.tsx";
import { ViewContext } from "./views/host.tsx";
import {
  ChangeReview,
  ChangeStatus,
  PatchReading,
  ResolvedRevisions,
  RevisionControls,
  useChangeContext,
  useChangeReadings,
} from "./workspace-changes.tsx";
import "./git-workspace.css";

type Changes = ReturnType<typeof useChangeReadings>;
const gitPanes = ["References", "History", "Details"] as const;
type GitPane = (typeof gitPanes)[number];
const short = (id: string) => id.slice(0, 8);

type GitReading = {
  scope: string | undefined;
  pair: RevisionPair;
  file: string | null;
  flat: boolean;
  graph: boolean;
  overview: boolean;
};

// Like the workspace deck, keep only an opaque token in browser history. Never
// reuse a patch, a working tree snapshot or a pending action on the return trip.
let lastReview: { root: string; token: string; reading: GitReading } | undefined;
function rememberReview(root: string, reading: GitReading) {
  const token = crypto.randomUUID();
  history.replaceState({ ...history.state, gitReview: token }, "");
  lastReview = { root, token, reading };
}
function returningReview(root: string) {
  return lastReview?.root === root && lastReview.token === history.state?.gitReview ? lastReview.reading : undefined;
}

// Keep captured patches pinned, including open review drafts. Only an explicit
// refresh re-captures them. Polls reuse the same read as the initial history load.
function watchHistory(
  root: string,
  scope: string | undefined,
  element: React.RefObject<HTMLElement | null>,
  receive: (value?: WorkspaceHistory, error?: string) => void,
) {
  let current = true;
  let reading = false;
  let timer: number;
  const schedule = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(poll, 15_000);
  };
  async function read() {
    reading = true;
    try {
      const value = await workspaceHistory(root, scope);
      if (current) receive(value);
    } catch (error) {
      if (current) receive(undefined, error instanceof Error ? error.message : String(error));
    } finally {
      reading = false;
      if (current) schedule();
    }
  }
  function poll() {
    if (reading || !current) return;
    if (document.hidden || !element.current?.getClientRects().length) return schedule();
    void read();
  }
  void read();
  document.addEventListener("visibilitychange", poll);
  return () => {
    current = false;
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", poll);
  };
}

function useHistory(body: React.RefObject<HTMLDivElement | null>, target?: string, embedded = false) {
  const root = useViewRoot();
  const [back, setBack] = useState(() => (embedded ? undefined : returningReview(root)));
  const [scope, setScope] = useState(back ? back.scope : target);
  const [trail, setTrail] = useState<{ scope: string | undefined; id: string | undefined }[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState<WorkspaceHistory>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    setBusy(true);
    setError(undefined);
    let opening = !!target && !back;
    return watchHistory(root, scope, body, (value, problem) => {
      // Deep links start at an immutable object, not a branch, tag, prefix or
      // first-page match. Only mount a comparison after Git confirms its ID.
      if (value && opening) {
        const entry = value.commits.find((c) => c.id === target);
        if (value.scope !== target || !entry) {
          setError("Git did not return that exact commit.");
          setBusy(false);
          return;
        }
        opening = false;
        setBack({ scope, pair: commitPair(entry), file: null, flat: false, graph: false, overview: true });
      }
      if (value) setData(value);
      setError(problem);
      setBusy(false);
    });
  }, [root, scope, refresh]);
  return { root, back, data, error, busy, scope, setScope, trail, setTrail, refresh: () => setRefresh((n) => n + 1) };
}

export function HistoryScope({
  history,
  all,
  older,
}: {
  history: WorkspaceHistory;
  all: () => void;
  older: (id: string) => void;
}) {
  // The parent IDs of the loaded boundary, not arbitrary offsets into a moving log.
  const loaded = new Set(history.commits.map((c) => c.id));
  const boundary = [...new Set(history.commits.flatMap((c) => c.parents).filter((p) => !loaded.has(p)))];
  if (!history.scope && !history.truncated && !boundary.length) return null;
  return (
    <footer className="git-history-boundary">
      {history.scope && (
        <button className="link" onClick={all}>
          All branches
        </button>
      )}
      <span className="fact-line">
        {history.truncated
          ? `${history.commits.length} loaded · History continues`
          : boundary.length
            ? "Parent outside local history"
            : `History from ${short(history.scope ?? "")}`}
      </span>
      {history.truncated &&
        boundary.map((id) => (
          <button
            key={id}
            data-older={id}
            className="btn small"
            onClick={() => older(id)}
            title={`Browse ancestors from ${id}`}
          >
            Older · {short(id)}
          </button>
        ))}
    </footer>
  );
}

const authoredAt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
});

function CommitHeading({
  commit,
  changes,
  beforeTime,
}: {
  commit: GitCommit;
  changes: Changes;
  beforeTime: () => void;
}) {
  return (
    <div className="git-commit-heading">
      <h2 title={commit.subject}>{commit.subject || "(no subject)"}</h2>
      <div className="git-commit-author">
        <bdi title={commit.author}>{commit.author}</bdi>
        <span title={`Authored ${commit.date}`}>
          {Number.isNaN(Date.parse(commit.date)) ? commit.date : authoredAt.format(new Date(commit.date))}
        </span>
      </div>
      {commit.body && (
        <details className="git-commit-body">
          <summary>Description</summary>
          <p>{commit.body}</p>
        </details>
      )}
      <dl className="git-commit-facts">
        <dt>Commit</dt>
        <dd>
          <code title={commit.id}>{short(commit.id)}</code>
          <Copy value={commit.id} label="Copy commit ID" />
        </dd>
        {commit.committedAt && commit.date !== commit.committedAt && (
          <>
            <dt>Committed</dt>
            <dd>
              <time dateTime={commit.committedAt}>{commit.committedAt.replace("T", " ")}</time>
            </dd>
          </>
        )}
        <dt>{commit.parents.length > 1 ? "Parents" : "Parent"}</dt>
        <dd>
          {commit.parents.length ? (
            commit.parents.map((parent, index) => (
              <button
                key={parent}
                className="btn small"
                aria-pressed={changes.requested?.base === parent}
                title={`Compare parent ${index + 1} (${parent}) → ${commit.id}`}
                onClick={() => changes.compare({ base: parent, target: commit.id })}
              >
                {commit.parents.length > 1 && `${index + 1} · `}
                {short(parent)}
              </button>
            ))
          ) : (
            <span>Initial commit</span>
          )}
        </dd>
      </dl>
      <CommitLinks commit={commit} beforeTime={beforeTime} />
    </div>
  );
}

const listingOf = (changes: Changes) => (changes.listing && "value" in changes.listing ? changes.listing.value : null);
const matchingFiles = (value: WorkspaceChangesList | null, filter: string) =>
  value?.files.filter((item) => item.path.toLowerCase().includes(filter.trim().toLowerCase())) ?? [];

function FileListing({
  matching,
  value,
  changes,
  flat,
}: {
  flat: boolean;
  matching: WorkspaceChange[];
  value: WorkspaceChangesList;
  changes: Changes;
}) {
  const tree = buildPathTree(matching);
  const folds = useDirectoryFolds(changes.filter, changes.file, tree.folders);
  if (!matching.length)
    return <p className="git-empty">{value.files.length ? "No matching paths." : "No changes in this comparison."}</p>;
  return (
    <TreeList
      key={`${value.revisions?.base}:${value.revisions?.target}`}
      {...folds}
      label="Changed file tree"
      className="git-file-tree"
      items={
        flat
          ? matching.map(({ path, status }) => ({
              id: path,
              label: path,
              marker: status,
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

function changeCount(value: WorkspaceChangesList | null, matching: number, filter: string) {
  return value ? `${filter.trim() ? `${matching} / ` : ""}${value.files.length}${value.truncated ? "+" : ""}` : "—";
}

function FileFilter({ changes, flat, toggle }: { changes: Changes; flat: boolean; toggle: () => void }) {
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
          const match = matchingFiles(listingOf(changes), changes.filter)[0];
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

function ListingStatus({ changes }: { changes: Changes }) {
  return (
    <>
      {changes.waitingForRevisions && <p className="git-empty">No comparison selected.</p>}
      {changes.listing && "error" in changes.listing && (
        <p className="view-error" role="alert">
          {changes.listing.error}
        </p>
      )}
      {!changes.listing && !changes.waitingForRevisions && (
        <p className="git-empty" role="status">
          Reading changed files…
        </p>
      )}
    </>
  );
}

export function ChangedFiles({
  changes,
  selection,
}: {
  changes: Changes;
  selection: Pick<Selection, "flat" | "setFlat">;
}) {
  const { flat, setFlat } = selection;
  const value = listingOf(changes);
  const matching = matchingFiles(value, changes.filter);
  return (
    <section className="git-files" aria-label="Files in comparison">
      <header className="git-pane-title label">
        <span>
          {changeCount(value, matching.length, changes.filter)} {value?.files.length === 1 ? "file" : "files"}
        </span>
      </header>
      {!changes.waitingForRevisions && <FileFilter changes={changes} flat={flat} toggle={() => setFlat(!flat)} />}
      <ListingStatus changes={changes} />
      {value && (
        <>
          <FileListing flat={flat} matching={matching} value={value} changes={changes} />
          {value.truncated && <p className="fact-line git-empty">First {value.files.length} paths</p>}
          <footer className="git-file-footer fact-line">
            Read <When at={value.readAt} />
          </footer>
        </>
      )}
    </section>
  );
}

function DiffFileTitle({ changes, pickFile }: { changes: Changes; pickFile: () => void }) {
  const value = listingOf(changes);
  const path = changes.file ?? "";
  const status = value?.files.find((item) => item.path === path)?.status;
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
        <ChangeStatus status={status} />
        <span title={changeSourceLabel[changes.source]}>{changeSourceLabel[changes.source].split(" · ")[0]}</span>
      </div>
    </div>
  );
}

function DiffFileSteps({
  changes,
  filter,
  step,
}: {
  changes: Changes;
  filter: string;
  step: (direction: number) => void;
}) {
  const value = listingOf(changes);
  const matching = matchingFiles(value, filter);
  const index = matching.findIndex((item) => item.path === changes.file);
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

function DiffPane({
  changes,
  selection,
  toggle,
  filter,
  close,
  pickFile,
  step,
}: {
  pickFile: () => void;
  step: (direction: number) => void;
  changes: Changes;
  selection: Selection;
  toggle: () => void;
  filter: string;
  close: () => void;
}) {
  const back = useRef<HTMLButtonElement>(null);
  const { expanded, graph, setGraph } = selection;
  const patch = currentPatchOf(changes);
  // Revisiting an unchanged capture should return to the same passage. Never
  // use a remembered scroll position for a different revision of the file.
  const positions = useRef(new Map<string, { left: number; top: number }>());
  useLayoutEffect(() => {
    const scroll = back.current?.closest(".git-diff-pane")?.querySelector<HTMLElement>(".d-captured-scroll");
    if (!patch || !scroll) return;
    const key = JSON.stringify([patch.file, patch.revision]);
    const saved = positions.current.get(key);
    if (saved) scroll.scrollTo(saved);
    const remember = () => {
      const readings = positions.current;
      readings.delete(key);
      readings.set(key, { top: scroll.scrollTop, left: scroll.scrollLeft });
      if (readings.size > 50) readings.delete(readings.keys().next().value!);
    };
    scroll.addEventListener("scroll", remember, { passive: true });
    return () => scroll.removeEventListener("scroll", remember);
  }, [patch]);
  useLayoutEffect(() => {
    const pane = back.current?.closest(".git-diff-pane");
    if (patch && pane && document.activeElement === pane) focusDiff(pane.parentElement);
  }, [patch]);
  useEffect(() => {
    if (!graph || expanded) return;
    const center = back.current?.closest(".git-center-pane");
    center?.querySelector('.git-graph-row[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [graph, expanded]);
  useEffect(() => {
    const button = back.current;
    if (button?.closest(".git-workspace-body > .split-panes[data-stacked]")) button.focus({ preventScroll: true });
  }, []);
  return (
    <section className="git-diff-pane" aria-label="Selected file diff" tabIndex={-1}>
      <header className="git-diff-title">
        <button
          className="btn small git-back-history"
          ref={back}
          aria-label="Back to History and files"
          title="Back to History and files (Esc)"
          aria-keyshortcuts="Escape"
          onClick={close}
        >
          <span aria-hidden="true">←</span>
          <span className="git-diff-back-wide">History</span>
          <span className="git-diff-back-narrow">Files</span>
        </button>
        <DiffFileTitle changes={changes} pickFile={pickFile} />
        <div className="git-diff-nav" role="group" aria-label="Changed file navigation">
          <DiffFileSteps changes={changes} filter={filter} step={step} />
          <button
            className="btn small git-graph-diff"
            aria-pressed={graph}
            onClick={() => {
              if (!graph && selection.commit) return close();
              setGraph(!graph);
              focusDiff(back.current?.closest(".git-patch-slot") ?? null);
            }}
            title={graph ? "Review files at full height (Enter on a commit)" : "Show history alongside changes (Esc)"}
            aria-label="Graph"
          >
            <GitGlyph />
            <span>{graph ? "Review" : "History"}</span>
          </button>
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
      <div className="git-diff-scroll">
        <PatchReading reading={changes.patch} />
      </div>
    </section>
  );
}

function stagedRecapture(changes: Changes, history: WorkspaceHistory | undefined) {
  if (changes.source !== "staged" || !changes.file || !history?.mutationState) return;
  const previous = listingOf(changes);
  if (!previous || sameMutationState(previous.mutationState, history.mutationState)) return;
  return changes.refresh;
}

function GitDetails({ selection, changes }: { selection: Selection; changes: Changes }) {
  const { selected, refresh, refreshKey } = selection;
  const working = selected === GIT_WORKING_COPY_ID;
  return (
    <aside className="git-details" aria-label="Git selection details">
      <div className="git-detail-content" hidden={!working}>
        <GitWorkingTree
          recapture={stagedRecapture(changes, selection.historyData)}
          history={selection.historyData}
          unavailable={selection.unavailable}
          active={working}
          source={changes.source}
          file={changes.file}
          onSelect={changes.selectWorktree}
          refreshKey={refreshKey}
          filter={selection.workFilter}
          onFilter={selection.setWorkFilter}
          onChanged={refresh}
        />
      </div>
      <div className="git-detail-content" hidden={working}>
        <ChangedFiles changes={changes} selection={selection} />
      </div>
    </aside>
  );
}

function useGitSelection(
  history: ReturnType<typeof useHistory>,
  changes: Changes,
  body: React.RefObject<HTMLDivElement | null>,
) {
  const { root, back, data } = history;
  const [flat, setFlat] = useState(back?.flat ?? false);
  const [overview, setOverview] = useState(back?.overview ?? true);
  const layout = useGitLayout(back?.graph);
  const [pane, showPane] = useState<GitPane>();
  const graph = layout.focus !== "review";
  const setGraph = (visible: boolean) => layout.setFocus(visible ? undefined : "review");
  const [selected, setSelected] = useState<string | null>(() => back?.pair.target ?? GIT_WORKING_COPY_ID);
  const [commit, setCommit] = useState<GitCommit>();
  const [pending, setPending] = useState(() => back && { id: back.pair.target, scope: back.scope });
  const [expanded, setExpanded] = useState(false);
  const [workFilter, setWorkFilter] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (!changes.file) setExpanded(false);
  }, [changes.file]);
  // Choose the opening surface once. Refreshes must not navigate away from a draft.
  const initial = useRef(!back);
  const preview = useRef<string | null>(null);
  const selectCommit = (entry: GitCommit) => {
    preview.current = entry.id;
    setSelected(entry.id);
    setCommit(entry);
    changes.compare(commitPair(entry));
    setExpanded(false);
  };
  useEffect(() => {
    if (!data || !initial.current) return;
    initial.current = false;
    if (changes.file || workFilter) return;
    const clean = Object.values(data.workingTree).every((n) => n === 0);
    if (!layout.openDefault(clean) || !clean || pane) return;
    showPane("History");
    const first = data.commits.find((entry) => entry.id === data.head) ?? data.commits[0];
    if (first) selectCommit(first);
  }, [data]);
  useEffect(() => {
    if (layout.focus === "history" || !changes.listing || !preview.current || preview.current !== selected) return;
    preview.current = null;
    const first = listingOf(changes)?.files[0];
    if (first && !changes.file && !body.current?.querySelector(":scope > .split-panes[data-stacked]"))
      changes.select(first.path);
  }, [changes.listing, layout.focus]);
  useEffect(() => {
    if (!pending || !data || data.scope !== pending.scope) return;
    const entry = data.commits.find((c) => c.id === pending.id);
    if (entry && entry.id === selected) setCommit(entry);
    else if (entry) selectCommit(entry);
    else if (pending.scope !== pending.id) {
      // New commits can push the old selection outside the first page.
      setPending({ ...pending, scope: pending.id });
      history.setScope(pending.id);
      return;
    }
    setPending(undefined);
  }, [data, pending]);
  const select = (id: string) => {
    initial.current = false;
    preview.current = null;
    if (id === selected) {
      if (id === GIT_WORKING_COPY_ID) changes.clearFile();
      else if (!changes.file) {
        const first = matchingFiles(listingOf(changes), changes.filter)[0];
        if (first) changes.select(first.path);
        else if (!changes.listing) preview.current = id;
      }
      return;
    }
    setPending(undefined);
    setExpanded(false);
    if (id === GIT_WORKING_COPY_ID) {
      setSelected(id);
      setCommit(undefined);
      changes.selectSource("unstaged");
      return;
    }
    const entry = data?.commits.find((c) => c.id === id);
    if (entry) selectCommit(entry);
  };
  const scope = (id: string) => {
    if (history.busy || id === history.scope) return;
    history.setTrail((old) => [...old, { scope: data?.scope, id: commit?.id ?? data?.commits[0]?.id }]);
    setPending({ id, scope: id });
    history.setScope(id);
  };
  const all = () => {
    history.setTrail([]);
    setPending(data?.head ? { id: data.head, scope: undefined } : undefined);
    history.setScope(undefined);
  };
  const newer = () => {
    const last = history.trail.at(-1);
    if (!last) return all();
    history.setTrail((entries) => entries.slice(0, -1));
    history.setScope(last.scope);
    setPending(last.id ? { id: last.id, scope: last.scope } : undefined);
  };
  const [draft, setDraft] = useState<RevisionPair>({ base: "", target: "" });
  const compare: StartComparison = (id, side) => {
    if (!data) return;
    initial.current = false;
    preview.current = null;
    setPending(undefined);
    setDraft(comparisonDraft(data, selected === null ? draft : changes.requested, id, side));
    setSelected(null);
    setCommit(undefined);
    setExpanded(false);
    if (selected === null && !id) changes.clearFile();
    else changes.selectSource("revisions");
  };
  const refresh = () => {
    setRefreshKey((n) => n + 1);
    history.refresh();
    changes.refresh();
  };
  const beforeTime = () => {
    if (!commit || changes.requested?.target !== commit.id) return;
    rememberReview(root, {
      scope: data?.scope,
      pair: changes.requested,
      file: changes.file,
      graph,
      flat,
      overview,
    });
  };
  return {
    historyData: data,
    unavailable: history.busy || !!history.error,
    pane: pane ?? "Details",
    showPane,
    beforeTime,
    newer,
    graph,
    setGraph,
    flat,
    setFlat,
    overview,
    setOverview,
    selected,
    commit,
    select,
    scope,
    all,
    compare,
    draft,
    setDraft,
    refresh,
    refreshKey,
    expanded,
    setExpanded,
    workFilter,
    setWorkFilter,
    layout,
  };
}
type Selection = ReturnType<typeof useGitSelection>;

function ComparisonSummary({
  history,
  changes,
  selection,
}: {
  history: WorkspaceHistory | undefined;
  changes: Changes;
  selection: Selection;
}) {
  const revisions = listingOf(changes)?.revisions;
  if (!history) return null;
  return (
    <>
      <RevisionControls
        history={history}
        pair={selection.draft}
        edit={(pair) => {
          selection.setDraft(pair);
          if (changes.requested) changes.selectSource("revisions");
        }}
        compare={changes.compare}
      />
      {revisions && (
        <details className="git-comparison-result">
          <summary>
            Resolved · {revisions.base === emptyTreeBase ? "Empty tree" : short(revisions.base)} →{" "}
            {short(revisions.target)}
          </summary>
          <ResolvedRevisions pair={revisions} />
        </details>
      )}
    </>
  );
}

function SelectionSummary({
  history,
  changes,
  selection,
}: {
  history: WorkspaceHistory | undefined;
  changes: Changes;
  selection: Selection;
}) {
  return (
    <div className="git-detail-summary">
      {selection.selected === null ? (
        <ComparisonSummary history={history} changes={changes} selection={selection} />
      ) : selection.commit ? (
        <CommitHeading
          key={selection.commit.id}
          commit={selection.commit}
          changes={changes}
          beforeTime={selection.beforeTime}
        />
      ) : null}
    </div>
  );
}

function HistoryPane({
  history,
  selection,
  open,
}: {
  history: ReturnType<typeof useHistory>;
  selection: Selection;
  open: (id: string) => void;
}) {
  const { data } = history;
  const { selected, select, all, scope } = selection;
  return (
    <div className="git-history-pane">
      {data && (
        <GitHistory
          workingCopy={false}
          onOpen={open}
          browseTip={scope}
          loading={history.busy}
          onCompare={selection.compare}
          comparison={selected === null ? selection.draft : undefined}
          scopeActions={
            history.scope && (
              <button
                type="button"
                className="btn small git-newer"
                disabled={history.busy}
                title="Return to the previous history range"
                onClick={selection.newer}
              >
                ← {history.trail.length ? "Newer" : "All branches"}
              </button>
            )
          }
          footer={<HistoryScope history={data} all={all} older={scope} />}
          actions={
            <>
              <button
                type="button"
                className="btn small git-compare"
                aria-label="Compare"
                title="Compare revisions · C on a commit · Shift+B sets From, Shift+T sets To"
                aria-pressed={selected === null}
                onClick={() => {
                  selection.compare();
                }}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M4 5v6l2 2h2M12 11V5l-2-2H8" />
                  <circle cx="4" cy="3" r="1.75" />
                  <circle cx="12" cy="13" r="1.75" />
                </svg>
                Compare
              </button>
              <button
                type="button"
                className="btn small git-chat"
                aria-label="Toggle composer"
                title="Toggle composer"
                onClick={() => window.dispatchEvent(new Event("toggle-draft"))}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M2 2h9v7H6l-3 2V9H2zM7 11v1h4l3 2V6h-1" />
                </svg>
              </button>
            </>
          }
          overview={selection.overview}
          setOverview={selection.setOverview}
          commits={data.commits}
          truncated={data.truncated}
          refs={data.refs}
          head={data.head}
          currentBranch={data.currentBranch}
          selected={selected}
          onSelect={select}
        />
      )}

      {!data && !history.error && (
        <p className="git-empty" role="status">
          Reading Git history…
        </p>
      )}
      {history.error && (
        <p role="alert" className="view-error git-empty">
          {history.error}
        </p>
      )}
    </div>
  );
}

function RepoIdentity({
  state,
  data,
  selected,
}: {
  state: HostState;
  data: WorkspaceHistory | undefined;
  selected: Selection["selected"];
}) {
  const folder = useViewRoot();
  return (
    <div className="git-repo-identity">
      <h1>Git changes</h1>
      <div className="git-repo-name" title={data && `Repository: ${data.root}`}>
        <ProjectFolder state={state} />
      </div>
      {data && data.root !== folder && selected === GIT_WORKING_COPY_ID && (
        <span className="git-repo-scope git-ellipsis" title={data.root}>
          Whole repo: {data.root.split("/").at(-1) || "/"}
        </span>
      )}
      {data && !data.currentBranch && (
        <div className="git-branch-label">
          <GitGlyph /> {data.head ? `Detached · ${short(data.head)}` : "No branch"}
        </div>
      )}
    </div>
  );
}

function RepoBar({
  state,
  history,
  selection,
  showDetails,
  showHistory,
}: {
  history: ReturnType<typeof useHistory>;
  selection: Selection;
  state: HostState;
  showDetails: () => void;
  showHistory: () => void;
}) {
  const { data } = history;
  const { selected, select } = selection;

  return (
    <header className="git-repo-bar">
      <RepoIdentity state={state} data={data} selected={selected} />
      <div className="git-repo-actions" role="group" aria-label="Repository actions">
        <button
          className="btn small git-show-history"
          aria-pressed={!!selection.commit}
          disabled={!data?.commits.length}
          onClick={() => {
            showHistory();
            if (!selection.commit && data?.commits[0]) select(data.commits[0].id);
          }}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 2v5h5M2 7a6 6 0 1 1 1 4M8 4v4l3 2" />
          </svg>
          Log{" "}
          <span className="count">
            {data?.commits.length}
            {data?.truncated ? "+" : ""}
          </span>
        </button>
        <button
          className="btn small git-show-work"
          aria-label="Working tree"
          aria-pressed={selected === GIT_WORKING_COPY_ID}
          onClick={() => {
            showDetails();
            select(GIT_WORKING_COPY_ID);
          }}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M6 2h5l3 3v7H6zM10 2v4h4M3 5v9h8" />
          </svg>
          Working tree{" "}
          <span className="count">
            {data &&
              (Object.values(data.workingTree).some((n) => n === null)
                ? "—"
                : Object.values(data.workingTree).reduce<number>((sum, n) => sum + (n ?? 0), 0))}
          </span>
        </button>
      </div>
    </header>
  );
}

function RepoFooter({ history }: { history: ReturnType<typeof useHistory> }) {
  const { data, busy } = history;
  const base = useViewRoot();
  const root = data?.root ?? base;
  return (
    <footer className="git-repo-footer fact-line">
      <button
        className="btn small git-codebase-link"
        title="Open project in Codebase"
        aria-label="Open project in Codebase"
        onClick={() => go(projectPath(paths.codebase, base))}
      >
        <CodebaseGlyph />
        <span>Codebase</span>
      </button>
      <span className="git-ellipsis" title={`${root}${data ? ` · History read ${data.readAt}` : ""}`}>
        {busy ? "Reading…" : `${data?.shallow ? "Shallow · " : ""}${root.split("/").at(-1) || "/"}`}
      </span>
    </footer>
  );
}

const currentPatchOf = (changes: Changes) =>
  changes.patch && "value" in changes.patch ? changes.patch.value : undefined;

function focusDiff(root: Element | null) {
  const pane = root?.querySelector<HTMLElement>(".git-diff-pane");
  (pane?.querySelector<HTMLElement>(".rv-diff") ?? pane)?.focus({ preventScroll: true });
}

function useFileNavigation(changes: Changes, selection: Selection, body: React.RefObject<HTMLDivElement | null>) {
  const [picking, setPicking] = useState(false);
  const pickFile = () => setPicking(true);
  const filter = selection.selected === GIT_WORKING_COPY_ID ? selection.workFilter : changes.filter;
  const list = listingOf(changes);
  const openFile = (path: string) => {
    if (path === changes.file) return focusDiff(body.current);
    // Hold focus on a stable node until the newly captured patch mounts.
    body.current?.querySelector<HTMLElement>(".git-diff-pane")?.focus({ preventScroll: true });
    changes.select(path);
  };
  const step = (by: number) => {
    const matching = matchingFiles(list, filter);
    const at = matching.findIndex((item) => item.path === changes.file);
    const next = matching[at < 0 ? (by > 0 ? 0 : matching.length - 1) : at + by];
    if (next) openFile(next.path);
  };
  const switcher = picking && list && changes.file && (
    <GitFileSwitcher
      files={list.files}
      path={changes.file}
      choose={(path) => {
        if (filter.trim() && !path.toLowerCase().includes(filter.trim().toLowerCase())) {
          if (selection.selected === GIT_WORKING_COPY_ID) selection.setWorkFilter("");
          else changes.setFilter("");
        }
        openFile(path);
      }}
      close={() => setPicking(false)}
    />
  );
  return { filter, step, pickFile, switcher, list };
}

function shortcutTarget(event: KeyboardEvent<HTMLElement>) {
  const target = event.target;
  if (
    !(target instanceof HTMLElement) ||
    event.nativeEvent.isComposing ||
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    target.closest(
      "input,textarea,select,[contenteditable=true],dialog,[popover],.git-author-panel,.git-worktree-commit,.git-worktree-feedback",
    )
  )
    return;
  return target;
}

function canLeaveDiff(target: HTMLElement) {
  return target.closest(".git-lower") && !target.closest(".rv-diff:has(.rv-pick,.rv-editor)");
}

function closeEvidence(root: HTMLElement | null) {
  const details = root?.querySelector<HTMLDetailsElement>(".d-evidence[open]");
  if (!details) return false;
  details.open = false;
  details.querySelector("summary")?.focus();
  return true;
}

export function GitWorkspace({ state }: { state: HostState }) {
  const commits = new URLSearchParams(location.search).getAll("commit");
  const target = commits[0]?.toLowerCase();
  const ref = `git:${target}`;
  if (commits.length > 1 || (target !== undefined && workObject(ref)?.id !== ref))
    return (
      <p className="git-empty" role="alert">
        Use one full Git commit ID.
      </p>
    );
  return <GitVisit key={target} state={state} target={target} />;
}

export function GitVisit({
  state,
  target,
  embedded = false,
}: {
  state: HostState;
  target: string | undefined;
  embedded?: boolean;
}) {
  const body = useRef<HTMLDivElement>(null);
  const history = useHistory(body, target, embedded);
  if (target && !history.back)
    return (
      <div className="git-commit-lookup" ref={body}>
        <ProjectFolder state={state} />
        <code>{target}</code>
        {history.error ? (
          <>
            <div role="alert">
              <strong>Could not open this commit in the selected project.</strong>
              <p>Check the project folder and whether the commit is available locally.</p>
              <details>
                <summary>Git response</summary>
                <code>{history.error}</code>
              </details>
            </div>
            <button className="btn" onClick={history.refresh}>
              Retry
            </button>
            <button className="link" onClick={() => go(projectPath(paths.changes, history.root))}>
              Browse Git changes
            </button>
          </>
        ) : (
          <p role="status">Reading commit…</p>
        )}
      </div>
    );
  return <GitWorkbench state={state} body={body} history={history} />;
}

function GitWorkbench({
  state,
  body,
  history,
}: {
  state: HostState;
  body: React.RefObject<HTMLDivElement | null>;
  history: ReturnType<typeof useHistory>;
}) {
  const context = useChangeContext(null);
  const changes = useChangeReadings(history.back);
  const selection = useGitSelection(history, changes, body);
  const { selected, select, scope, all, expanded, setExpanded, layout } = selection;
  const { data } = history;
  const paneNav = useRef<HTMLDivElement>(null);
  const { pane, showPane } = selection;
  const isNarrow = () => !!body.current?.querySelector(":scope > .split-panes[data-stacked]");
  const reviewIntent = useRef<string | null>(null);
  const selectHistory = (id: string) => {
    reviewIntent.current = null;
    select(id);
    showPane("Details");
    if (isNarrow()) paneNav.current?.querySelector<HTMLButtonElement>("button:last-child")?.focus();
  };
  useEffect(() => {
    // An external jump can open a folded ancestor in the tree's own effect.
    const frame = requestAnimationFrame(() => {
      const row = body.current?.querySelector(
        '.git-detail-content:not([hidden]) [role="treeitem"][aria-selected="true"]',
      );
      if (row && !isNarrow()) row.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [changes.file, changes.listing, expanded]);
  const close = () => {
    selection.setGraph(true);
    if (isNarrow()) showPane("Details");
    const details = body.current?.querySelector(".git-detail-content:not([hidden])");
    const row = details?.querySelector('[role="treeitem"][aria-selected="true"]');
    const target = row?.closest<HTMLElement>('[role="tree"]') ?? details?.querySelector("input");
    changes.clearFile();
    requestAnimationFrame(() => {
      target?.focus({ preventScroll: true });
      if (isNarrow()) (row ?? target)?.scrollIntoView({ block: "nearest" });
    });
  };
  const enterReview = () => {
    selection.setGraph(false);
    requestAnimationFrame(() => focusDiff(body.current));
  };
  const openCommit = (id: string) => {
    selectHistory(id);
    if (isNarrow()) return;
    if (layout.focus === "history") layout.setFocus("review");
    if (id === selected && changes.file) {
      enterReview();
    } else reviewIntent.current = id;
  };
  useEffect(() => {
    if (!reviewIntent.current || reviewIntent.current !== selected || !changes.listing) return;
    if (changes.file) {
      enterReview();
      reviewIntent.current = null;
    } else if (!listingOf(changes)?.files.length) {
      reviewIntent.current = null;
      body.current?.querySelector<HTMLInputElement>(".git-files input")?.focus({ preventScroll: true });
    }
  }, [selected, changes.file, changes.listing]);
  const { filter, step, pickFile, switcher, list } = useFileNavigation(changes, selection, body);
  const backToHistory = () => {
    if (isNarrow() || !selection.commit) return close();
    setExpanded(false);
    selection.setGraph(true);
    requestAnimationFrame(() => {
      const row = body.current?.querySelector<HTMLElement>('.git-graph-row[aria-selected="true"]');
      if (!row) {
        close();
        return;
      }
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: "nearest" });
    });
  };
  const fileShortcut = (key: string, target: HTMLElement) => {
    if (key === "Escape" && canLeaveDiff(target)) backToHistory();
    else if ((key === "[" || key === "]") && !target.closest(".git-worktree")) step(key === "]" ? 1 : -1);
    else if (key === "g" && list?.files.length) pickFile();
    else return false;
    return true;
  };
  const shortcut = (key: string, target: HTMLElement) => {
    if (key === "Escape" && target.closest(".git-diff-pane") && closeEvidence(body.current)) return true;
    if (key === "f" && target.closest(".git-center-history")) {
      body.current?.querySelector<HTMLInputElement>(".git-history-search input")?.focus();
      return true;
    }
    if (!changes.file || !target.closest(".git-center-pane:not([data-focus=history])")) return false;
    return fileShortcut(key, target);
  };
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    const target = shortcutTarget(event);
    if (!target || !shortcut(event.key, target)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const diff =
    changes.file !== null ? (
      <DiffPane
        changes={changes}
        selection={selection}
        toggle={() => setExpanded(!expanded)}
        filter={filter}
        close={backToHistory}
        step={step}
        pickFile={pickFile}
      />
    ) : null;
  return (
    <ViewContext.Provider value={context}>
      <section
        ref={layout.workspace}
        className="git-workspace"
        aria-label="Workspace Git changes"
        onKeyDownCapture={keys}
      >
        {switcher}
        <ChangeReview dir={context.dir} task={null} currentPatch={currentPatchOf(changes)} />
        <GitLayout
          sync={
            <GitSync
              afterSync={history.refresh}
              history={data}
              busy={history.busy}
              error={history.error}
              refresh={selection.refresh}
            />
          }
          layout={layout}
          expanded={expanded}
          restore={() => {
            reviewIntent.current = null;
            setExpanded(false);
          }}
        />
        <div className="git-pane-nav" ref={paneNav} role="group" aria-label="Git panes">
          {gitPanes.map((name) => (
            <button key={name} type="button" aria-pressed={pane === name} onClick={() => showPane(name)}>
              {name === "History" ? "Log" : name === "Details" ? "Diff" : name}
            </button>
          ))}
        </div>
        <div
          className="git-workspace-body"
          data-working={selected === GIT_WORKING_COPY_ID || undefined}
          ref={body}
          data-pane={pane}
          data-review={Boolean(diff) || undefined}
          data-expanded={Boolean(expanded && diff) || undefined}
        >
          <SplitPanes
            sizes={[1, 10]}
            minSizes={[245, 550]}
            labels={["References", "History and diff"]}
            fill
            collapsible="external"
            folded={layout.desktop && layout.folded}
            onFoldChange={layout.toggle}
            paneScroll={false}
            stackBelow={796}
          >
            <>
              <RepoBar
                state={state}
                history={history}
                selection={selection}
                showDetails={() => {
                  if (layout.focus === "history") layout.setFocus("review");
                  showPane("Details");
                }}
                showHistory={() => {
                  selection.setGraph(true);
                  showPane("History");
                }}
              />
              {data ? (
                <RefBrowser
                  history={data}
                  selection={selected}
                  all={all}
                  refresh={selection.refresh}
                  busy={history.busy || !!history.error}
                  select={(ref) => {
                    if (history.busy) return;
                    reviewIntent.current = null;
                    if (data.commits.some((c) => c.id === ref.commit)) select(ref.commit);
                    else scope(ref.commit);
                    // A ref click is a history navigation, never a checkout. Make the
                    // selected graph visible even in review-only or stacked layouts.
                    setExpanded(false);
                    selection.setGraph(true);
                    showPane("History");
                  }}
                />
              ) : (
                <header className="git-pane-title label">References</header>
              )}
              <RepoFooter history={history} />
            </>
            <div className="git-center-pane" data-focus={layout.focus}>
              <GitSplit
                columns={layout.direction === "columns"}
                history={
                  <div className="git-center-history">
                    <HistoryPane
                      history={history}
                      open={openCommit}
                      selection={{
                        ...selection,
                        select: selectHistory,
                        compare: (id, side) => {
                          reviewIntent.current = null;
                          layout.setFocus(undefined);
                          selection.compare(id, side);
                          showPane("Details");
                          if (!side || isNarrow())
                            requestAnimationFrame(() => {
                              body.current?.querySelector<HTMLInputElement>(".workspace-revisions input")?.focus();
                            });
                        },
                      }}
                    />
                  </div>
                }
                changes={
                  <>
                    <SelectionSummary history={data} changes={changes} selection={selection} />
                    <GitChangesSplit files={<GitDetails selection={selection} changes={changes} />} patch={diff} />
                  </>
                }
              />
            </div>
          </SplitPanes>
        </div>
      </section>
    </ViewContext.Provider>
  );
}
