import { useContext, useEffect, useRef, useState } from "react";
import {
  changeSources,
  changeSourceLabel,
  type ChangeSource,
  type RevisionPair,
  type WorkspaceChangesList,
  type WorkspacePatch,
} from "../core/workspace-changes.ts";
import { workspaceChanges, captureWorkspaceChange } from "./api.ts";
import { AnnotationButton } from "./annotations.tsx";
import { When } from "./shell.tsx";
import { useRoute } from "./route.ts";
import { ViewContext, Workspace, useTheme, reads, type ViewHost } from "./views/host.tsx";
import { CapturedDiff, type AuthorLineSelection } from "./views/review-diff.tsx";
import { GitAuthorPanel } from "./git-author.tsx";
import { draftOf, useReview } from "./views/review-lines.tsx";
import "./workspace-changes.css";

export type Reading<T> = { value: T } | { error: string } | null;
const statusLabel: Record<string, string> = {
  A: "Added",
  M: "Modified",
  D: "Deleted",
  U: "Unmerged",
  T: "Type changed",
  "?": "Untracked",
};

export function ChangeReview({
  dir,
  task,
  compact = false,
  currentPatch,
}: {
  dir: string;
  task: number | null;
  compact?: boolean;
  currentPatch?: WorkspacePatch | undefined;
}) {
  const { draft, open } = useContext(Workspace);
  const { drafts: mine, remove, set } = useReview(dir);
  const [expanded, setExpanded] = useState(false);
  if (!mine.length) return null;
  const first = mine[0]!;
  const revision = first.ref.match(/@(sha256:[a-f0-9]{64})#/)?.[1] ?? "";
  const title = `Your change review · ${mine.length} ${mine.length === 1 ? "comment" : "comments"}`;
  const list = (
    <ol className="rv-list">
      {mine.map((comment) => (
        <li key={comment.id}>
          <button
            className="rv-jump"
            onClick={() => {
              if (currentPatch && comment.source === currentPatch.path)
                set((review) => ({ ...review, focus: { id: comment.id, at: Date.now() } }));
              else open(comment.ref);
            }}
          >
            <span className="rv-at">{comment.label}</span>
            <span className="rv-text">{comment.text}</span>
          </button>
          <button
            className="rv-remove"
            aria-label={`Remove comment on ${comment.label}`}
            onClick={() => remove(comment.id)}
          >
            ×
          </button>
        </li>
      ))}
    </ol>
  );
  const send = (
    <button
      className="btn primary"
      onClick={() => draft({ task, path: first.source, revision, refs: mine.map((c) => c.ref), text: draftOf(mine) })}
    >
      Draft change review
    </button>
  );
  return (
    <section className="rv-strip" data-review-compact={compact || undefined} aria-label="Workspace change review">
      {compact ? (
        <>
          <div className="git-review-toolbar">
            <button className="link" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? "▾" : "▸"} {title}
            </button>
            {send}
          </div>
          {expanded && list}
        </>
      ) : (
        <>
          <span className="label">{title}</span>
          {list}
          {send}
        </>
      )}
    </section>
  );
}

export function PatchReading({ reading, compact = false }: { reading: Reading<WorkspacePatch>; compact?: boolean }) {
  if (!reading) return <p role="status">Capturing patch…</p>;
  if ("error" in reading)
    return (
      <p role="alert" className="view-error">
        {reading.error}
      </p>
    );
  return <PatchView patch={reading.value} compact={compact} key={reading.value.revision} />;
}

