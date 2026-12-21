import { useEffect, useRef, useState } from "react";
import {
  changeSourceLabel,
  emptyTreeBase,
  type GitCommit,
  type WorkspaceHistory,
  type WorkspaceChange,
  type WorkspaceChangesList,
} from "../core/workspace-changes.ts";
import { ProjectFolder } from "./project-folder.tsx";
import { workspaceHistory, type HostState } from "./api.ts";
import { useViewRoot } from "./view-root.ts";
import { GitHistory, GIT_WORKING_COPY_ID } from "./git-history.tsx";
import { buildPathTree } from "./git-path-tree.ts";
import { RefBrowser } from "./git-refs.tsx";
import { GitWorkingTree } from "./git-working-tree.tsx";
import { GitGlyph } from "./marks.tsx";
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

function useHistory() {
  const root = useViewRoot();
  const [scope, setScope] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState<WorkspaceHistory>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    let current = true;
    setBusy(true);
    setError(undefined);
    workspaceHistory(root, scope).then(
      (value) => {
        if (current) {
          setData(value);
          setBusy(false);
        }
      },
      (e: Error) => {
        if (current) {
          setError(e.message);
          setBusy(false);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [root, scope, refresh]);
  return { data, error, busy, scope, setScope, refresh: () => setRefresh((n) => n + 1) };
}

function HistoryScope({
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
  if (!history.scope && !history.truncated) return null;
  return (
    <footer className="git-history-boundary">
      {history.scope && (
        <button className="link" onClick={all}>
          All branches
        </button>
      )}
      <span className="fact-line">
        {history.truncated ? "History continues" : `History from ${short(history.scope ?? "")}`}
      </span>
      {history.truncated &&
        boundary.map((id) => (
          <button key={id} className="btn small" onClick={() => older(id)} title={`Browse ancestors from ${id}`}>
            Older · {short(id)}
          </button>
        ))}
    </footer>
  );
}

function CommitHeading({
  commit,
  changes,
  selectParent,
}: {
  commit: GitCommit;
  changes: Changes;
  selectParent: (parent: string) => void;
}) {
  return (
    <div className="git-commit-heading">
      <h2>{commit.subject || "(no subject)"}</h2>
      <div className="git-commit-author">
        <span className="git-avatar" aria-hidden="true">
          {commit.author.trim().slice(0, 1).toUpperCase() || "?"}
        </span>
        <span>
          {commit.author}
          <span className="fact-line">
            <When at={commit.date} />
          </span>
        </span>
      </div>
      {commit.body && <p className="git-commit-body">{commit.body}</p>}
      <dl className="git-commit-facts">
        <dt>Commit</dt>
        <dd>
          <code title={commit.id}>{short(commit.id)}</code>
          <button
            className="link"
            title="Copy commit ID"
            aria-label="Copy commit ID"
            onClick={() => void navigator.clipboard.writeText(commit.id).catch(() => {})}
          >
            Copy
          </button>
        </dd>
        <dt>{commit.parents.length > 1 ? "Parents" : "Parent"}</dt>
        <dd>
          {commit.parents.length ? (
            commit.parents.map((parent) => (
              <button
                key={parent}
                className="btn small"
                aria-pressed={changes.requested?.base === parent}
                title={parent}
                onClick={() => selectParent(parent)}
              >
                {short(parent)}
              </button>
            ))
          ) : (
            <span>Initial commit</span>
          )}
        </dd>
      </dl>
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
}: {
  matching: WorkspaceChange[];
  value: WorkspaceChangesList;
  changes: Changes;
}) {
  if (!matching.length)
    return <p className="git-empty">{value.files.length ? "No matching paths." : "No changes in this comparison."}</p>;
  return (
    <TreeList
      key={`${value.revisions?.base}:${value.revisions?.target}:${changes.filter}`}
      label="Changed file tree"
      className="git-file-tree"
      items={buildPathTree(matching).items}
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

function ChangedFiles({ changes }: { changes: Changes }) {
  const value = listingOf(changes);
  const matching = matchingFiles(value, changes.filter);
  return (
    <section className="git-files" aria-label="Files in comparison">
      <header className="git-pane-title label">
        <span>Changed files</span>
        <span className="count">{changeCount(value, matching.length, changes.filter)}</span>
      </header>
      {!changes.waitingForRevisions && (
        <div className="git-search">
          <input
            type="search"
            aria-label="Filter changed paths"
            placeholder="Filter files…"
            value={changes.filter}
            onChange={(e) => changes.setFilter(e.target.value)}
          />
        </div>
      )}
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
      {value && (
        <>
          <FileListing matching={matching} value={value} changes={changes} />
          {value.truncated && <p className="fact-line git-empty">First {value.files.length} paths</p>}
          <footer className="git-file-footer fact-line">
            Read <When at={value.readAt} />
          </footer>
        </>
      )}
    </section>
  );
}

function DiffPane({
  changes,
  expanded,
  toggle,
  filter,
  close,
}: {
  changes: Changes;
  expanded: boolean;
  toggle: () => void;
  filter: string;
  close: () => void;
}) {
  const value = listingOf(changes);
  const matching = matchingFiles(value, filter);
  const index = matching.findIndex((item) => item.path === changes.file);
  const path = changes.file ?? "";
  const status = value?.files.find((item) => item.path === path)?.status;
  const slash = path.lastIndexOf("/");
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = back.current;
    if (button?.closest(".split-panes[data-stacked]")) button.focus({ preventScroll: true });
  }, []);
  return (
    <section className="git-diff-pane" aria-label="Selected file diff">
      <header className="git-diff-title">
        <button
          className="btn small git-back-history"
          ref={back}
          aria-label="Back to History and files"
          onClick={close}
        >
          <span aria-hidden="true">←</span>
          <span className="git-diff-back-wide">History</span>
          <span className="git-diff-back-narrow">Files</span>
        </button>
        <div className="git-diff-file">
          <h3 title={path} aria-label={path}>
            {path.slice(slash + 1)}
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
        <div className="git-diff-nav" role="group" aria-label="Changed file navigation">
          <span className="count" aria-live="polite" title={index < 0 ? "File outside the current list" : undefined}>
            {index < 0 ? "—" : `${index + 1}/${matching.length}`}
          </span>
          <button
            className="btn small"
            aria-label="Previous changed file"
            disabled={index <= 0}
            onClick={() => changes.select(matching[index - 1]!.path)}
          >
            ↑
          </button>
          <button
            className="btn small"
            aria-label="Next changed file"
            disabled={index < 0 || index >= matching.length - 1}
            onClick={() => changes.select(matching[index + 1]!.path)}
          >
            ↓
          </button>
          <button className="btn small git-expand-diff" aria-pressed={expanded} onClick={toggle}>
            {expanded ? "Show files" : "Expand diff"}
          </button>
        </div>
      </header>
      <div className="git-diff-scroll">
        <PatchReading reading={changes.patch} />
      </div>
    </section>
  );
}

function GitDetails({ selection, changes }: { selection: Selection; changes: Changes }) {
  const { selected, commit, refresh, refreshKey } = selection;
  const working = selected === GIT_WORKING_COPY_ID;
  const value = listingOf(changes);
  return (
    <aside className="git-details" aria-label="Git selection details">
      <div className="git-detail-content" hidden={!working}>
        <GitWorkingTree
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
        <div className="git-detail-summary">
          {selected === null ? (
            <>
              <header className="git-pane-title label">Compare revisions</header>
              <RevisionControls compare={changes.compare} />
              {value?.revisions && <ResolvedRevisions pair={value.revisions} />}
            </>
          ) : commit ? (
            <CommitHeading
              commit={commit}
              changes={changes}
              selectParent={(parent) => changes.compare({ base: parent, target: commit.id })}
            />
          ) : null}
        </div>
        <ChangedFiles changes={changes} />
      </div>
    </aside>
  );
}

function useGitSelection(history: ReturnType<typeof useHistory>, changes: Changes) {
  const [selected, setSelected] = useState<string | null>(GIT_WORKING_COPY_ID);
  const [commit, setCommit] = useState<GitCommit>();
  const [pending, setPending] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const [workFilter, setWorkFilter] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [refsFolded, setRefsFolded] = useState(false);
  const [reviewRefsFolded, setReviewRefsFolded] = useState(true);
  useEffect(() => {
    if (!changes.file) {
      setExpanded(false);
      setReviewRefsFolded(true);
    }
  }, [changes.file]);
  const data = history.data;
  const selectCommit = (entry: GitCommit) => {
    setSelected(entry.id);
    setCommit(entry);
    changes.compare({ base: entry.parents[0] ?? emptyTreeBase, target: entry.id });
    setExpanded(false);
  };
  useEffect(() => {
    if (!pending || data?.scope !== pending) return;
    const entry = data.commits.find((c) => c.id === pending);
    if (entry) selectCommit(entry);
    setPending(undefined);
  }, [data, pending]);
  const select = (id: string) => {
    if (id === selected) {
      changes.clearFile();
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
    setPending(id);
    history.setScope(id);
  };
  const all = () => {
    setPending(undefined);
    history.setScope(undefined);
  };
  const compare = () => {
    if (selected === null) {
      changes.clearFile();
      return;
    }
    setPending(undefined);
    setSelected(null);
    setCommit(undefined);
    setExpanded(false);
    changes.selectSource("revisions");
  };
  const refresh = () => {
    setRefreshKey((n) => n + 1);
    history.refresh();
    changes.refresh();
  };
  return {
    selected,
    commit,
    select,
    scope,
    all,
    compare,
    refresh,
    refreshKey,
    expanded,
    setExpanded,
    workFilter,
    setWorkFilter,
    refsFolded,
    setRefsFolded,
    reviewRefsFolded,
    setReviewRefsFolded,
  };
}
type Selection = ReturnType<typeof useGitSelection>;

function HistoryPane({ history, selection }: { history: ReturnType<typeof useHistory>; selection: Selection }) {
  const { data } = history;
  const { selected, select, all, scope } = selection;
  return (
    <div className="git-history-pane">
      <header className="git-pane-title label">
        <span>History</span>
        {data && (
          <span className="count">
            {data.commits.length}
            {data.truncated && "+"}
          </span>
        )}
      </header>
      {data && (
        <GitHistory
          commits={data.commits}
          refs={data.refs}
          head={data.head}
          currentBranch={data.currentBranch}
          selected={selected}
          onSelect={select}
        />
      )}
      {data && <HistoryScope history={data} all={all} older={scope} />}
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

function branchName(data: WorkspaceHistory) {
  return data.currentBranch ?? (data.head ? `Detached · ${short(data.head)}` : "No branch");
}

function RepoBar({
  state,
  history,
  selection,
  showDetails,
}: {
  history: ReturnType<typeof useHistory>;
  selection: Selection;
  state: HostState;
  showDetails: () => void;
}) {
  const { data } = history;
  const { selected, select, compare, refresh } = selection;
  const folder = useViewRoot();

  return (
    <header className="git-repo-bar">
      <div className="git-repo-identity">
        <GitGlyph />
        <div className="git-repo-name">
          <h1>
            <ProjectFolder state={state} />
          </h1>
          {data && data.root !== folder && (
            <span className="git-ellipsis" title={data.root}>
              Whole repo: {data.root.split("/").at(-1) || "/"}
            </span>
          )}
          {data && (
            <span className="git-branch-label" title={[branchName(data), data.head].filter(Boolean).join(" · ")}>
              <span className="git-ellipsis">{branchName(data)}</span>
              {data.currentBranch && data.head && <span className="count">{short(data.head)}</span>}
            </span>
          )}
        </div>
      </div>
      <div className="git-repo-actions" role="group" aria-label="Repository actions">
        <button
          className="btn small"
          aria-pressed={selected === GIT_WORKING_COPY_ID}
          onClick={() => {
            showDetails();
            select(GIT_WORKING_COPY_ID);
          }}
        >
          Working tree
        </button>
        <button
          className="btn small"
          aria-pressed={selected === null}
          onClick={() => {
            showDetails();
            compare();
          }}
        >
          Compare…
        </button>
        <button className="btn small" onClick={refresh} aria-label="Refresh changes" disabled={history.busy}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
            <path d="M14 2v5h-5M14 7a6 6 0 1 0-.5 3" />
          </svg>
          Refresh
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
      <span className="git-ellipsis" title={root}>
        {root}
      </span>
      <span>
        {busy && data ? (
          <span role="status">Reading history…</span>
        ) : (
          data && (
            <>
              {data.shallow && "Shallow clone · "}History read <When at={data.readAt} />
            </>
          )
        )}
      </span>
    </footer>
  );
}

const currentPatchOf = (changes: Changes) =>
  changes.patch && "value" in changes.patch ? changes.patch.value : undefined;

export function GitWorkspace({ state }: { state: HostState }) {
  const context = useChangeContext(null);
  const history = useHistory();
  const changes = useChangeReadings();
  const selection = useGitSelection(history, changes);
  const {
    selected,
    select,
    scope,
    all,
    expanded,
    setExpanded,
    refsFolded,
    setRefsFolded,
    reviewRefsFolded,
    setReviewRefsFolded,
  } = selection;
  const { data } = history;
  const body = useRef<HTMLDivElement>(null);
  const paneNav = useRef<HTMLDivElement>(null);
  const [pane, setPane] = useState<GitPane>("Details");
  const isNarrow = () => !!body.current?.querySelector(":scope > .split-panes[data-stacked]");
  const showPane = (next: GitPane) => {
    if (next === "References") setRefsFolded(false);
    setPane(next);
  };
  const selectHistory = (id: string) => {
    select(id);
    showPane("Details");
    if (isNarrow()) paneNav.current?.querySelector<HTMLButtonElement>("button:last-child")?.focus();
  };
  const close = () => {
    if (isNarrow()) showPane("Details");
    const details = body.current?.querySelector(".git-detail-content:not([hidden])");
    const row = details?.querySelector('[role="treeitem"][aria-selected="true"]');
    const target = row?.closest<HTMLElement>('[role="tree"]') ?? details?.querySelector("input");
    changes.clearFile();
    requestAnimationFrame(() => {
      target?.focus({ preventScroll: true });
      if (body.current?.querySelector(".split-panes[data-stacked]"))
        (row ?? target)?.scrollIntoView({ block: "nearest" });
    });
  };
  const diff =
    changes.file !== null ? (
      <DiffPane
        changes={changes}
        expanded={expanded}
        toggle={() => setExpanded(!expanded)}
        filter={selected === GIT_WORKING_COPY_ID ? selection.workFilter : changes.filter}
        close={close}
      />
    ) : null;
  return (
    <ViewContext.Provider value={context}>
      <section className="git-workspace" aria-label="Workspace Git changes">
        <RepoBar state={state} history={history} selection={selection} showDetails={() => showPane("Details")} />
        <ChangeReview dir={context.dir} task={null} currentPatch={currentPatchOf(changes)} />
        <div className="git-pane-nav" ref={paneNav} role="group" aria-label="Git panes">
          {gitPanes.map((name) => (
            <button key={name} type="button" aria-pressed={pane === name} onClick={() => showPane(name)}>
              {name}
            </button>
          ))}
        </div>
        <div
          className="git-workspace-body"
          ref={body}
          data-pane={pane}
          data-review={Boolean(diff) || undefined}
          data-expanded={Boolean(expanded && diff) || undefined}
        >
          <SplitPanes
            sizes={[18, 52, 30]}
            minSizes={[150, 280, 280]}
            labels={["References", "History and diff", "Details"]}
            fill
            collapsible
            folded={diff ? reviewRefsFolded : refsFolded}
            onFoldChange={diff ? setReviewRefsFolded : setRefsFolded}
            paneScroll={false}
            stackBelow={712}
          >
            {data ? (
              <RefBrowser
                history={data}
                selection={selected}
                all={all}
                refresh={selection.refresh}
                busy={history.busy || !!history.error}
                select={(ref) =>
                  data.commits.some((c) => c.id === ref.commit) ? select(ref.commit) : scope(ref.commit)
                }
              />
            ) : (
              <header className="git-pane-title label">References</header>
            )}
            <div className="git-center-pane">
              <div className="git-center-history" hidden={!!diff}>
                <HistoryPane history={history} selection={{ ...selection, select: selectHistory }} />
              </div>
              {diff}
            </div>
            <GitDetails selection={selection} changes={changes} />
          </SplitPanes>
        </div>
        <RepoFooter history={history} />
      </section>
    </ViewContext.Provider>
  );
}
