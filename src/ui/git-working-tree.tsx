import { useEffect, useRef, useState } from "react";
import {
  type ChangeSource,
  type GitMutationRequest,
  type GitMutationState,
  type WorkspaceChange,
  type WorkspaceChangesList,
} from "../core/workspace-changes.ts";
import { mutateWorkspaceGit, workspaceChanges } from "./api.ts";
import { buildPathTree, type PathNode, type PathFolder } from "./git-path-tree.ts";
import "./git-working-tree.css";

type WorkSource = Exclude<ChangeSource, "revisions">;
const groups = [
  { source: "staged", title: "Staged", hint: "Next commit" },
  { source: "unstaged", title: "Unstaged", hint: "Tracked changes" },
  { source: "untracked", title: "Untracked", hint: "Not yet staged" },
] as const;

type GroupReading = { value: WorkspaceChangesList } | { error: string };
type Snapshot = { key: number; readings: GroupReading[] };
const listing = (reading?: GroupReading) => (reading && "value" in reading ? reading.value : undefined);
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

// Retain the old rows during a refresh to preserve scroll, but never use their stale guard for a mutation.
function useWorkingTree(refreshKey: number, active: boolean) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [pending, setPending] = useState(true);
  useEffect(() => {
    if (!active) return;
    let current = true;
    setPending(true);
    Promise.all(
      groups.map(({ source }) =>
        workspaceChanges(source).then<GroupReading, GroupReading>(
          (value) => ({ value }),
          (error: unknown) => ({ error: errorMessage(error) }),
        ),
      ),
    ).then((readings) => {
      if (current) {
        setSnapshot({ key: refreshKey, readings });
        setPending(false);
      }
    });
    return () => {
      current = false;
    };
  }, [refreshKey, active]);
  return { readings: snapshot?.readings ?? [], reading: pending || snapshot?.key !== refreshKey };
}

function sameState(a: GitMutationState, b: GitMutationState | null | undefined) {
  return !!b && a.root === b.root && a.head === b.head && a.currentBranch === b.currentBranch && a.index === b.index;
}

function mutationBlock(readings: GroupReading[], reading: boolean, busy: string | null): string | undefined {
  if (busy) return busy;
  if (reading) return "Reading working tree…";
  if (readings.some((group) => "error" in group))
    return "Could not read all changes. Refresh before editing the index.";
  const state = listing(readings[0])?.mutationState;
  if (!state || !readings.every((group) => sameState(state, listing(group)?.mutationState)))
    return "The repository state is unavailable or changed during reading. Refresh before editing the index.";
  if (readings.some((group) => listing(group)?.files.some((file) => file.status === "U")))
    return "Resolve unmerged paths outside this view before editing the index.";
  return undefined;
}

const statusLabels: Record<string, string> = {
  A: "Added",
  M: "Modified",
  D: "Deleted",
  U: "Unmerged",
  T: "Type changed",
  "?": "Untracked",
};

type WorktreeSelection = {
  source: ChangeSource;
  file: string | null;
  onSelect: (source: WorkSource, path: string) => void;
};

function WorktreeRow({
  item,
  name,
  source,
  selected,
  onSelect,
  onAct,
  blocked,
}: {
  item: WorkspaceChange;
  name: string;
  source: WorkSource;
  selected: boolean;
  onSelect: () => void;
  onAct: () => void;
  blocked: boolean;
}) {
  const status = statusLabels[item.status] ?? item.status;
  const action = source === "staged" ? "Unstage" : "Stage";
  return (
    <li className="git-worktree-row" data-selected={selected || undefined}>
      <button
        className="git-worktree-file"
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        aria-label={`${status}: ${item.path}`}
        title={item.path}
      >
        <span className="workspace-status" title={status} data-status={item.status}>
          {item.status}
        </span>
        <span className="git-worktree-path">{name}</span>
      </button>
      <button
        className="git-worktree-action btn small"
        type="button"
        disabled={blocked}
        onClick={onAct}
        aria-label={`${action} ${item.path}`}
        title={
          source === "staged"
            ? `Unstage ${item.path} (keep working tree)`
            : `Stage current working tree contents of ${item.path}`
        }
      >
        {action}
      </button>
    </li>
  );
}

