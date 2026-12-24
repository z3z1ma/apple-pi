import {
  memo,
  useId,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import type { RevisionPair } from "../core/workspace-changes.ts";
import type { StartComparison } from "./git-comparison.ts";
import { onMenuKeys } from "./context-menu.ts";
import {
  buildGitGraph,
  firstParentPath,
  type GitGraphEdge,
  type GitGraphNode,
  type GitGraphRowLayout,
} from "./git-graph.ts";
import { overviewRuns } from "./git-overview.ts";
import { GitGlyph, tint } from "./marks.tsx";
import "./git-colors.css";
import "./git-history.css";

export type { GitGraphNode } from "./git-graph.ts";

const rowHeight = 34;

const half = rowHeight / 2;
const x = (lane: number, lanes: number) => lane * (lanes > 7 ? 10 : 13) + (lanes > 3 ? 16 : 27);
// Keep the first parent legible on both grounds and give each fork its own chart hue.
const laneColor = (index: number) => (index === 0 ? "var(--git-teal)" : tint(index));
const graphWidth = (lanes: number) => Math.max(52, x(lanes - 1, lanes) + 12);

function edgePath({ from, to, kind }: GitGraphEdge, lanes: number) {
  const start = x(from, lanes);
  const end = x(to, lanes);
  if (kind === "incoming") return `M${start} 0 V${half}`;
  const prefix = kind === "passing" ? `M${start} 0 V${half}` : `M${start} ${half}`;
  if (from === to) return `${prefix} V${rowHeight}`;
  return `${prefix} C${start} ${half + 8} ${end} ${half + 5} ${end} ${rowHeight}`;
}

const GitGraphRow = memo(function GitGraphRow({
  row,
  lanes,
  path,
  workingCopy = false,
  head = false,
}: {
  row: GitGraphRowLayout;
  lanes: number;
  path: ReadonlySet<GitGraphEdge>;
  workingCopy?: boolean;
  head?: boolean;
}) {
  return (
    <svg className="git-graph-lanes" width={graphWidth(lanes)} height={rowHeight} aria-hidden="true">
      {row.edges.map((edge, index) => (
        <path
          key={index}
          d={edgePath(edge, lanes)}
          fill="none"
          stroke={laneColor(edge.color)}
          strokeWidth={path.has(edge) ? 2.5 : 1.5}
          opacity={path.size && !path.has(edge) ? 0.62 : 1}
          strokeDasharray={edge.outside ? "3 2" : undefined}
        />
      ))}
      {head && (
        <circle cx={x(row.lane, lanes)} cy={half} r="7" fill="none" stroke={laneColor(row.color)} opacity="0.55" />
      )}
      <circle
        cx={x(row.lane, lanes)}
        cy={half}
        r={head || row.merge || workingCopy ? 4.3 : 3.2}
        className="git-graph-dot"
        fill={head ? laneColor(row.color) : "var(--git-row-bg)"}
        stroke={laneColor(row.color)}
        strokeWidth="1.5"
      />
      {row.merge && !head && <circle cx={x(row.lane, lanes)} cy={half} r="1.6" fill={laneColor(row.color)} />}
    </svg>
  );
});

type GraphProps<T extends GitGraphNode> = {
  nodes: readonly T[];
  renderRow?: (node: T, color: number) => ReactNode;
  selected?: string | null | undefined;
  onSelect?: ((id: string) => void) | undefined;
  onActivate?: ((id: string) => void) | undefined;
  pressMode?: "direct" | "repeat";
  workingCopyId?: string | undefined;
  head?: string | null | undefined;
  header?: ReactNode;
  footer?: ReactNode;
  label?: string;
  matches?: ReadonlySet<string>;
  activeMatch?: string | undefined;
};

function pageTarget(key: string, element: HTMLElement) {
  const list = element.parentElement;
  if (!list) return null;
  const size = Math.max(1, Math.floor((list.parentElement?.clientHeight ?? 0) / rowHeight) - 1);
  const index = Array.prototype.indexOf.call(list.children, element);
  return list.children[Math.max(0, Math.min(list.children.length - 1, index + (key === "PageUp" ? -size : size)))];
}

function focusTarget(key: string, element: HTMLElement) {
  switch (key) {
    case "ArrowUp":
      return element.previousElementSibling;
    case "ArrowDown":
      return element.nextElementSibling;
    case "PageUp":
    case "PageDown":
      return pageTarget(key, element);
    case "Home":
      return element.parentElement?.firstElementChild;
    case "End":
      return element.parentElement?.lastElementChild;
    default:
      return undefined;
  }
}

function moveFocus(event: KeyboardEvent<HTMLElement>, activate: () => void) {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    activate();
    return;
  }
  const target = focusTarget(event.key, event.currentTarget);
  if (target !== undefined) event.preventDefault();
  if (target instanceof HTMLElement) target.focus();
}

