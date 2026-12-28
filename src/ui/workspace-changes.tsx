import { memo, useContext, useEffect, useState } from "react";
import {
  changeSourceLabel,
  type ChangeSource,
  type RevisionPair,
  type WorkspaceHistory,
  emptyTreeBase,
  type WorkspaceChangesList,
  type WorkspacePatch,
} from "../core/workspace-changes.ts";
import { workspaceChanges, captureWorkspaceChange } from "./api.ts";
import { useViewRoot } from "./view-root.ts";
import { AnnotationButton } from "./annotations.tsx";
import { When } from "./shell.tsx";
import { Workspace, useTheme, reads, type ViewHost } from "./views/host.tsx";
import { CapturedDiff, type AuthorLineSelection } from "./views/review-diff.tsx";
import { pinRevision, revisionCaption } from "./git-comparison.ts";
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
  const { drafts: mine, remove, set, unavailable } = useReview(dir);
  const [expanded, setExpanded] = useState(false);
  if (!mine.length) return null;
  const first = mine[0]!;
  const revision = first.ref.match(/@(sha256:[a-f0-9]{64})#/)?.[1] ?? "";
  const onPatch = (comment: typeof first) =>
    !!currentPatch && comment.ref.startsWith(`file:${currentPatch.path}@${currentPatch.revision}#`);
  const other = mine.filter((comment) => !onPatch(comment)).length;
  const title = `Your change review · ${mine.length} ${mine.length === 1 ? "comment" : "comments"}`;
  const list = (
    <ol className="rv-list">
      {mine.map((comment) => (
        <li key={comment.id}>
          <button
            className="rv-jump"
            onClick={() => {
              if (onPatch(comment)) set((review) => ({ ...review, focus: { id: comment.id, at: Date.now() } }));
              else open(comment.ref);
            }}
          >
            <span className="rv-at">
              {comment.label} · {onPatch(comment) ? "Show line" : "Open snapshot ↗"}
            </span>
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
        <button className="link disclosure-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {title}
        </button>
        {send}
      </div>
      {unavailable && (
        <p className="rv-fact" role="status">
          Sent reviews unavailable. Check for earlier sends before sending again.
        </p>
      )}
      {expanded && other > 0 && (
        <p className="rv-fact">
          {other} of {mine.length} on other captured patches. Draft includes all comments.
        </p>
      )}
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
export function useChangeReadings(
  initial?: { pair: RevisionPair; file: string | null } | { source: Exclude<ChangeSource, "revisions"> },
) {
  const root = useViewRoot();
  const [{ source, requested }, setComparison] = useState<{ source: ChangeSource; requested?: RevisionPair }>(
    initial && "pair" in initial
      ? { source: "revisions", requested: initial.pair }
      : { source: initial?.source ?? "unstaged" },
  );
  const [refresh, setRefresh] = useState(0);
  const [filter, setFilter] = useState("");
  const [listing, setListing] = useState<Reading<WorkspaceChangesList>>(null);
  const [file, setFile] = useState<string | null>(initial && "file" in initial ? initial.file : null);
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
        if (current) {
          setListing({ error: e.message });
          setFile(null);
        }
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
        setFilter("");
        setComparison({ source: next });
      }
      // Explicitly selecting a working file recaptures it, even when the same
      // path is still open after an external edit or index change.
      setListing(null);
      setRefresh((n) => n + 1);
      setPatch(null);
      setFile(path);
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

type RevisionProps = {
  history: WorkspaceHistory;
  pair: RevisionPair;
  edit: (pair: RevisionPair) => void;
};

function ParentOptions({ parents }: { parents: string[] }) {
  if (!parents.length) return <option value={emptyTreeBase}>Empty tree · root commit</option>;
  return parents.map((parent, index) => (
    <option key={index} value={parent}>
      Parent {index + 1} · {parent.slice(0, 8)}
    </option>
  ));
}

const RevisionOptions = memo(function RevisionOptions({ history }: { history: WorkspaceHistory }) {
  return (
    <>
      <optgroup label="References">
        {history.refs.map((ref) => (
          <option key={ref.name} value={ref.commit}>
            {ref.kind} · {ref.shortName} · {ref.commit.slice(0, 8)}
          </option>
        ))}
      </optgroup>
      <optgroup label="Loaded commits">
        {history.commits.map((entry) => (
          <option key={entry.id} value={entry.id}>
            {entry.id.slice(0, 8)} · {entry.subject}
          </option>
        ))}
      </optgroup>
    </>
  );
});

function RevisionField({ side, history, pair, edit }: RevisionProps & { side: keyof RevisionPair }) {
  const from = side === "base";
  const label = from ? "From" : "To";
  const value = pair[side];
  const targetId = pinRevision(pair.target, history.head);
  const target = history.commits.find((item) => item.id === targetId);
  const update = (id: string) => {
    if (!from && pair.base === emptyTreeBase && id !== pair.target) edit({ base: "", target: id });
    else edit({ ...pair, [side]: id });
  };
  const parentIndex = from && target ? target.parents.indexOf(value) : -1;
  const caption = [parentIndex >= 0 && `Parent ${parentIndex + 1}`, revisionCaption(value, history)]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="workspace-source">
      <label>
        {label} revision
        <input
          value={value}
          title={value}
          onChange={(event) => update(event.target.value)}
          maxLength={256}
          required
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="Ref or commit"
          onFocus={(event) => event.currentTarget.select()}
        />
      </label>
      <select aria-label={`Choose ${label} revision`} value="" onChange={(event) => update(event.target.value)}>
        <option value="" disabled>
          Pick
        </option>
        {history.head && <option value={history.head}>HEAD at load · {history.head.slice(0, 8)}</option>}
        {from && target && <ParentOptions parents={target.parents} />}
        <RevisionOptions history={history} />
      </select>
      <span className="git-ellipsis" title={caption}>
        {caption}
      </span>
    </div>
  );
}

export function RevisionControls({ compare, ...props }: RevisionProps & { compare: (pair: RevisionPair) => void }) {
  const { pair, history, edit } = props;
  const swap = () => edit({ base: pair.target, target: pair.base });
  return (
    <form
      className="workspace-revisions"
      aria-label="Compare revisions"
      onSubmit={(event) => {
        event.preventDefault();
        const pinned = { base: pinRevision(pair.base, history.head), target: pinRevision(pair.target, history.head) };
        edit(pinned);
        compare(pinned);
      }}
    >
      <RevisionField {...props} side="base" />
      <button
        className="btn small git-reverse"
        type="button"
        title="Swap revisions"
        aria-label="Swap revisions"
        disabled={pair.base === emptyTreeBase}
        onClick={swap}
      >
        ⇄
      </button>
      <RevisionField {...props} side="target" />
      <button className="btn primary" type="submit" disabled={!pair.base.trim() || !pair.target.trim()}>
        Compare revisions
      </button>
      <div className="git-comparison-help">
        <span>In history: Shift+B sets From · Shift+T sets To</span>
        <span>
          {history.head ? `HEAD, HEAD~ and HEAD^ use ${history.head.slice(0, 8)}. ` : ""}Pick pins commits. Other typed
          refs can move on refresh.
        </span>
      </div>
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