// Folder folds are per status group. Filtering gets its own temporary folding state.
function useDirectoryFolds(filter: string, selected: string | null) {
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
  const toggle = (path: string) => {
    const next = new Set(visibleClosed);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    if (filter) setFiltered({ filter, closed: next });
    else setClosed(next);
  };
  return { closed: visibleClosed, toggle };
}

type TreeActions = {
  source: WorkSource;
  selected: string | null;
  select: (path: string) => void;
  act: (path: string) => void;
  blocked: boolean;
  folds: ReturnType<typeof useDirectoryFolds>;
};

function WorktreeDirectory({ folder, actions }: { folder: PathFolder; actions: TreeActions }) {
  return (
    <li className="git-worktree-directory">
      <details open={!actions.folds.closed.has(folder.path)}>
        <summary
          title={folder.path}
          onClick={(event) => {
            event.preventDefault();
            actions.folds.toggle(folder.path);
          }}
        >
          <span className="git-worktree-folder-icon" aria-hidden="true" />
          <span className="git-worktree-path">{folder.name}</span>
          <span className="count">{folder.count}</span>
        </summary>
        <ul role="list" className="git-worktree-list git-worktree-children">
          <WorktreeNodes nodes={folder.children} actions={actions} />
        </ul>
      </details>
    </li>
  );
}

function WorktreeNodes({ nodes, actions }: { nodes: PathNode[]; actions: TreeActions }) {
  return nodes.map((node) =>
    node.kind === "folder" ? (
      <WorktreeDirectory key={node.path} folder={node} actions={actions} />
    ) : (
      <WorktreeRow
        key={node.path}
        item={node.item}
        name={node.name}
        source={actions.source}
        selected={actions.selected === node.path}
        onSelect={() => actions.select(node.path)}
        onAct={() => actions.act(node.path)}
        blocked={actions.blocked}
      />
    ),
  );
}

function GroupCount({
  value,
  matching,
  filter,
}: {
  value?: WorkspaceChangesList | undefined;
  matching: number;
  filter: string;
}) {
  if (!value) return <span className="count">—</span>;
  return (
    <span className="count">
      {filter && `${matching} / `}
      {value.files.length}
      {value.truncated && "+"}
    </span>
  );
}

function GroupMessages({ reading, matching }: { reading: GroupReading | undefined; matching: number }) {
  if (!reading) return <p className="git-worktree-hint">Reading paths…</p>;
  if ("error" in reading)
    return (
      <p className="view-error git-worktree-hint" role="alert">
        {reading.error}
      </p>
    );
  if (matching > 0) return null;
  return reading.value.files.length ? <p className="git-worktree-empty">No matching paths.</p> : null;
}

function bulkRequest(
  source: WorkSource,
  paths: WorkspaceChange[],
  value?: WorkspaceChangesList,
): GitMutationRequest | undefined {
  if (!value?.mutationState || value.truncated || paths.length > 1000) return undefined;
  const expected = value.mutationState;
  const request: GitMutationRequest =
    source === "staged"
      ? { action: "unstage-paths", expected, paths: paths.map(({ path }) => path) }
      : { action: "stage-paths", expected, files: paths.map(({ path }) => ({ source, path })) };
  return new TextEncoder().encode(JSON.stringify(request)).length <= 128 * 1024 ? request : undefined;
}

function GroupActions({
  group,
  value,
  matching,
  filter,
  blocked,
  run,
}: {
  group: (typeof groups)[number];
  value: WorkspaceChangesList | undefined;
  matching: WorkspaceChange[];
  filter: string;
  blocked: boolean;
  run: (request: GitMutationRequest, label: string) => void;
}) {
  const { hint, source } = group;
  const request = bulkRequest(source, matching, value);
  const action = source === "staged" ? "Unstage" : "Stage";
  return (
    <div className="git-worktree-group-actions">
      <p className="fact-line">{hint}</p>
      {matching.length > 1 && (
        <button
          type="button"
          className="btn small"
          disabled={blocked || !request}
          title={
            request
              ? `${action} exactly the ${matching.length} listed ${filter ? "matching " : ""}paths`
              : "Bulk action unavailable for an incomplete or oversized list"
          }
          onClick={() =>
            request && run(request, `${action === "Stage" ? "Staging" : "Unstaging"} ${matching.length} paths…`)
          }
        >
          {action} {filter ? `${matching.length} matching` : `all ${matching.length}`}
        </button>
      )}
    </div>
  );
}