function repeatedPress(event: MouseEvent, mode: GraphProps<GitGraphNode>["pressMode"]) {
  return !!mode && event.detail > 1;
}

function selectionProps(
  id: string,
  focusId: string | undefined,
  selected: string | null | undefined,
  onSelect: GraphProps<GitGraphNode>["onSelect"],
  onActivate: GraphProps<GitGraphNode>["onActivate"],
  pressMode: GraphProps<GitGraphNode>["pressMode"],
  pending: { current: string | null },
) {
  if (!onSelect) return { role: "listitem" };
  return {
    role: "option",
    "aria-selected": id === selected,
    tabIndex: focusId === id ? 0 : -1,
    onMouseDown: (event: MouseEvent) => {
      if (repeatedPress(event, pressMode)) event.preventDefault();
    },
    onClick: (event: MouseEvent) => {
      if (window.getSelection()?.isCollapsed === false) return;
      // A widget may emit on the first press (unbound or already selected).
      // Only a first click that chose a new bound item needs a second press.
      if (repeatedPress(event, pressMode)) {
        if (event.detail === 2 && pending.current === id && selected === id) onActivate?.(id);
        pending.current = null;
        return;
      }
      pending.current = pressMode === "repeat" && selected !== id ? id : null;
      onSelect(id);
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => moveFocus(event, () => (onActivate ?? onSelect)(id)),
  };
}

function graphFocus(nodes: readonly GitGraphNode[], focused: string | null, selected: string | null | undefined) {
  return (
    nodes.find((node) => node.id === focused)?.id ?? nodes.find((node) => node.id === selected)?.id ?? nodes[0]?.id
  );
}

// A reusable graph-and-row renderer for ordered parent-linked histories.
export function CommitGraph<T extends GitGraphNode>({
  nodes,
  renderRow,
  selected,
  onSelect,
  onActivate,
  pressMode,
  workingCopyId,
  head,
  header,
  footer,
  label = "Commit history",
  matches,
  activeMatch,
}: GraphProps<T>) {
  const pending = useRef<string | null>(null);
  const layout = useMemo(() => buildGitGraph(nodes), [nodes]);
  const start = layout.lanes > 1 ? selected : null;
  const path = useMemo(() => firstParentPath(layout, start), [layout, start]);
  const [focused, setFocused] = useState<string | null>(null);
  const focusId = graphFocus(nodes, focused, selected);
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
      <div
        className="git-graph-list"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(null);
        }}
        role={onSelect ? "listbox" : "list"}
        aria-label={label}
      >
        {nodes.map((node, index) => {
          const row = layout.rows[index]!;
          return (
            <div
              key={node.id}
              data-commit={node.id}
              onDoubleClick={
                onActivate && !pressMode
                  ? (event) => {
                      if (
                        window.getSelection()?.isCollapsed !== false &&
                        !event.currentTarget.querySelector(".git-folded-run")
                      )
                        onActivate(node.id);
                    }
                  : undefined
              }
              className="git-graph-row"
              {...selectionProps(node.id, focusId, selected, onSelect, onActivate, pressMode, pending)}
              data-match={matches?.has(node.id) || undefined}
              data-active-match={node.id === activeMatch || undefined}
              onFocus={() => setFocused(node.id)}
            >
              <GitGraphRow
                row={row}
                path={path}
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
      {footer}
    </div>
  );
}

export type GitHistoryCommit = GitGraphNode & {
  subject: string;
  folded?: number;
  until?: string;
  author?: string;
  date?: string;
};
export type GitHistoryRef = {
  name: string;
  shortName: string;
  kind: "local" | "remote" | "tag";
  commit: string;
  symbolicTarget?: string;
};
export const GIT_WORKING_COPY_ID = "WORKTREE";

type HistoryProps = {
  onCompare?: StartComparison;
  comparison?: RevisionPair | undefined;
  onOpen?: (id: string) => void;
  browseTip: (id: string) => void;
  loading: boolean;
  scopeActions?: ReactNode;
  footer?: ReactNode;
  actions?: ReactNode;
  overview: boolean;
  setOverview: (show: boolean) => void;
  truncated?: boolean;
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

const recentDate = new Intl.DateTimeFormat("en-GB", { month: "short", day: "numeric", timeZone: "UTC" });
const olderDate = new Intl.DateTimeFormat(undefined, { year: "2-digit", month: "2-digit", day: "2-digit" });
function historyDate(date?: string) {
  if (!date) return "";
  const value = new Date(date);
  if (Number.isNaN(value.getTime())) return date;
  return (new Date().getFullYear() === value.getFullYear() ? recentDate : olderDate).format(value);
}

// Literal terms, including punctuation in refs, never become regular expressions.
function highlight(text: string | undefined, terms: readonly string[]) {
  if (!terms.length || !text) return text;
  const lower = text.toLowerCase();
  const spans: [number, number][] = [];
  for (const term of terms) {
    if (!term) continue;
    for (let i = lower.indexOf(term); i >= 0; i = lower.indexOf(term, i + term.length)) {
      spans.push([i, i + term.length]);
    }
  }
  if (!spans.length) return text;
  const parts: ReactNode[] = [];
  let end = 0;
  for (const [from, to] of spans.sort(([a], [b]) => a - b)) {
    if (to <= end) continue;
    if (from > end) parts.push(text.slice(end, from));
    parts.push(<mark key={to}>{text.slice(Math.max(from, end), to)}</mark>);
    end = to;
  }
  return [...parts, text.slice(end)];
}

function OverflowRefs({ count }: { count: number }) {
  if (count < 2) return null;
  return (
    <span className="git-ref git-ref-overflow">
      <span className="git-overflow-narrow">+{count - 1}</span>
      {count > 3 && <span className="git-overflow-wide">+{count - 3}</span>}
    </span>
  );
}

function Ancestry({ parents, outside }: { parents: readonly string[]; outside: boolean }) {
  if (!parents.length) return <span className="git-ancestry">Root</span>;
  if (outside) return <span className="git-ancestry">{parents.length > 1 ? "Merge · " : ""}Continues</span>;
  if (parents.length > 1) return <span className="git-ancestry">Merge</span>;
  return null;
}

function commitTitle(commit: GitHistoryCommit, refs: GitHistoryRef[], outside: boolean) {
  const lines = [commit.subject, ...refs.map((ref) => ref.shortName)];
  if (!commit.parents.length && commit.id !== GIT_WORKING_COPY_ID) lines.push("Root commit · no parents");
  if (commit.parents.length > 1) lines.push(`Merge · ${commit.parents.length} parents`);
  if (outside) lines.push("Dashed line · parent outside loaded history");
  lines.push("Click to preview · Double-click or Enter to review");
  return lines.join("\n");
}

const CommitContent = memo(function CommitContent({
  commit,
  outside,
  endpoint,
  terms,
  refs,
  currentBranch,
  head,
  color,
}: {
  commit: GitHistoryCommit;
  outside: boolean;
  endpoint: string;
  terms: readonly string[];
  refs: readonly GitHistoryRef[];
  currentBranch?: string | null | undefined;
  head?: string | null | undefined;
  color: number;
}) {
  const wip = commit.id === GIT_WORKING_COPY_ID;
  const priority = (ref: GitHistoryRef) => {
    const current = ref.kind === "local" && ref.shortName === currentBranch;
    const hit = terms.some((term) => ref.shortName.toLowerCase().includes(term));
    return Number(current) + 2 * Number(hit);
  };
  const ordered = [...refs].sort((a, b) => priority(b) - priority(a));
  const hasCurrent = ordered.some((ref) => ref.kind === "local" && ref.shortName === currentBranch);
  return (
    <>
      <span className="git-history-message" title={commitTitle(commit, ordered, outside)}>
        {!wip && <Ancestry parents={commit.parents} outside={outside} />}
        {endpoint && <strong className="git-endpoint">{endpoint}</strong>}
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
            {highlight(ref.shortName, terms)}
          </span>
        ))}
        <OverflowRefs count={ordered.length} />
        <span className="git-subject" data-wip={wip || undefined}>
          {highlight(commit.subject || "(no subject)", terms)}
        </span>
      </span>
      <span className="git-history-author" title={commit.author}>
        {highlight(commit.author, terms)}
      </span>
      <span className="git-history-date" title={commit.date}>
        {historyDate(commit.date)}
      </span>
      <span className="git-history-id" title={wip ? undefined : commit.id}>
        {wip
          ? ""
          : highlight(
              commit.id.slice(0, 8),
              terms.map((term) => term.slice(0, 8)),
            )}
      </span>
    </>
  );
});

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
  terms: readonly string[],
) {
  if (!terms.length) return [];
  return nodes.filter((node) => {
    const fields = [node.subject, node.author, node.id, ...(refs.get(node.id) ?? []).map((ref) => ref.shortName)]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => fields.includes(term));
  });
}

