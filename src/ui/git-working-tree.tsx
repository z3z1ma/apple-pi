import {
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  sameMutationState,
  type ChangeSource,
  type GitMutationRequest,
  type GitMutationState,
  type WorkspaceChange,
  type WorkspaceHistory,
  type WorkspaceChangesList,
} from "../core/workspace-changes.ts";
import { mutateWorkspaceGit, workspaceChanges } from "./api.ts";
import { useViewRoot } from "./view-root.ts";
import { buildPathTree, statusLabels } from "./git-path-tree.ts";
import { TreeList } from "./tree-list.tsx";
import "./git-working-tree.css";

type WorkSource = Exclude<ChangeSource, "revisions">;
const groups = [
  { source: "staged", title: "Staged" },
  { source: "unstaged", title: "Unstaged" },
  { source: "untracked", title: "Untracked" },
] as const;

type GroupReading = { value: WorkspaceChangesList } | { error: string };
type Snapshot = { key: number; readings: GroupReading[] };
const listing = (reading?: GroupReading) => (reading && "value" in reading ? reading.value : undefined);
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

function historyGroups(history: WorkspaceHistory | undefined, project: string): GroupReading[] | undefined {
  if (!history?.workingFiles) return;
  const { workingFiles, workingTree, root, readAt, mutationState } = history;
  return groups.map(({ source }) => {
    const files = workingFiles[source];
    const count = workingTree[source];
    if (!files || count === null) return { error: `Could not read ${source} paths.` };
    return { value: { project, root, readAt, mutationState, source, files, truncated: count > files.length } };
  });
}