function selectedPath(selection: WorktreeSelection, source: WorkSource) {
  return selection.source === source ? selection.file : null;
}

function WorktreeGroup({
  group,
  reading,
  selection,
  filter,
  blocked,
  run,
}: {
  group: (typeof groups)[number];
  reading?: GroupReading | undefined;
  selection: WorktreeSelection;
  filter: string;
  blocked: boolean;
  run: (request: GitMutationRequest, label: string) => void;
}) {
  const { title, source } = group;
  const value = listing(reading);
  const matching = value?.files.filter((item) => item.path.toLowerCase().includes(filter)) ?? [];
  const selected = selectedPath(selection, source);
  const folds = useDirectoryFolds(filter, selected);
  const act = (path: string) => {
    if (blocked || !value?.mutationState) return;
    const expected = value.mutationState;
    const request: GitMutationRequest =
      source === "staged" ? { action: "unstage", path, expected } : { action: "stage", source, path, expected };
    run(request, `${source === "staged" ? "Unstaging" : "Staging"} ${path}…`);
  };
  if (value?.files.length === 0 && !value.truncated)
    return (
      <div className="git-worktree-group">
        <div className="git-worktree-empty-group">
          <span>{title}</span>
          <GroupCount value={value} matching={0} filter={filter} />
        </div>
      </div>
    );
  return (
    <details className="git-worktree-group" open>
      <summary>
        <span>{title}</span>
        <GroupCount value={value} matching={matching.length} filter={filter} />
      </summary>
      {matching.length > 0 && (
        <GroupActions group={group} value={value} matching={matching} filter={filter} blocked={blocked} run={run} />
      )}
      <GroupMessages reading={reading} matching={matching.length} />
      {matching.length > 0 && (
        <ul className="git-worktree-list" role="list" aria-label={`${title} paths`}>
          <WorktreeNodes
            nodes={buildPathTree(matching)}
            actions={{ source, selected, select: (path) => selection.onSelect(source, path), act, blocked, folds }}
          />
        </ul>
      )}
      {value?.truncated && <p className="git-worktree-hint">Only the first {value.files.length} paths are listed.</p>}
    </details>
  );
}

function commitBlock(staged?: WorkspaceChangesList) {
  if (!staged?.files.length) return "Stage a path to commit.";
  if (staged.truncated) return "The staged list is incomplete. Review and commit the full index outside this view.";
  return undefined;
}

function stagedSummary(staged?: WorkspaceChangesList) {
  const size = staged?.files.length ?? 0;
  return {
    count: staged ? `${size}${staged.truncated ? "+" : ""} staged` : "—",
    button: size ? `Commit ${size} staged ${size === 1 ? "path" : "paths"}` : "Commit staged changes",
    target: staged?.mutationState?.currentBranch ?? "Detached HEAD",
  };
}

function CommitDescription({
  body,
  setBody,
  open,
  toggle,
  busy,
}: {
  body: string;
  setBody: (text: string) => void;
  open: boolean;
  toggle: () => void;
  busy: boolean;
}) {
  return (
    <div className="git-worktree-description">
      <button type="button" className="link" aria-expanded={open} onClick={toggle}>
        {open ? "Hide description" : body ? "Show description (draft)" : "Add description…"}
      </button>
      {open && (
        <label>
          Description (optional)
          <textarea
            rows={3}
            value={body}
            maxLength={16000}
            disabled={busy}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Why these changes?"
          />
        </label>
      )}
    </div>
  );
}