// Ref names are returned independently of the bounded log. Offer their exact
// pinned tips, without counting them as hits or fetching more history as you type.
function OutsideRefs({
  refs,
  loaded,
  terms,
  loading,
  browseTip,
}: Pick<HistoryProps, "browseTip" | "loading"> & {
  refs: readonly GitHistoryRef[];
  loaded: ReadonlySet<string>;
  terms: readonly string[];
}) {
  if (!terms.length) return null;
  const matches = refs.filter((ref) => {
    if (loaded.has(ref.commit)) return false;
    const text = ref.shortName.toLowerCase();
    return terms.every((term) => text.includes(term) || (term.length >= 4 && ref.commit.startsWith(term)));
  });
  if (!matches.length) return null;
  const exact = matches.find((ref) => ref.shortName.toLowerCase() === terms[0]);
  const first = exact ?? matches[0]!;
  return (
    <div className="git-outside-refs">
      <span>Outside this range</span>
      <button
        className="link git-load-ref"
        type="button"
        disabled={loading}
        title={`${first.name} · ${first.commit}`}
        onClick={() => browseTip(first.commit)}
      >
        Load {first.shortName} · {first.commit.slice(0, 8)}
      </button>
      {matches.length > 1 && <span>+{matches.length - 1} in References</span>}
    </div>
  );
}

