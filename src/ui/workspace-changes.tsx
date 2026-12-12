import { useContext, useEffect, useState } from "react";
import {
  changeSourceLabel,
  type ChangeSource,
  type RevisionPair,
  type WorkspaceChangesList,
  type WorkspacePatch,
} from "../core/workspace-changes.ts";
import { workspaceChanges, captureWorkspaceChange } from "./api.ts";
import { useViewRoot } from "./view-root.ts";
import { AnnotationButton } from "./annotations.tsx";
import { When } from "./shell.tsx";
import { Workspace, useTheme, reads, type ViewHost } from "./views/host.tsx";
import { CapturedDiff, type AuthorLineSelection } from "./views/review-diff.tsx";
import { statusLabels } from "./git-path-tree.ts";
import { GitAuthorPanel } from "./git-author.tsx";
import { draftOf, useReview } from "./views/review-lines.tsx";
import "./git-colors.css";
import "./workspace-changes.css";

type Reading<T> = { value: T } | { error: string } | null;
export function ChangeReview({
  dir,
  task,
  currentPatch,
}: {
  dir: string;
  task: number | null;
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
    <section className="rv-strip" aria-label="Workspace change review">
      <div className="git-review-toolbar">
        <button className="link" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "▾" : "▸"} {title}
        </button>
        {send}
      </div>
      {expanded && list}
    </section>
  );
}

export function PatchReading({ reading }: { reading: Reading<WorkspacePatch> }) {
  if (!reading)
    return (
      <p className="fact-line" role="status">
        Capturing patch…
      </p>
    );
  if ("error" in reading)
    return (
      <p role="alert" className="view-error">
        {reading.error}
      </p>
    );
  return <PatchView patch={reading.value} key={reading.value.revision} />;
}

function PatchView({ patch }: { patch: WorkspacePatch }) {
  const { pick, open } = useContext(Workspace);
  const [authorTarget, setAuthorTarget] = useState<AuthorLineSelection | "history" | null | undefined>();
  const ref = `file:${patch.path}@${patch.revision}`;
  return (
    <section className="workspace-patch" aria-label="Captured Git patch">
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
        compact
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
  const root = useViewRoot();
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
    workspaceChanges(root, source, requested).then(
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
  }, [root, source, refresh, requested]);
  useEffect(() => {
    if (file === null || !listing || !("value" in listing)) return;
    const pinned = listing.value.revisions;
    let current = true;
    captureWorkspaceChange(root, source, file, pinned).then(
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
  }, [root, file, source, listing]);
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
      <button className="btn primary" type="submit">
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

export function ChangeStatus({ status }: { status: string | undefined }) {
  return status ? (
    <span className="workspace-status" data-status={status}>
      {statusLabels[status] ?? status}
    </span>
  ) : null;
}

export function useChangeContext(task: number | null): ViewHost {
  const workspace = useContext(Workspace);
  const theme = useTheme();
  const root = useViewRoot();
  const dir = workspace.state?.tasks.find((t) => t.id === task)?.dir ?? root;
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