// Retain the old rows during a refresh to preserve scroll, but never use their stale guard for a mutation.
function useWorkingTree(root: string, refreshKey: number, active: boolean) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [pending, setPending] = useState(true);
  useEffect(() => {
    if (!active) return;
    let current = true;
    setPending(true);
    Promise.all(
      groups.map(({ source }) =>
        workspaceChanges(root, source).then<GroupReading, GroupReading>(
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
  }, [root, refreshKey, active]);
  return { readings: snapshot?.readings ?? [], reading: pending || snapshot?.key !== refreshKey };
}

function mutationBlock(readings: GroupReading[], reading: boolean, busy: string | null): string | undefined {
  if (busy) return busy;
  if (reading) return "Reading working tree…";
  if (readings.some((group) => "error" in group)) return "Could not read all changes.";
  const state = listing(readings[0])?.mutationState;
  if (!state || !readings.every((group) => sameMutationState(state, listing(group)?.mutationState)))
    return "Could not verify the Git index.";
  if (readings.some((group) => listing(group)?.files.some((file) => file.status === "U")))
    return "Unmerged paths block staging and commits.";
  return undefined;
}

type WorktreeSelection = {
  source: ChangeSource;
  file: string | null;
  onSelect: (source: WorkSource, path: string) => void;
};

const stageScope = "Stage uses current file contents, not the captured diff.";

function PathAction({
  path,
  source,
  blocked,
  overlap,
  act,
}: {
  path: string;
  source: WorkSource;
  blocked: boolean;
  overlap: boolean;
  act: (path: string) => void;
}) {
  const action = source === "staged" ? "Unstage" : "Stage";
  const detail = source === "staged" ? "Also has working tree changes." : "Already has staged changes.";
  const description = [overlap && detail, source !== "staged" && stageScope].filter(Boolean).join(" ");
  return (
    <>
      {overlap && (
        <span className="git-worktree-overlap" title={detail}>
          {source === "staged" ? "More edits" : "Also staged"}
        </span>
      )}
      <button
        className="git-worktree-action link"
        tabIndex={-1}
        title={`${action} ${path}${description ? ` · ${description}` : ""}`}
        aria-description={description || undefined}
        type="button"
        disabled={blocked}
        onClick={(event) => {
          event.stopPropagation();
          act(path);
        }}
        aria-label={`${action} ${path}`}
      >
        {action}
      </button>
    </>
  );
}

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
  if (!reading) return null;
  if ("error" in reading)
    return (
      <p className="view-error git-worktree-hint" role="alert">
        {reading.error}
      </p>
    );
  if (reading.value.truncated)
    return (
      <p className="git-worktree-hint">
        Only the first {reading.value.files.length} paths are listed. Use individual actions.
      </p>
    );
  if (!matching && reading.value.files.length) return <p className="git-worktree-empty">No matching paths.</p>;
  return null;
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
  const { source } = group;
  if (matching.length < 2) return null;
  const request = bulkRequest(source, matching, value);
  const scope = `${matching.length} ${source} paths${filter ? " matching the filter" : ""}, including folded folders.${source === "staged" ? "" : ` ${stageScope}`}`;
  const action = source === "staged" ? "Unstage" : "Stage";
  return (
    <button
      type="button"
      className="btn small git-worktree-bulk"
      disabled={blocked || !request}
      title={request ? `${action} ${scope}` : "Bulk action unavailable for an incomplete or oversized list"}
      aria-description={scope}
      onClick={() =>
        request && run(request, `${action === "Stage" ? "Staging" : "Unstaging"} ${matching.length} paths…`)
      }
    >
      {action} {filter ? `${matching.length} matching` : `all ${matching.length}`}
    </button>
  );
}

function selectedPath(selection: WorktreeSelection, source: WorkSource) {
  return selection.source === source ? selection.file : null;
}

type GroupView = {
  group: (typeof groups)[number];
  reading: GroupReading | undefined;
  matching: WorkspaceChange[];
};

type Jump = { source: WorkSource; expand?: boolean };

function FolderToggle({
  title,
  folders,
  folds,
}: {
  title: string;
  folders: string[];
  folds: ReturnType<typeof useDirectoryFolds>;
}) {
  if (!folders.length) return null;
  const collapse = folds.expanded.length === folders.length;
  const label = `${collapse ? "Collapse" : "Expand"} ${title.toLowerCase()} folders`;
  return (
    <button
      className="git-worktree-fold"
      type="button"
      title={label}
      aria-label={label}
      onClick={() => folds.onExpandedChange(collapse ? [] : folders)}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
        <path d={collapse ? "M4 2l4 4 4-4M4 14l4-4 4 4" : "M4 6l4-4 4 4M4 10l4 4 4-4"} />
      </svg>
    </button>
  );
}

function pathLayout(matching: WorkspaceChange[], flat: boolean, action: (item: WorkspaceChange) => ReactNode) {
  if (!flat) return buildPathTree(matching, action);
  const items = matching.map((item) => ({
    id: item.path,
    label: item.path,
    marker: item.status,
    accessibleLabel: `${statusLabels[item.status] ?? item.status}: ${item.path}`,
    action: action(item),
  }));
  return { items, folders: [] };
}

// A search can reveal a group without discarding how the unfiltered tree was arranged.
function useGroupOpen(filter: string) {
  const [open, setOpen] = useState(true);
  const [collapsedQuery, setCollapsedQuery] = useState("");
  if (!filter) return [open, setOpen] as const;
  return [collapsedQuery !== filter, (next: boolean) => setCollapsedQuery(next ? "" : filter)] as const;
}

// TreeList keeps focus on the tree while arrows move its active descendant. Expose
// only that path's action on Tab, not a tab stop for every file in the repository.
function tabToPathAction(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "Tab" || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented)
    return;
  const tree = event.target;
  if (!(tree instanceof HTMLElement) || tree.getAttribute("role") !== "tree") return;
  const action = tree.querySelector<HTMLButtonElement>("[data-active] .git-worktree-action:enabled");
  if (!action) return;
  event.preventDefault();
  action.focus();
}

function revealActiveRow(event: FocusEvent<HTMLElement>) {
  const tree = event.target;
  if (!tree.matches('[role="tree"]:focus-visible')) return;
  tree.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" });
}