type Jump = { label: string; id: string; key?: string };

function jumpsFrom(
  nodes: readonly GitHistoryCommit[],
  refs: ReadonlyMap<string, readonly GitHistoryRef[]>,
  current: GitHistoryCommit,
  head: string | null | undefined,
) {
  const index = nodes.indexOf(current);
  const newer = nodes.slice(0, index).reverse();
  const landmark = (node: GitHistoryCommit) => node.parents.length > 1 || refs.has(node.id) || node.id === head;
  const previous = newer.find(landmark);
  const next = nodes.slice(index + 1).find(landmark);
  const children = newer.filter((node) => node.parents.includes(current.id));
  const jumps: Jump[] = [];
  if (head && current.id !== head && nodes.some((node) => node.id === head))
    jumps.push({ label: "HEAD", id: head, key: "H" });
  current.parents.forEach((id, i) =>
    jumps.push({
      label: i === 0 ? "Parent" : `Parent ${i + 1}`,
      id,
      key: i === 0 ? "←" : i === 1 ? "⇧←" : "",
    }),
  );
  children.forEach(({ id }, i) => jumps.push({ label: "Child", id, key: i ? "" : "→" }));
  if (previous) jumps.push({ label: "Ref / merge", id: previous.id, key: "⇧↑" });
  if (next) jumps.push({ label: "Ref / merge", id: next.id, key: "⇧↓" });
  return jumps;
}

