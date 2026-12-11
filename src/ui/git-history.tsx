import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { buildGitGraph, type GitGraphEdge, type GitGraphNode, type GitGraphRowLayout } from "./git-graph.ts";
import { GitGlyph, tint } from "./marks.tsx";
import "./git-colors.css";
import "./git-history.css";

export type { GitGraphNode } from "./git-graph.ts";

const rowHeight = 30;
const laneWidth = 13;
const half = rowHeight / 2;
const x = (lane: number) => lane * laneWidth + 16;
// Keep the first parent legible on both grounds and give each fork its own chart hue.
const laneColor = (index: number) => (index === 0 ? "var(--git-blue)" : tint(index));
const graphWidth = (lanes: number) => x(lanes - 1) + 12;

function edgePath({ from, to, kind }: GitGraphEdge) {
  const start = x(from);
  const end = x(to);
  if (kind === "incoming") return `M${start} 0 V${half}`;
  const prefix = kind === "passing" ? `M${start} 0 V${half}` : `M${start} ${half}`;
  if (from === to) return `${prefix} V${rowHeight}`;
  return `${prefix} C${start} ${half + 8} ${end} ${half + 5} ${end} ${rowHeight}`;
}

function GitGraphRow({
  row,
  lanes,
  workingCopy = false,
  head = false,
}: {
  row: GitGraphRowLayout;
  lanes: number;
  workingCopy?: boolean;
  head?: boolean;
}) {
  return (
    <svg className="git-graph-lanes" width={graphWidth(lanes)} height={rowHeight} aria-hidden="true">
      {row.edges.map((edge, index) => (
        <path
          key={index}
          d={edgePath(edge)}
          fill="none"
          stroke={laneColor(edge.color)}
          strokeWidth="1.5"
          strokeDasharray={edge.outside ? "3 2" : undefined}
        />
      ))}
      <circle
        cx={x(row.lane)}
        cy={half}
        r={head || row.merge || workingCopy ? 4.3 : 3.2}
        className="git-graph-dot"
        fill={workingCopy || row.merge ? "var(--git-row-bg)" : laneColor(row.color)}
        stroke={laneColor(row.color)}
        strokeWidth="1.5"
      />
      {head && <circle cx={x(row.lane)} cy={half} r="7" fill="none" stroke={laneColor(row.color)} strokeWidth="1.1" />}
    </svg>
  );
}

type GraphProps<T extends GitGraphNode> = {
  nodes: readonly T[];
  renderRow?: (node: T, color: number) => ReactNode;
  selected?: string | null | undefined;
  onSelect?: ((id: string) => void) | undefined;
  onActivate?: ((id: string) => void) | undefined;
  workingCopyId?: string | undefined;
  head?: string | null | undefined;
  header?: ReactNode;
  label?: string;
  matches?: ReadonlySet<string>;
  activeMatch?: string | undefined;
};

function focusTarget(key: string, element: HTMLElement) {
  switch (key) {
    case "ArrowUp":
      return element.previousElementSibling;
    case "ArrowDown":
      return element.nextElementSibling;
    case "Home":
      return element.parentElement?.firstElementChild;
    case "End":
      return element.parentElement?.lastElementChild;
    default:
      return undefined;
  }
}

function moveFocus(event: KeyboardEvent<HTMLElement>, activate: () => void) {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    activate();
    return;
  }
  const target = focusTarget(event.key, event.currentTarget);
  if (target !== undefined) event.preventDefault();
  if (target instanceof HTMLElement) target.focus();
}