function PatchView({ patch, compact }: { patch: WorkspacePatch; compact: boolean }) {
  const { pick, open } = useContext(Workspace);
  const [authorTarget, setAuthorTarget] = useState<AuthorLineSelection | "history" | null | undefined>();
  const ref = `file:${patch.path}@${patch.revision}`;
  return (
    <section className="workspace-patch" data-fill={compact || undefined} aria-label="Captured Git patch">
      <GitAuthorPanel
        patch={patch}
        target={authorTarget}
        onClose={() => setAuthorTarget(undefined)}
        onAsk={() => setAuthorTarget("history")}
        onNew={() => setAuthorTarget(null)}
      />
      <CapturedDiff
        onAskAuthor={(selection) => setAuthorTarget(selection ?? null)}
        path={patch.path}
        file={patch.file}
        text={patch.text}
        revision={patch.revision}
        source={patch.source}
        compact={compact}
        evidence={
          <details className="d-evidence">
            <summary title={`${patch.revision} · Captured ${patch.readAt}`}>Patch evidence</summary>
            <div className="d-evidence-actions">
              <span className="fact-line workspace-captured" title={patch.revision}>
                Captured snapshot · <When at={patch.readAt} />
              </span>
              <button className="btn small" onClick={() => pick(ref)}>
                Attach patch
              </button>
              <AnnotationButton
                reference={ref}
                label={`${patch.file} · ${changeSourceLabel[patch.source]}`}
                buttonText="Comment on patch"
              />
              <button className="btn small" onClick={() => open(ref)}>
                Open exact patch
              </button>
              <span className="fact-line">Unchanged gaps are not read from the live filesystem.</span>
            </div>
          </details>
        }
      />
    </section>
  );
}

// The snapshot and the path list are independent reads. Selecting a file captures a fresh, exact patch, not an assumed
// revision of the earlier list. Refresh is explicit, and superseded async results cannot replace a newer selection.
export function useChangeReadings() {
  const [{ source, requested }, setComparison] = useState<{ source: ChangeSource; requested?: RevisionPair }>({
    source: "unstaged",
  });
  const [refresh, setRefresh] = useState(0);
  const [filter, setFilter] = useState("");
  const [listing, setListing] = useState<Reading<WorkspaceChangesList>>(null);
  const [file, setFile] = useState<string | null>(null);
  const [patch, setPatch] = useState<Reading<WorkspacePatch>>(null);
  const reset = () => {
    setFilter("");
    setListing(null);
    setFile(null);
    setPatch(null);
  };
  useEffect(() => {
    if (source === "revisions" && !requested) return;
    let current = true;
    workspaceChanges(source, requested).then(
      (value) => {
        if (current) {
          setListing({ value });
          setFile((previous) => (value.files.some((item) => item.path === previous) ? previous : null));
        }
      },
      (e: Error) => {
        if (current) setListing({ error: e.message });
      },
    );
    return () => {
      current = false;
    };
  }, [source, refresh, requested]);
  useEffect(() => {
    if (file === null || !listing || !("value" in listing)) return;
    const pinned = listing.value.revisions;
    let current = true;
    captureWorkspaceChange(source, file, pinned).then(
      (value) => {
        if (current) setPatch({ value });
      },
      (e: Error) => {
        if (current) setPatch({ error: e.message });
      },
    );
    return () => {
      current = false;
    };
  }, [file, source, listing]);
  return {
    source,
    requested,
    filter,
    setFilter,
    selectSource: (next: ChangeSource) => {
      if (next === source && !requested) return;
      reset();
      setComparison({ source: next });
    },
    selectWorktree: (next: Exclude<ChangeSource, "revisions">, path: string) => {
      if (next !== source) {
        setListing(null);
        setFilter("");
        setComparison({ source: next });
      }
      if (next !== source || path !== file) {
        setPatch(null);
        setFile(path);
      }
    },
    refresh: () => {
      setListing(null);
      setPatch(null);
      setRefresh((n) => n + 1);
    },
    compare: (pair: RevisionPair) => {
      reset();
      setComparison({ source: "revisions", requested: pair });
    },
    waitingForRevisions: source === "revisions" && !requested,
    listing,
    file,
    patch,
    clearFile: () => {
      setFile(null);
      setPatch(null);
    },
    select: (path: string) => {
      if (file !== path) {
        setPatch(null);
        setFile(path);
      }
    },
  };
}

export function RevisionControls({ compare }: { compare: (pair: RevisionPair) => void }) {
  const [base, setBase] = useState("HEAD~1");
  const [target, setTarget] = useState("HEAD");
  return (
    <form
      className="workspace-revisions"
      onSubmit={(event) => {
        event.preventDefault();
        compare({ base, target });
      }}
    >
      <label className="workspace-source">
        From revision
        <input value={base} onChange={(event) => setBase(event.target.value)} maxLength={256} required />
      </label>
      <label className="workspace-source">
        To revision
        <input value={target} onChange={(event) => setTarget(event.target.value)} maxLength={256} required />
      </label>
      <button className="btn" type="submit">
        Compare revisions
      </button>
    </form>
  );
}