function HistoryJump({
  nodes,
  refs,
  selected,
  head,
  jump,
}: {
  nodes: readonly GitHistoryCommit[];
  refs: ReadonlyMap<string, readonly GitHistoryRef[]>;
  selected: HistoryProps["selected"];
  head: HistoryProps["head"];
  jump: (id: string) => void;
}) {
  const id = useId();
  const current = nodes.find((node) => node.id === selected) ?? nodes[0];
  if (!current) return null;
  const jumps = jumpsFrom(nodes, refs, current, head);
  // HEAD, a direct relative and the nearest landmark can all refer to the same commit.
  const unique = new Map<string, Jump>();
  for (const jump of jumps) if (!unique.has(jump.id)) unique.set(jump.id, jump);

  const byId = new Map(nodes.map((node) => [node.id, node]));
  return (
    <>
      <button
        className="btn small git-jump-trigger"
        type="button"
        popoverTarget={id}
        aria-haspopup="menu"
        title="Jump to HEAD, parents, children, branches and merges · History shortcuts"
        aria-label="Jump in history"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 1v4m0 6v4M1 8h4m6 0h4" />
          <circle cx="8" cy="8" r="5" />
          <circle cx="8" cy="8" r="1" />
        </svg>
        <span>Jump</span>
      </button>
      <div
        className="git-jump"
        role="menu"
        aria-label="Jump in history"
        popover="auto"
        id={id}
        onToggle={({ currentTarget: menu }) => {
          if (menu.matches(":popover-open")) menu.querySelector<HTMLButtonElement>("button:enabled")?.focus();
        }}
        onKeyDown={(event) => {
          if (event.key === "Tab") event.currentTarget.hidePopover();
          else onMenuKeys(event);
        }}
      >
        <div className="git-jump-heading">
          Jump from <code>{current.id.slice(0, 8)}</code>
        </div>
        {[...unique.values()].map(({ label, id: target, key }) => {
          const node = byId.get(target);
          const caption = refs.get(target)?.[0]?.shortName ?? node?.subject ?? "Outside loaded history";
          return (
            <button
              key={`${label}:${target}`}
              role="menuitem"
              type="button"
              disabled={!node}
              onFocus={(event) => event.currentTarget.scrollIntoView({ block: "nearest" })}
              title={`${target} · ${node?.subject ?? "Outside loaded history"}`}
              onClick={(event) => {
                event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
                jump(target);
              }}
            >
              <span>{label}</span>
              <span className="git-ellipsis">{caption}</span>
              <kbd>{key}</kbd>
            </button>
          );
        })}
        <div className="git-jump-help">
          <span>← Parent · → Child · ⇧↑ ⇧↓ Ref or merge</span>
          <span>↑ ↓ Browse · F Find · H HEAD</span>
          <span>⇧Enter Preview · Enter Review</span>
          <span>C Compare · ⇧B Set From · ⇧T Set To</span>
          <span>
            At forks, the bold line follows the selected commit’s first parent. Dashes continue beyond this range.
          </span>
        </div>
      </div>
    </>
  );
}