function selectionProps(
  id: string,
  focusId: string | undefined,
  selected: string | null | undefined,
  onSelect: GraphProps<GitGraphNode>["onSelect"],
  onActivate: GraphProps<GitGraphNode>["onActivate"],
) {
  if (!onSelect) return { role: "listitem" };
  return {
    role: "option",
    "aria-selected": id === selected,
    tabIndex: focusId === id ? 0 : -1,
    onClick: () => {
      if (window.getSelection()?.isCollapsed !== false) onSelect(id);
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => moveFocus(event, () => (onActivate ?? onSelect)(id)),
  };
}

// A reusable graph-and-row renderer for ordered parent-linked histories.
export function CommitGraph<T extends GitGraphNode>({
  nodes,
  renderRow,
  selected,
  onSelect,
  onActivate,
  workingCopyId,
  head,
  header,
  label = "Commit history",
  matches,
  activeMatch,
}: GraphProps<T>) {
  const layout = useMemo(() => buildGitGraph(nodes), [nodes]);
  const [focused, setFocused] = useState<string | null>(null);
  const focusId =
    nodes.find((node) => node.id === focused)?.id ?? nodes.find((node) => node.id === selected)?.id ?? nodes[0]?.id;
  const style = { "--git-lanes": `${graphWidth(layout.lanes)}px` } as CSSProperties;
  return (
    <div className="git-graph-scroll" style={style}>
      {header && (
        <div className="git-graph-header label">
          <span className="git-graph-column" title="Commit graph">
            <GitGlyph />
            <span className="git-sr-only">Graph</span>
          </span>
          {header}
        </div>
      )}
      <div className="git-graph-list" role={onSelect ? "listbox" : "list"} aria-label={label}>
        {nodes.map((node, index) => {
          const row = layout.rows[index]!;
          return (
            <div
              key={node.id}
              data-commit={node.id}
              className="git-graph-row"
              {...selectionProps(node.id, focusId, selected, onSelect, onActivate)}
              data-match={matches?.has(node.id) || undefined}
              data-active-match={node.id === activeMatch || undefined}
              onFocus={() => setFocused(node.id)}
            >
              <GitGraphRow
                row={row}
                lanes={layout.lanes}
                workingCopy={node.id === workingCopyId}
                head={node.id === head}
              />
              {renderRow ? renderRow(node, row.color) : <span className="git-graph-name">{node.id}</span>}
              <span className="git-sr-only">
                {node.parents.length ? `Parents: ${node.parents.join(", ")}` : "No parents"}
              </span>
            </div>
          );
        })}
      </div>
      {!nodes.length && <p className="git-history-empty">No commits.</p>}
    </div>
  );
}

export type GitHistoryCommit = GitGraphNode & { subject: string; author?: string; date?: string };
export type GitHistoryRef = {
  name: string;
  shortName: string;
  kind: "local" | "remote" | "tag";
  commit: string;
  symbolicTarget?: string;
};
export const GIT_WORKING_COPY_ID = "WORKTREE";

type HistoryProps = {
  commits: readonly GitHistoryCommit[];
  refs?: readonly GitHistoryRef[] | undefined;
  head?: string | null | undefined;
  currentBranch?: string | null | undefined;
  workingCopy?: boolean | { subject?: string; parents: readonly string[] };
  selected?: string | null | undefined;
  onSelect?: ((id: string) => void) | undefined;
};

function refsByCommit(refs: readonly GitHistoryRef[]) {
  const byCommit = new Map<string, GitHistoryRef[]>();
  for (const ref of refs) {
    if (ref.symbolicTarget) continue;
    const list = byCommit.get(ref.commit) ?? [];
    list.push(ref);
    byCommit.set(ref.commit, list);
  }
  return byCommit;
}

function historyDate(date?: string) {
  if (!date) return "";
  const value = new Date(date);
  return Number.isNaN(value.getTime())
    ? date
    : value.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function CommitContent({
  commit,
  refs,
  currentBranch,
  head,
  color,
}: {
  commit: GitHistoryCommit;
  refs: readonly GitHistoryRef[];
  currentBranch?: string | null | undefined;
  head?: string | null | undefined;
  color: number;
}) {
  const wip = commit.id === GIT_WORKING_COPY_ID;
  const ordered = [...refs].sort(
    (a, b) =>
      Number(b.kind === "local" && b.shortName === currentBranch) -
      Number(a.kind === "local" && a.shortName === currentBranch),
  );
  const hasCurrent = ordered.some((ref) => ref.kind === "local" && ref.shortName === currentBranch);
  return (
    <>
      <span className="git-history-message" title={[commit.subject, ...ordered.map((ref) => ref.shortName)].join("\n")}>
        {head === commit.id && !hasCurrent && (
          <span className="git-ref" data-current="true">
            {currentBranch ?? "HEAD"}
          </span>
        )}
        {ordered.slice(0, 3).map((ref) => (
          <span
            key={ref.name}
            className="git-ref"
            data-kind={ref.kind}
            data-current={(ref.kind === "local" && ref.shortName === currentBranch && head === commit.id) || undefined}
            style={{ "--git-ref-color": laneColor(color) } as CSSProperties}
          >
            <span className="git-ref-glyph" aria-hidden="true">
              {ref.kind === "tag" ? "◇" : ref.kind === "remote" ? "↗" : <GitGlyph />}
            </span>
            {ref.shortName}
          </span>
        ))}
        {ordered.length > 3 && <span className="git-ref git-ref-overflow">+{ordered.length - 3}</span>}
        <span className="git-subject" data-wip={wip || undefined}>
          {commit.subject || "(no subject)"}
        </span>
      </span>
      <span className="git-history-author" title={commit.author}>
        {commit.author}
      </span>
      <span className="git-history-date" title={commit.date}>
        {historyDate(commit.date)}
      </span>
      <span className="git-history-id" title={wip ? undefined : commit.id}>
        {wip ? "" : commit.id.slice(0, 8)}
      </span>
    </>
  );
}

function withWorkingCopy(
  commits: HistoryProps["commits"],
  workingCopy: HistoryProps["workingCopy"],
  head: HistoryProps["head"],
) {
  if (!workingCopy) return commits;
  const parent = head === undefined ? commits[0]?.id : head;
  const row: GitHistoryCommit = {
    id: GIT_WORKING_COPY_ID,
    parents: typeof workingCopy === "object" ? workingCopy.parents : parent ? [parent] : [],
    subject: typeof workingCopy === "object" ? (workingCopy.subject ?? "Working copy") : "Working copy",
  };
  return [row, ...commits];
}

function findCommits(
  nodes: readonly GitHistoryCommit[],
  refs: ReadonlyMap<string, readonly GitHistoryRef[]>,
  text: string,
) {
  const query = text.trim().toLowerCase();
  if (!query) return [];
  return nodes.filter((node) =>
    [node.subject, node.author, node.id, ...(refs.get(node.id) ?? []).map((ref) => ref.shortName)].some((field) =>
      field?.toLowerCase().includes(query),
    ),
  );
}

function HistorySearch({
  query,
  results,
  index,
  navigate,
  search,
}: {
  query: string;
  results: readonly GitHistoryCommit[];
  index: number;
  navigate: (index: number) => void;
  search: (query: string) => void;
}) {
  const active = Math.min(index, Math.max(0, results.length - 1));
  const next = (step: number) => {
    const to = (active + step + results.length) % results.length;
    if (!results[to]) return;
    navigate(to);
  };
  return (
    <form
      className="git-history-search"
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        next(1);
      }}
    >
      <input
        type="search"
        aria-label="Find commits"
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          next(-1);
        }}
        placeholder="Find message, author, ref, hash…"
        value={query}
        onChange={(event) => {
          search(event.target.value);
        }}
      />
      {query && (
        <span className="git-history-search-count" aria-live="polite">
          {results.length ? `${active + 1}/${results.length}` : "0 matches"}
        </span>
      )}
      <button
        type="button"
        className="btn small"
        aria-label="Previous match"
        title="Previous match (Shift+Enter)"
        disabled={!results.length}
        onClick={() => next(-1)}
      >
        ↑
      </button>
      <button
        type="submit"
        className="btn small"
        aria-label="Next match"
        title="Next match (Enter)"
        disabled={!results.length}
      >
        ↓
      </button>
    </form>
  );
}

