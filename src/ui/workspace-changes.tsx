import { useContext, useEffect, useState } from "react";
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
import { CapturedDiff } from "./views/review-diff.tsx";
import { draftOf, useReview } from "./views/review-lines.tsx";
import "./workspace-changes.css";

type Reading<T> = { value: T } | { error: string } | null;
const statusLabel: Record<string, string> = {
  A: "Added",
  M: "Modified",
  D: "Deleted",
  U: "Unmerged",
  T: "Type changed",
  "?": "Untracked",
};

function ChangeReview({ dir, task }: { dir: string; task: number | null }) {
  const { draft, open } = useContext(Workspace);
  const { drafts, remove } = useReview(dir);
  const mine = drafts;
  if (!mine.length) return null;
  const first = mine[0]!;
  const revision = first.ref.match(/@(sha256:[a-f0-9]{64})#/)?.[1] ?? "";
  return (
    <section className="rv-strip" aria-label="Workspace change review">
      <span className="label">
        Your change review · {mine.length} {mine.length === 1 ? "comment" : "comments"}
      </span>
      <ol className="rv-list">
        {mine.map((comment) => (
          <li key={comment.id}>
            <button className="rv-jump" onClick={() => open(comment.ref)}>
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
      <button
        className="btn primary"
        onClick={() => draft({ task, path: first.source, revision, refs: mine.map((c) => c.ref), text: draftOf(mine) })}
      >
        Draft change review
      </button>
    </section>
  );
}

function PatchReading({ reading }: { reading: Reading<WorkspacePatch> }) {
  const { pick, open } = useContext(Workspace);
  if (!reading) return <p role="status">Capturing patch…</p>;
  if ("error" in reading)
    return (
      <p role="alert" className="view-error">
        {reading.error}
      </p>
    );
  const patch = reading.value;
  const ref = `file:${patch.path}@${patch.revision}`;
  return (
    <section className="workspace-patch" aria-label="Captured Git patch">
      <p className="fact-line workspace-path">
        {patch.file} · {changeSourceLabel[patch.source]} · captured snapshot <When at={patch.readAt} />
      </p>
      <div className="workspace-change-actions">
        <button className="btn small" onClick={() => pick(ref)}>
          Attach patch
        </button>
        <AnnotationButton reference={ref} label={`${patch.file} · ${changeSourceLabel[patch.source]}`} />
        <button className="link" onClick={() => open(ref)}>
          Open exact patch
        </button>
      </div>
      <CapturedDiff
        path={patch.path}
        file={patch.file}
        text={patch.text}
        revision={patch.revision}
        source={patch.source}
      />
      <p className="fact-line">
        Select a diff line number to attach or comment; shift-click to extend. Unchanged gaps are not read from the live
        filesystem.
      </p>
    </section>
  );
}

// The snapshot and the path list are independent reads. Selecting a file captures a fresh, exact patch, not an assumed
// revision of the earlier list. Refresh is explicit, and superseded async results cannot replace a newer selection.
function useChangeReadings() {
  const [source, setSource] = useState<ChangeSource>("unstaged");
  const [refresh, setRefresh] = useState(0);
  const [requested, setRequested] = useState<RevisionPair>();
  const [listing, setListing] = useState<Reading<WorkspaceChangesList>>(null);
  const [file, setFile] = useState<string | null>(null);
  const [patch, setPatch] = useState<Reading<WorkspacePatch>>(null);
  const reset = () => {
    setListing(null);
    setFile(null);
    setPatch(null);
  };
  useEffect(() => {
    if (source === "revisions" && !requested) return;
    let current = true;
    workspaceChanges(source, requested).then(
      (value) => {
        if (current) setListing({ value });
      },
      (e: Error) => {
        if (current) setListing({ error: e.message });
      },
    );
    return () => {
      current = false;
    };
  }, [source, refresh, requested]);
  const pinned = listing && "value" in listing ? listing.value.revisions : undefined;
  useEffect(() => {
    if (file === null) return;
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
  }, [file, source, refresh, pinned]);
  return {
    source,
    selectSource: (next: ChangeSource) => {
      reset();
      setRequested(undefined);
      setSource(next);
    },
    refresh: () => {
      reset();
      setRefresh((n) => n + 1);
    },
    compare: (pair: RevisionPair) => {
      reset();
      setRequested(pair);
    },
    waitingForRevisions: source === "revisions" && !requested,
    listing,
    file,
    patch,
    select: (path: string) => {
      if (file !== path) {
        setPatch(null);
        setFile(path);
      }
    },
  };
}

function RevisionControls({ compare }: { compare: (pair: RevisionPair) => void }) {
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

function ResolvedRevisions({ pair }: { pair: RevisionPair }) {
  return (
    <div className="workspace-resolved fact-line">
      <span>
        From commit: <code>{pair.base}</code>
      </span>
      <span>
        To commit: <code>{pair.target}</code>
      </span>
    </div>
  );
}

function ChangeList({
  value,
  file,
  select,
  patch,
}: {
  value: WorkspaceChangesList;
  file: string | null;
  select: (path: string) => void;
  patch: Reading<WorkspacePatch>;
}) {
  return (
    <>
      <p className="fact-line workspace-path">Repository: {value.root}</p>
      {value.revisions && <ResolvedRevisions pair={value.revisions} />}
      {value.truncated && (
        <p role="status">Only the first 1,000 paths are shown. Refresh after reducing the changes.</p>
      )}
      {!value.files.length ? (
        <p className="fact-line">No changes in this comparison.</p>
      ) : (
        <ul className="workspace-file-list" role="list" aria-label="Changed paths">
          {value.files.map((item) => (
            <li key={item.path}>
              <button
                className="workspace-file"
                aria-pressed={file === item.path}
                onClick={() => select(item.path)}
                title={item.path}
              >
                <span
                  className="label"
                  aria-label={statusLabel[item.status] ?? item.status}
                  title={statusLabel[item.status] ?? item.status}
                >
                  {item.status}
                </span>
                <span>{item.path}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {file && <PatchReading reading={patch} />}
    </>
  );
}

function useChangeContext(task: number | null): ViewHost {
  const workspace = useContext(Workspace);
  const theme = useTheme();
  const dir = workspace.state?.tasks.find((t) => t.id === task)?.dir ?? workspace.state?.cwd ?? "workspace-changes";
  return {
    dir,
    reviewScope: `workspace-changes:${task ?? "current"}:${dir}`,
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
      <label className="workspace-source">
        Git comparison
        <select
          value={source}
          onChange={(event) => {
            const next = event.target.value as ChangeSource;
            changes.selectSource(next);
          }}
        >
          {changeSources.map((item) => (
            <option key={item} value={item}>
              {changeSourceLabel[item]}
            </option>
          ))}
        </select>
      </label>
      {source === "revisions" && <RevisionControls compare={changes.compare} />}
      <div className="workspace-change-actions">
        {source !== "revisions" && (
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
        <p className="fact-line">
          Shared Git changes, not changes attributed to an agent or task. Read-only comparisons; no staging, rollback,
          or worktree policy. Renames appear as a deletion and an addition.
        </p>
        <ComparisonControls changes={changes} value={value} />
        {!listing && !changes.waitingForRevisions && <p role="status">Reading Git changes…</p>}
        {listing && "error" in listing && (
          <p role="alert" className="view-error">
            {listing.error}
          </p>
        )}
        {value && <ChangeList value={value} file={changes.file} patch={changes.patch} select={changes.select} />}
        <ChangeReview dir={context.dir} task={task} />
      </section>
    </ViewContext.Provider>
  );
}