export function ResolvedRevisions({ pair }: { pair: RevisionPair }) {
  return (
    <div className="workspace-resolved fact-line">
      <span>
        From commit: <code>{pair.base === "empty-tree" ? "Empty tree" : pair.base}</code>
      </span>
      <span>
        To commit: <code>{pair.target}</code>
      </span>
    </div>
  );
}

export function FileRow({
  item,
  selected,
  select,
}: {
  item: WorkspaceChangesList["files"][number];
  selected: boolean;
  select: (path: string) => void;
}) {
  const slash = item.path.lastIndexOf("/");
  const folder = item.path.slice(0, slash + 1);
  const name = item.path.slice(slash + 1);
  const status = statusLabel[item.status] ?? item.status;
  return (
    <li>
      <button
        className="workspace-file"
        aria-pressed={selected}
        aria-label={`${status}: ${item.path}`}
        onClick={() => select(item.path)}
        title={item.path}
      >
        <span className="workspace-status" data-status={item.status} title={status}>
          {item.status}
        </span>
        <span className="workspace-file-name">
          <strong>{name}</strong>
          {folder && <span>{folder}</span>}
        </span>
      </button>
    </li>
  );
}

function ChangeLayout({
  value,
  changes,
}: {
  value: WorkspaceChangesList;
  changes: ReturnType<typeof useChangeReadings>;
}) {
  const { file, filter, setFilter, select, patch } = changes;
  const [browse, setBrowse] = useState(file === null);
  const browseButton = useRef<HTMLButtonElement>(null);
  const choose = (path: string) => {
    select(path);
    setBrowse(false);
  };
  // A selected row is hidden in a narrow pane. Keep keyboard focus on its compact picker instead of losing it.
  useEffect(() => {
    if (!browse && document.activeElement === document.body && browseButton.current?.offsetWidth)
      browseButton.current.focus({ preventScroll: true });
  }, [browse, file]);
  const matching = value.files.filter((item) => item.path.toLowerCase().includes(filter.trim().toLowerCase()));
  const index = matching.findIndex((item) => item.path === file);
  const selected = value.files.find((item) => item.path === file);
  return (
    <div className="workspace-change-layout">
      <div className="workspace-file-pane" data-browsing={browse || !selected}>
        {selected && (
          <button
            ref={browseButton}
            className="btn workspace-browse"
            aria-expanded={browse}
            onClick={() => setBrowse(!browse)}
          >
            <span>{browse ? "Hide changed paths" : "Browse changed paths"}</span>
            <span className="label">
              {matching.length} paths {browse ? "▴" : "▾"}
            </span>
          </button>
        )}
        <div className="workspace-file-picker">
          <div className="workspace-filter">
            <input
              type="search"
              aria-label="Filter changed paths"
              placeholder="Filter paths…"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
            <span className="label" aria-live="polite">
              {matching.length} of {value.files.length}
            </span>
          </div>
          <ul className="workspace-file-list" aria-label="Changed paths" role="list">
            {matching.map((item) => (
              <FileRow key={item.path} item={item} selected={file === item.path} select={choose} />
            ))}
          </ul>
          {!matching.length && <p className="workspace-empty">No matching paths.</p>}
        </div>
      </div>
      <div className="workspace-diff-pane">
        {selected ? (
          <>
            <div className="workspace-diff-nav">
              <span className="label">
                {index < 0 ? "Outside filter" : `${index + 1} of ${matching.length}`} ·{" "}
                {statusLabel[selected.status] ?? selected.status}
              </span>
              <button
                className="btn small"
                disabled={index <= 0}
                onClick={() => choose(matching[index - 1]!.path)}
                aria-label="Previous changed file"
              >
                ← Prev
              </button>
              <button
                className="btn small"
                disabled={index < 0 || index + 1 >= matching.length}
                onClick={() => choose(matching[index + 1]!.path)}
                aria-label="Next changed file"
              >
                Next →
              </button>
            </div>
            <h3 className="workspace-patch-heading workspace-path">{selected.path}</h3>
            <PatchReading reading={patch} />
          </>
        ) : (
          <p className="workspace-empty">Select a changed file to inspect its diff.</p>
        )}
      </div>
    </div>
  );
}