function revealRow(frame: HTMLDivElement | null, id: string) {
  const row = frame?.querySelector<HTMLElement>(`[data-commit="${CSS.escape(id)}"]`);
  const scroll = frame?.querySelector<HTMLElement>(".git-graph-scroll");
  if (!row || !scroll) return;
  // Reveal a row within history, without pulling a surrounding pane or page.
  const outer = scroll.getBoundingClientRect();
  const inner = row.getBoundingClientRect();
  const header = scroll.querySelector<HTMLElement>(".git-graph-header")?.offsetHeight ?? 0;
  if (inner.top < outer.top + header) scroll.scrollTop -= outer.top + header - inner.top;
  else if (inner.bottom > outer.bottom) scroll.scrollTop += inner.bottom - outer.bottom;
}

export function GitHistory({
  commits,
  refs = [],
  head,
  currentBranch,
  workingCopy = true,
  selected,
  onSelect,
}: HistoryProps) {
  const nodes = useMemo(() => withWorkingCopy(commits, workingCopy, head), [commits, workingCopy, head]);
  const byCommit = useMemo(() => refsByCommit(refs), [refs]);
  const [query, setQuery] = useState("");
  const [matchIndex, setMatchIndex] = useState(0);
  const results = useMemo(() => findCommits(nodes, byCommit, query), [nodes, byCommit, query]);
  const matches = useMemo(() => new Set(results.map((node) => node.id)), [results]);
  const frame = useRef<HTMLDivElement>(null);
  const reveal = (id: string) => revealRow(frame.current, id);
  useEffect(() => {
    if (selected) revealRow(frame.current, selected);
  }, [selected, nodes]);
  const search = (text: string) => {
    setQuery(text);
    setMatchIndex(0);
    const first = findCommits(nodes, byCommit, text)[0];
    if (first) reveal(first.id);
  };
  return (
    <div className="git-history" ref={frame}>
      <HistorySearch
        query={query}
        results={results}
        search={search}
        index={matchIndex}
        navigate={(index) => {
          setMatchIndex(index);
          const match = results[index];
          if (match) reveal(match.id);
        }}
      />
      <CommitGraph
        nodes={nodes}
        selected={selected}
        onSelect={onSelect}
        head={head}
        workingCopyId={GIT_WORKING_COPY_ID}
        matches={matches}
        activeMatch={results[Math.min(matchIndex, results.length - 1)]?.id}
        header={
          <>
            <span>Message</span>
            <span className="git-history-author">Author</span>
            <span className="git-history-date">Date</span>
            <span className="git-history-id">Commit</span>
          </>
        }
        renderRow={(commit, color) => (
          <CommitContent
            commit={commit}
            refs={byCommit.get(commit.id) ?? []}
            currentBranch={currentBranch}
            head={head}
            color={color}
          />
        )}
      />
      {workingCopy && commits.length === 0 && <p className="git-history-empty">No commits.</p>}
    </div>
  );
}