function WorktreeGroup({
  view,
  selection,
  filter,
  flat,
  jump,
  overlap,
  blocked,
  run,
}: {
  view: GroupView;
  selection: WorktreeSelection;
  filter: string;
  flat: boolean;
  jump: Jump | undefined;
  overlap: Set<string>;
  blocked: boolean;
  run: (request: GitMutationRequest, label: string) => void;
}) {
  const [open, setOpen] = useGroupOpen(filter);
  const section = useRef<HTMLElement>(null);
  const { group, reading, matching } = view;
  const { title, source } = group;
  const value = listing(reading);
  const selected = selectedPath(selection, source);
  const act = (path: string) => {
    if (blocked || !value?.mutationState) return;
    const expected = value.mutationState;
    const request: GitMutationRequest =
      source === "staged" ? { action: "unstage", path, expected } : { action: "stage", source, path, expected };
    run(request, `${source === "staged" ? "Unstaging" : "Staging"} ${path}…`);
  };
  const action = ({ path }: WorkspaceChange) => (
    <PathAction path={path} source={source} blocked={blocked} overlap={overlap.has(path)} act={act} />
  );
  const tree = pathLayout(matching, flat, action);
  const folds = useDirectoryFolds(filter, selected, tree.folders);
  useLayoutEffect(() => {
    if (!jump) return;
    setOpen(true);
    if (jump.expand) folds.onExpandedChange(tree.folders);
    const frame = requestAnimationFrame(() => {
      section.current?.querySelector<HTMLButtonElement>(".git-worktree-toggle")?.focus({ preventScroll: true });
      section.current?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [jump]);
  useLayoutEffect(() => {
    if (!selected) return;
    setOpen(true);
    const frame = requestAnimationFrame(() =>
      section.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [selected]);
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
    <section ref={section} className="git-worktree-group" onKeyDown={tabToPathAction} onFocus={revealActiveRow}>
      <header className="git-worktree-group-head">
        <button className="git-worktree-toggle" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span>{title}</span>
          <GroupCount value={value} matching={matching.length} filter={filter} />
        </button>
        {open && <FolderToggle title={title} folders={tree.folders} folds={folds} />}
        {open && (
          <GroupActions group={group} value={value} matching={matching} filter={filter} blocked={blocked} run={run} />
        )}
      </header>
      {open && (
        <>
          <GroupMessages reading={reading} matching={matching.length} />
          {matching.length > 0 && (
            <TreeList
              label={`${title} paths`}
              className={flat ? "git-worktree-flat" : ""}
              items={tree.items}
              selected={selected}
              onSelect={(path) => {
                if (matching.some((item) => item.path === path)) selection.onSelect(source, path);
              }}
              {...folds}
            />
          )}
        </>
      )}
    </section>
  );
}

function stagedSummary(staged?: WorkspaceChangesList) {
  const size = staged?.files.length ?? 0;
  return {
    count: staged ? `${size}${staged.truncated ? "+" : ""} staged` : "—",
    button: size ? `Commit ${size} staged ${size === 1 ? "path" : "paths"}` : "Commit staged changes",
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
          <textarea rows={3} value={body} maxLength={16000} disabled={busy} onChange={(e) => setBody(e.target.value)} />
        </label>
      )}
    </div>
  );
}

function CommitScope({
  id,
  staged,
  matching,
  show,
}: {
  id: string;
  staged: WorkspaceChangesList | undefined;
  matching: number;
  show: () => void;
}) {
  if (staged?.truncated)
    return (
      <p id={id} className="git-worktree-commit-note" role="status">
        Staged list incomplete. Commit unavailable.
      </p>
    );
  const hidden = (staged?.files.length ?? 0) - matching;
  if (!hidden)
    return (
      <span hidden id={id}>
        Commit includes all staged changes.
      </span>
    );
  return (
    <p id={id} className="git-worktree-commit-note" role="status">
      Includes {hidden} {hidden === 1 ? "path" : "paths"} outside the filter.{" "}
      <button type="button" className="link" onClick={show}>
        Show all staged
      </button>
    </p>
  );
}

function CommitHeading({
  count,
  open,
  toggle,
  draft,
}: {
  count: string;
  open: boolean;
  toggle: () => void;
  draft: string;
}) {
  return (
    <button type="button" className="git-pane-title git-worktree-toggle" aria-expanded={open} onClick={toggle}>
      <span>Commit{!open && draft ? " · Draft" : ""}</span>
      <span className="count">{count}</span>
    </button>
  );
}

function useDraftState(expected: GitMutationState | null | undefined, drafting: boolean) {
  // A background refresh must never authorize a draft against a different index or checkout.
  const [reviewed, setReviewed] = useState<GitMutationState | null>();

  useEffect(() => {
    if (!drafting) setReviewed(undefined);
    else if (reviewed === undefined) setReviewed(expected ?? null);
  }, [drafting, expected, reviewed]);
  const changed = drafting && reviewed !== undefined && !sameMutationState(reviewed, expected);
  return { changed, setReviewed };
}

function readyToCommit(staged: WorkspaceChangesList | undefined, subject: string) {
  return !!staged?.mutationState && !staged.truncated && !!staged.files.length && !!subject.trim();
}

function CommitEditor({
  staged,
  matching,
  show,
  blocked,
  busy,
  run,
}: {
  staged?: WorkspaceChangesList | undefined;
  matching: number;
  show: () => void;
  blocked: boolean;
  busy: boolean;
  run: (request: GitMutationRequest, label: string, success?: () => void) => void;
}) {
  const [open, setOpen] = useState(true);
  const note = useId();
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const expected = staged?.mutationState;
  const { changed, setReviewed } = useDraftState(expected, !!(subject || body));
  const summary = stagedSummary(staged);
  const canCommit = !changed && !blocked && readyToCommit(staged, subject);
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
      <CommitHeading count={summary.count} open={open} toggle={() => setOpen(!open)} draft={subject || body} />
      {open && (
        <div className="git-worktree-editor">
          <label>
            <input
              aria-label="Commit subject"
              placeholder="Commit subject"
              type="text"
              value={subject}
              maxLength={1024}
              disabled={busy}
              onChange={(e) => setSubject(e.target.value)}
            />
          </label>
          <CommitDescription
            body={body}
            setBody={setBody}
            open={descriptionOpen}
            toggle={() => setDescriptionOpen((old) => !old)}
            busy={busy}
          />
          {changed && expected && (
            <p className="git-worktree-commit-note" role="status">
              Branch, HEAD or staged contents changed. Review the staged files.{" "}
              <button type="button" className="link" disabled={blocked} onClick={() => setReviewed(expected)}>
                Use updated state
              </button>
            </p>
          )}
          <CommitScope id={note} staged={staged} matching={matching} show={show} />
          <button className="btn primary" type="button" aria-describedby={note} disabled={!canCommit} onClick={commit}>
            {summary.button}
          </button>
        </div>
      )}
    </section>
  );
}

type WorkingTreeProps = WorktreeSelection & {
  recapture: (() => void) | undefined;
  history: WorkspaceHistory | undefined;
  unavailable: boolean;
  refreshKey: number;
  onChanged: () => void;
  active?: boolean;
  filter: string;
  onFilter: (text: string) => void;
};

function workingSummary(readings: GroupReading[], filter: string) {
  // A path can have both staged and unstaged edits; don't count it twice in the pane total.
  const paths = new Set<string>();
  const matched = new Set<string>();
  const overlap = new Set<string>();
  const views = groups.map((group, index) => {
    const reading = readings[index];
    const matching =
      listing(reading)?.files.filter(({ path }) => {
        if (paths.has(path)) overlap.add(path);
        paths.add(path);
        if (filter && !path.toLowerCase().includes(filter)) return false;
        matched.add(path);
        return true;
      }) ?? [];
    return { group, reading, matching };
  });
  const complete =
    readings.length === groups.length && readings.every((group) => "value" in group && !group.value.truncated);
  const clean = complete && paths.size === 0;
  const total = complete ? paths.size : paths.size ? `${paths.size}+` : "—";
  return { clean, total, matched: matched.size, views, overlap, large: paths.size > 20 };
}

function WorkingControls({
  summary,
  filter,
  onFilter,
  onSelect,
  flat,
  setFlat,
  jump,
}: {
  summary: ReturnType<typeof workingSummary>;
  filter: string;
  onFilter: (text: string) => void;
  onSelect: WorktreeSelection["onSelect"];
  flat: boolean;
  setFlat: (flat: boolean) => void;
  jump: (target: Jump) => void;
}) {
  const { total, matched, views, large } = summary;
  return (
    <>
      <header className="git-pane-title git-worktree-title">
        <span>Working tree</span>
        <span className="count" role="status" title="Unique paths across groups">
          {filter.trim() && `${matched} / `}
          {total}
        </span>
        <div role="group" aria-label="Working tree layout" className="git-worktree-layout">
          <button type="button" aria-pressed={!flat} onClick={() => setFlat(false)} title="Group by folder">
            Tree
          </button>
          <button type="button" aria-pressed={flat} onClick={() => setFlat(true)} title="Show full paths">
            List
          </button>
        </div>
      </header>
      <div className="git-search git-worktree-search">
        <input
          type="search"
          aria-label="Filter working tree paths"
          placeholder="Filter paths"
          title="Filter paths · Enter opens the first match"
          value={filter}
          onChange={(e) => onFilter(e.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape" && filter) {
              event.preventDefault();
              event.stopPropagation();
              onFilter("");
            }
            if (event.key !== "Enter") return;
            event.preventDefault();
            const first = views.find((view) => view.matching.length);
            if (!first) return;
            onSelect(first.group.source, first.matching[0]!.path);
            const root = event.currentTarget.closest(".git-workspace");
            requestAnimationFrame(() =>
              root?.querySelector<HTMLElement>(".git-diff-pane")?.focus({ preventScroll: true }),
            );
          }}
        />
        {large && (
          <select
            aria-label="Jump to working tree group"
            value=""
            onChange={(event) => {
              const destination = event.currentTarget.value;
              if (destination === "commit") {
                const editor = event.currentTarget.closest(".git-worktree")?.querySelector(".git-worktree-commit");
                editor?.querySelector<HTMLElement>("input:enabled, .git-worktree-toggle[aria-expanded=false]")?.focus();
                return;
              }
              const group = groups.find((item) => item.source === destination);
              if (group) jump({ source: group.source });
            }}
          >
            <option value="" disabled>
              Jump…
            </option>
            {views.map(({ group, matching }) => (
              <option key={group.source} value={group.source} disabled={!matching.length}>
                {group.title} · {matching.length}
              </option>
            ))}
            <option value="commit">Commit</option>
          </select>
        )}
      </div>
      {views.some(({ group, matching }) => group.source !== "staged" && matching.length > 0) && (
        <p className="git-worktree-stage-scope">{stageScope}</p>
      )}
    </>
  );
}