function ChangeList({
  value,
  changes,
}: {
  value: WorkspaceChangesList;
  changes: ReturnType<typeof useChangeReadings>;
}) {
  return (
    <>
      {value.revisions && <ResolvedRevisions pair={value.revisions} />}
      {value.truncated && (
        <p role="status">Only the first 1,000 paths are shown. Refresh after reducing the changes.</p>
      )}
      {!value.files.length ? (
        <p className="workspace-empty">No changes in this comparison.</p>
      ) : (
        <ChangeLayout value={value} changes={changes} />
      )}
      <details className="workspace-repository fact-line">
        <summary>Repository and comparison details</summary>
        <p className="workspace-path">{value.root}</p>
        <p>
          Shared Git changes, not attributed to an agent or task. Read-only comparisons. Renames appear as a deletion
          and an addition.
        </p>
      </details>
    </>
  );
}

export function useChangeContext(task: number | null): ViewHost {
  const workspace = useContext(Workspace);
  const theme = useTheme();
  const dir = workspace.state?.tasks.find((t) => t.id === task)?.dir ?? workspace.state?.cwd ?? "workspace-changes";
  return {
    dir,
    reviewScope: `workspace-changes:${task ?? "current"}:${dir}`,
    reviewReferences: "/workspace-diffs/",
    theme,
    attach: workspace.pick,
    draft: () => {},
    open: workspace.open,
    report: () => {},
    sent: [],
    live: { ...(workspace.state ? { state: workspace.state } : {}), partials: workspace.partials, read: reads },
    actsOf: () => [],
    withdraw: workspace.withdraw,
    emitting: { current: null },
  };
}

function ComparisonControls({
  changes,
  value,
}: {
  changes: ReturnType<typeof useChangeReadings>;
  value: WorkspaceChangesList | null;
}) {
  const { source } = changes;
  return (
    <>
      <div className="workspace-comparison" role="group" aria-label="Git comparison">
        <div className="workspace-sources">
          {changeSources.map((item) => (
            <button
              key={item}
              className="btn"
              aria-pressed={source === item}
              title={changeSourceLabel[item]}
              onClick={() => {
                if (source !== item) changes.selectSource(item);
              }}
            >
              {changeSourceLabel[item].split(" · ")[0]}
            </button>
          ))}
        </div>
        <span className="fact-line">{changeSourceLabel[source]}</span>
      </div>
      {source === "revisions" && <RevisionControls compare={changes.compare} />}
      <div className="workspace-change-actions">
        {!changes.waitingForRevisions && (
          <button className="btn" onClick={changes.refresh}>
            Refresh changes
          </button>
        )}
        {value && (
          <span className="fact-line">
            {value.files.length}
            {value.truncated ? "+" : ""} paths · <When at={value.readAt} />
          </span>
        )}
      </div>
    </>
  );
}

export function WorkspaceChanges() {
  const { place } = useRoute();
  const task = place.view === "task" ? place.id : null;
  const context = useChangeContext(task);
  const changes = useChangeReadings();
  const { listing } = changes;
  const value = listing && "value" in listing ? listing.value : null;
  return (
    <ViewContext.Provider value={context}>
      <section className="panel-b workspace-changes" aria-label="Workspace Git changes">
        <p className="fact-line">Shared workspace · read-only Git comparisons</p>
        <ComparisonControls changes={changes} value={value} />
        {!listing && !changes.waitingForRevisions && <p role="status">Reading Git changes…</p>}
        {listing && "error" in listing && (
          <p role="alert" className="view-error">
            {listing.error}
          </p>
        )}
        <ChangeReview dir={context.dir} task={task} />
        {value && <ChangeList value={value} changes={changes} />}
      </section>
    </ViewContext.Provider>
  );
}