const jumpKeys: Readonly<Record<string, string>> = {
  ArrowLeft: "←",
  ArrowRight: "→",
  h: "H",
  "Shift+ArrowLeft": "⇧←",
  "Shift+ArrowUp": "⇧↑",
  "Shift+ArrowDown": "⇧↓",
  "Shift+Enter": "preview",
  c: "compare",
  "Shift+B": "base",
  "Shift+T": "target",
};
function jumpKey(event: KeyboardEvent) {
  if (event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing) return;
  const key = event.shiftKey && event.key.length === 1 ? event.key.toUpperCase() : event.key;
  return jumpKeys[`${event.shiftKey ? "Shift+" : ""}${key}`];
}

function HistorySearch({
  open,
  jump,
  scopeActions,
  actions,
  query,
  results,
  index,
  navigate,
  search,
  count,
  overview,
  setOverview,
}: {
  open: (id: string) => void;
  jump: ReactNode;
  scopeActions?: ReactNode;
  actions?: ReactNode;
  count: string;
  overview: boolean;
  setOverview: (show: boolean) => void;
  query: string;
  results: readonly GitHistoryCommit[];
  index: number;
  navigate: (index: number) => void;
  search: (query: string) => void;
}) {
  const active = Math.min(index, Math.max(0, results.length - 1));
  const next = (step: number) => {
    if (!results.length) return;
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
        if (results[active]) open(results[active].id);
      }}
    >
      <h2>
        History <span className="count">{count}</span>
      </h2>
      {scopeActions}
      <input
        type="search"
        aria-label="Find commits"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape" && query) {
            event.preventDefault();
            event.stopPropagation();
            search("");
          } else if (
            event.key === "ArrowUp" ||
            event.key === "ArrowDown" ||
            (event.key === "Enter" && event.shiftKey)
          ) {
            event.preventDefault();
            next(event.key === "ArrowDown" ? 1 : -1);
          }
        }}
        title="Search loaded commits by subject, author, ref or hash · ↑ ↓ move · Enter open"
        placeholder="Find commits, refs or authors · F"
        spellCheck={false}
        autoComplete="off"
        aria-keyshortcuts="f"
        value={query}
        onChange={(event) => {
          search(event.target.value);
        }}
      />
      {query && (
        <span className="git-history-search-count" aria-live="polite" title="Matches in loaded commits">
          {results.length ? `${active + 1}/${results.length}` : "0 matches"}
        </span>
      )}
      {query ? (
        <>
          <button
            type="button"
            className="btn small"
            aria-label="Previous match"
            title="Previous match (↑)"
            disabled={!results.length}
            onClick={() => next(-1)}
          >
            ↑
          </button>
          <button
            type="button"
            onClick={() => next(1)}
            className="btn small"
            aria-label="Next match"
            title="Next match (↓)"
            disabled={!results.length}
          >
            ↓
          </button>
          <button
            type="submit"
            className="btn small git-open-match"
            disabled={!results.length}
            title="Open highlighted commit (Enter)"
            aria-label="Open matching commit"
          >
            Open ↵
          </button>
        </>
      ) : (
        <div className="git-history-modes" role="group" aria-label="History density">
          <button type="button" aria-pressed={overview} onClick={() => setOverview(true)} title="Fold linear runs">
            <GitGlyph />
            Overview
          </button>
          <button
            type="button"
            aria-pressed={!overview}
            onClick={() => setOverview(false)}
            title="Show every loaded commit"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2 4h1m2 0h9M2 8h1m2 0h9M2 12h1m2 0h9" />
            </svg>
            All
          </button>
        </div>
      )}
      {!query && jump}
      {actions}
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

function endpointFor(pair: RevisionPair | undefined, id: string) {
  if (pair?.base === id) return pair.target === id ? "From / To" : "From";
  return pair?.target === id ? "To" : "";
}