function useGroups(
  root: string,
  history: WorkspaceHistory | undefined,
  refreshKey: number,
  active: boolean,
  unavailable: boolean,
) {
  const live = useMemo(() => historyGroups(history, root), [history, root]);
  // Older hosts expose counts only. Never duplicate the three reads on a current host.
  const fallback = useWorkingTree(root, refreshKey, active && !!history && !live);
  const readings = live ?? fallback.readings;
  const reading = unavailable || (!live && fallback.reading);
  return { readings, reading };
}

function StagedSnapshot({ recapture }: Pick<WorkingTreeProps, "recapture">) {
  if (!recapture) return null;
  return (
    <p className="git-worktree-commit-note" role="status">
      The staged diff is from an older index.{" "}
      <button type="button" className="link" onClick={recapture}>
        Refresh staged diff
      </button>
    </p>
  );
}

export function GitWorkingTree({
  recapture,
  history,
  unavailable,
  refreshKey,
  onChanged,
  active = true,
  filter,
  onFilter,
  ...selection
}: WorkingTreeProps) {
  const root = useViewRoot();
  const { readings, reading } = useGroups(root, history, refreshKey, active, unavailable);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ error: boolean; text: string }>();
  const inFlight = useRef(false);
  const block = mutationBlock(readings, reading, busy);
  const query = filter.trim().toLowerCase();
  const summary = useMemo(() => workingSummary(readings, query), [readings, query]);
  const [flat, setFlat] = useState(false);
  const [jump, setJump] = useState<Jump>();
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (summary.clean) setJump(undefined);
  }, [summary.clean]);
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [query]);
  const run = async (request: GitMutationRequest, label: string, success?: () => void) => {
    if (block || inFlight.current || !active) return;
    inFlight.current = true;
    setBusy(label);
    setResult(undefined);
    try {
      await mutateWorkspaceGit(root, request);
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
      <WorkingControls
        summary={summary}
        filter={filter}
        onFilter={onFilter}
        onSelect={selection.onSelect}
        flat={flat}
        setFlat={setFlat}
        jump={setJump}
      />
      <div className="git-worktree-groups" ref={scroller}>
        {summary.clean ? (
          <p className="git-worktree-clean">Working tree is clean.</p>
        ) : readings.length ? (
          summary.views.map((view) => (
            <WorktreeGroup
              key={view.group.source}
              view={view}
              selection={selection}
              filter={query}
              flat={flat}
              jump={jump?.source === view.group.source ? jump : undefined}
              overlap={summary.overlap}
              blocked={!!block}
              run={run}
            />
          ))
        ) : (
          <p className="git-worktree-clean" role="status">
            Reading working tree…
          </p>
        )}
      </div>
      <div className="git-worktree-feedback">
        <StagedSnapshot recapture={recapture} />
        {readings.length > 0 && block && (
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
      <CommitEditor
        staged={listing(readings[0])}
        matching={summary.views[0]!.matching.length}
        show={() => {
          onFilter("");
          setJump({ source: "staged", expand: true });
        }}
        blocked={!!block || !!recapture}
        busy={!!busy}
        run={run}
      />
    </section>
  );
}