function CommitEditor({
  staged,
  blocked,
  busy,
  run,
}: {
  staged?: WorkspaceChangesList | undefined;
  blocked: boolean;
  busy: boolean;
  run: (request: GitMutationRequest, label: string, success?: () => void) => void;
}) {
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const expected = staged?.mutationState;
  const summary = stagedSummary(staged);
  const reason = commitBlock(staged);
  const canCommit = !!expected && !blocked && !reason && !!subject.trim();
  const commit = () => {
    if (!expected || !canCommit) return;
    run({ action: "commit", expected, message: subject.trim(), body }, "Committing staged changes…", () => {
      setSubject("");
      setBody("");
      setDescriptionOpen(false);
    });
  };
  return (
    <section className="git-worktree-commit" aria-label="Commit staged changes">
      <header className="git-pane-title">
        <span>Commit staged changes</span>
        <span className="count">{summary.count}</span>
      </header>
      <div className="git-worktree-editor">
        <label>
          Commit subject
          <input
            type="text"
            value={subject}
            maxLength={1024}
            disabled={busy}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Summarize the change"
          />
        </label>
        <CommitDescription
          body={body}
          setBody={setBody}
          open={descriptionOpen}
          toggle={() => setDescriptionOpen((old) => !old)}
          busy={busy}
        />
        <p className="git-worktree-commit-note">
          All staged paths, even filtered out,{" "}
          {expected ? (
            <>
              go to <strong>{summary.target}</strong>.
            </>
          ) : (
            "are committed."
          )}{" "}
          Hooks and signing apply.
        </p>
        {reason && <p className="git-worktree-commit-note">{reason}</p>}
        <button className="btn primary" type="button" disabled={!canCommit} onClick={commit}>
          {summary.button}
        </button>
      </div>
    </section>
  );
}

type WorkingTreeProps = WorktreeSelection & {
  refreshKey: number;
  onChanged: () => void;
  active?: boolean;
  filter: string;
  onFilter: (text: string) => void;
};

export function GitWorkingTree({
  refreshKey,
  onChanged,
  active = true,
  filter,
  onFilter,
  ...selection
}: WorkingTreeProps) {
  const { readings, reading } = useWorkingTree(refreshKey, active);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ error: boolean; text: string }>();
  const inFlight = useRef(false);
  const block = mutationBlock(readings, reading, busy);
  const run = async (request: GitMutationRequest, label: string, success?: () => void) => {
    if (block || inFlight.current || !active) return;
    inFlight.current = true;
    setBusy(label);
    setResult(undefined);
    try {
      await mutateWorkspaceGit(request);
      success?.();
      setResult({ error: false, text: request.action === "commit" ? "Commit created." : "Index updated." });
    } catch (error) {
      setResult({ error: true, text: errorMessage(error) });
    } finally {
      // Even refusals may indicate a stale index or partially completed Git operation.
      onChanged();
      inFlight.current = false;
      setBusy(null);
    }
  };
  return (
    <section className="git-worktree" aria-label="Working tree">
      <header className="git-pane-title">
        <span>Working tree</span>
        <span className="fact-line">Shared repository</span>
      </header>
      <div className="git-search git-worktree-search">
        <input
          type="search"
          aria-label="Filter working tree paths"
          placeholder="Filter files…"
          value={filter}
          onChange={(e) => onFilter(e.target.value)}
        />
        <p className="fact-line">Stage reads live files, not captured patches.</p>
      </div>
      <div className="git-worktree-groups">
        {groups.map((group, i) => (
          <WorktreeGroup
            key={group.source}
            group={group}
            reading={readings[i]}
            selection={selection}
            filter={filter.trim().toLowerCase()}
            blocked={!!block}
            run={run}
          />
        ))}
      </div>
      <div className="git-worktree-feedback">
        {block && (
          <p className="git-worktree-hint" role="status">
            {block}
          </p>
        )}
        {result && (
          <div className="git-worktree-result">
            <p className={result.error ? "view-error" : "fact-line"} role={result.error ? "alert" : "status"}>
              {result.text}
            </p>
            <button
              className="btn small"
              type="button"
              aria-label="Dismiss Git action result"
              onClick={() => setResult(undefined)}
            >
              ×
            </button>
          </div>
        )}
      </div>
      <CommitEditor staged={listing(readings[0])} blocked={!!block} busy={!!busy} run={run} />
    </section>
  );
}