const noRefs: readonly GitHistoryRef[] = [];
const noTerms: readonly string[] = [];

export function GitHistory({
  onOpen,
  browseTip,
  loading,
  onCompare,
  comparison,
  scopeActions,
  footer,
  actions,
  overview,
  setOverview,
  commits,
  truncated,
  refs = noRefs,
  head,
  currentBranch,
  workingCopy = true,
  selected,
  onSelect,
}: HistoryProps) {
  const nodes = useMemo(() => withWorkingCopy(commits, workingCopy, head), [commits, workingCopy, head]);
  const byCommit = useMemo(() => refsByCommit(refs), [refs]);
  const loaded = useMemo(() => new Set(nodes.map((node) => node.id)), [nodes]);
  const [query, setQuery] = useState("");
  const [matchIndex, setMatchIndex] = useState(0);
  const terms = useMemo(() => [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))], [query]);
  const results = useMemo(() => findCommits(nodes, byCommit, terms), [nodes, byCommit, terms]);
  const matches = useMemo(() => new Set(results.map((node) => node.id)), [results]);
  const frame = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState<string[]>([]);
  const runs = useMemo(() => {
    const pinned = new Set(byCommit.keys());
    if (head) pinned.add(head);
    // Keep one screen of recent work before folding longer runs.
    for (const node of nodes.slice(0, 9)) pinned.add(node.id);
    return overviewRuns(nodes, pinned);
  }, [nodes, byCommit, head]);
  const visible = useMemo(() => {
    if (!overview || query.trim() || !runs.size) return nodes;
    const rows: GitHistoryCommit[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      const length = runs.get(node.id);
      if (
        !length ||
        expanded.includes(node.id) ||
        nodes.slice(i, i + length).some((item) => item.id === selected || endpointFor(comparison, item.id))
      ) {
        rows.push(node);
        continue;
      }
      // A run has one incoming and one outgoing edge. Its endpoints keep neighboring lanes intact.
      i += length - 1;
      rows.push({
        id: node.id,
        parents: nodes[i]!.parents,
        subject: node.subject,
        folded: length,
        date: node.date ?? "",
        until: nodes[i]!.date ?? "",
      });
    }
    return rows;
  }, [nodes, overview, query, runs, expanded, selected, comparison]);
  const active = results[Math.min(matchIndex, results.length - 1)]?.id;
  useEffect(() => {
    if (selected) revealRow(frame.current, selected);
  }, [selected, overview, Boolean(query)]);
  useEffect(() => {
    if (active) revealRow(frame.current, active);
  }, [active, query]);
  const search = (text: string) => {
    setQuery(text);
    setMatchIndex(0);
  };
  const select = (id: string, activate = false) => {
    if (visible.find((node) => node.id === id)?.folded) setExpanded((previous) => [...previous, id]);
    else {
      const match = results.findIndex((node) => node.id === id);
      if (match >= 0) setMatchIndex(match);
      (activate ? (onOpen ?? onSelect) : onSelect)?.(id);
    }
  };
  const focus = (id: string) => {
    const row = frame.current?.querySelector<HTMLElement>(`[data-commit="${CSS.escape(id)}"]`);
    row?.focus({ preventScroll: true });
    revealRow(frame.current, id);
  };
  const focusRelative = (key: string, id: string) => {
    // An overview row borrows its last commit's parent for drawing. Never
    // navigate that synthetic edge: unfold the real relative before focusing it.
    const actual = nodes.find((node) => node.id === id);
    if (!actual) return;
    const target = jumpsFrom(nodes, byCommit, actual, head).find((jump) => jump.key === key);
    if (!target) return;
    const to = nodes.findIndex((node) => node.id === target.id);
    if (to < 0) {
      frame.current?.querySelector<HTMLElement>(`[data-older="${CSS.escape(target.id)}"]`)?.focus();
      return;
    }
    const folded = visible.find((row) => {
      if (!row.folded) return false;
      const start = nodes.findIndex((node) => node.id === row.id);
      return to >= start && to < start + row.folded;
    });
    if (!folded) return focus(target.id);
    setExpanded((old) => [...old, folded.id]);
    requestAnimationFrame(() => focus(target.id));
  };
  const runCommand = (key: string, current: GitHistoryCommit) => {
    if (key === "preview") select(current.id);
    else if (key === "compare" || key === "base" || key === "target") {
      if (current.folded) select(current.id);
      else onCompare?.(current.id, key === "compare" ? undefined : key);
    } else focusRelative(key, current.id);
  };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!(event.target instanceof HTMLElement) || event.defaultPrevented) return;
    const id = event.target.dataset.commit;
    if (!id) return;
    const key = jumpKey(event);
    if (!key) return;
    const current = visible.find((node) => node.id === id);
    if (!current) return;
    if (!event.repeat || !["base", "target", "compare"].includes(key)) runCommand(key, current);
    event.preventDefault();
    event.stopPropagation();
  };
  const jumpMenu = () =>
    onSelect && (
      <HistoryJump
        nodes={nodes}
        refs={byCommit}
        selected={selected}
        head={head}
        jump={(id) => {
          // Selecting the actual commit also unfolds its containing overview run.
          onSelect(id);
          requestAnimationFrame(() => focus(id));
        }}
      />
    );
  return (
    <div className="git-history" ref={frame} onKeyDown={keys}>
      <HistorySearch
        open={(id) => select(id, true)}
        jump={jumpMenu()}
        scopeActions={scopeActions}
        actions={actions}
        count={`${commits.length}${truncated ? "+" : ""}`}
        overview={overview}
        setOverview={(show) => {
          setOverview(show);
          setExpanded([]);
        }}
        query={query}
        results={results}
        search={search}
        index={matchIndex}
        navigate={(index) => {
          setMatchIndex(index);
          const match = results[index];
          if (match) revealRow(frame.current, match.id);
        }}
      />
      {query.trim() && !results.length && (
        <div className="git-no-matches" role="status">
          <span>No matches in {commits.length} loaded commits.</span>
          <button type="button" className="link" onClick={() => search("")}>
            Clear search
          </button>
        </div>
      )}
      <OutsideRefs refs={refs} loaded={loaded} terms={terms} loading={loading} browseTip={browseTip} />
      <CommitGraph
        nodes={visible}
        selected={selected}
        onSelect={onSelect && select}
        onActivate={(id) => select(id, true)}
        head={head}
        workingCopyId={GIT_WORKING_COPY_ID}
        matches={matches}
        activeMatch={active}
        header={
          <>
            <span>Message</span>
            <span className="git-history-author">Author</span>
            <span className="git-history-date">Date</span>
            <span className="git-history-id">Commit</span>
          </>
        }
        renderRow={(commit, color) =>
          commit.folded ? (
            <span className="git-folded-run">
              <span aria-hidden="true">↕</span>
              <strong>Expand {commit.folded} commits</strong>
              <em className="git-ellipsis">{commit.subject}</em>
              <time>
                {historyDate(commit.date)}
                {historyDate(commit.date) !== historyDate(commit.until) ? ` – ${historyDate(commit.until)}` : ""}
              </time>
            </span>
          ) : (
            <CommitContent
              commit={commit}
              outside={commit.parents.some((id) => !loaded.has(id))}
              endpoint={endpointFor(comparison, commit.id)}
              terms={matches.has(commit.id) ? terms : noTerms}
              refs={byCommit.get(commit.id) ?? noRefs}
              currentBranch={currentBranch}
              head={head}
              color={color}
            />
          )
        }
      />
      {footer}
      {workingCopy && commits.length === 0 && <p className="git-history-empty">No commits.</p>}
    </div>
  );
}
