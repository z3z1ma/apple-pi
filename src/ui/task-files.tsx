import { useFileTree, FileTree } from "@pierre/trees/react";
import { useContext, useLayoutEffect, useState, type KeyboardEvent, type MouseEvent } from "react";
import { bytes, taskFiles, type TaskFiles, type TaskInfo } from "./api.ts";
import { CodeIcon } from "./codebase-tools.tsx";
import { directoryTreeOptions, useDirectoryTree } from "./codebase-tree.tsx";
import { treeRowFromEvent } from "./codebase-tree-menu.tsx";
import { Copy } from "./controls.tsx";
import { copyEvidence, isMenuKey, menuPoint, useEvidenceMenu } from "./evidence-menu.tsx";
import { go, paths } from "./route.ts";
import { Workspace } from "./views/host.tsx";
import "./task-files.css";

const strip = (path: string) => path.replace(/\/$/, "");
const inside = (root: string, relative: string) => `${strip(root)}/${strip(relative)}`;
const modified = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
type Entry = TaskFiles["entries"][number];
const pageSize = 250;
type Page = { total: number; entries: Map<string, Entry> };

// A task can live inside host state, deliberately unavailable to Codebase.
// Ask the task endpoint for direct children only, never a recursive scan.
function taskSource(task: number, update: () => void) {
  const folders = new Map<string, Page>();
  const limits = new Map<string, number>();
  async function listing(root: string, folder: string, current: () => boolean) {
    const page = await taskFiles(task, folder ? inside(root, folder) : root, limits.get(folder) ?? pageSize);
    if (!current()) return null;
    const paths: string[] = [];
    const unloadedDirectories: string[] = [];
    const entries = new Map<string, Entry>();
    for (const entry of page.entries) {
      const path = folder + entry.name + (entry.dir ? "/" : "");
      paths.push(path);
      entries.set(path, entry);
      if (entry.dir) unloadedDirectories.push(path);
    }
    folders.set(folder, { entries, total: page.total });
    update();
    return { paths, unloadedDirectories };
  }
  function details(path: string) {
    const folder = path.slice(0, strip(path).lastIndexOf("/") + 1);
    const entry = folders.get(folder)?.entries.get(path);
    const size = entry && !entry.dir && entry.size !== null ? bytes(entry.size) : "";
    const date = entry?.modified ? modified.format(new Date(entry.modified)) : "";
    return { text: "…", title: `Actions for ${path}`, parts: [{ text: size }, { text: date }, { text: "•••" }] };
  }
  function more(folder: string) {
    limits.set(folder, (folders.get(folder)?.entries.size ?? 0) + pageSize);
  }
  return { listing, details, folders, more };
}

function FolderPath({ task, at, into }: { task: TaskInfo; at: string; into: (path: string) => void }) {
  const parts = at.slice(task.dir.length).split("/").filter(Boolean);
  return (
    <nav aria-label="Task directory" className="task-files-path">
      {["Task files", ...parts].map((name, i) =>
        i === parts.length ? (
          <span key={i} aria-current="page">
            {name}
          </span>
        ) : (
          <button key={i} onClick={() => into([strip(task.dir), ...parts.slice(0, i)].join("/"))}>
            {name}
          </button>
        ),
      )}
      <Copy value={at} label="Copy directory path" />
    </nav>
  );
}

type RowEvent = MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>;
function useTaskFileActions(root: string, into: (path: string) => void, source: ReturnType<typeof taskSource>) {
  const menu = useEvidenceMenu();
  const { open } = useContext(Workspace);
  const visit = (path: string) => (path.endsWith("/") ? into(inside(root, path)) : open(`file:${inside(root, path)}`));
  const show = (event: RowEvent) => {
    const row = treeRowFromEvent(event);
    if (!row) return;
    event.preventDefault();
    event.stopPropagation();
    const path = inside(root, row.path);
    const point =
      "clientX" in event && (event.clientX !== 0 || event.clientY !== 0)
        ? { x: event.clientX, y: event.clientY }
        : menuPoint(row.element);
    const details = source
      .details(row.path)
      .parts.slice(0, 2)
      .map((part) => part.text);
    const label = [row.path, ...details].filter(Boolean).join(" · ");
    menu.open(event.currentTarget, point, label, [
      { label: row.directory ? "Open folder" : "Open file", run: () => visit(row.path) },
      ...(!row.directory ? [{ label: "Copy reference", run: () => copyEvidence(`file:${path}`) }] : []),
      { label: "Copy relative path", run: () => copyEvidence(strip(row.path)) },
      { label: "Copy absolute path", run: () => copyEvidence(path) },
    ]);
  };
  return { menu: menu.menu, visit, show };
}

const rowStyles = `
  :host {color-scheme:inherit;container-type:inline-size;}
  [data-item-section="icon"] > svg {width:16px;height:16px;}
  [data-item-type="folder"] [data-item-section="content"] {font-weight:550;}
  [data-item-section="decoration"] > span {display:flex;align-items:center;font:400 var(--mono-s)/1 var(--f-mono);color:var(--fg-3);}
  [data-item-section="decoration"] > span span:nth-child(2) {width:19ch;text-align:right;}
  [data-item-section="decoration"] > span span:last-child {display:grid;place-items:center;width:36px;height:32px;margin-left:8px;cursor:pointer;pointer-events:auto;border-radius:6px;letter-spacing:1px;}
  [data-item-section="decoration"] > span span:last-child:hover {background:var(--select);color:var(--fg);}
  @media (pointer:coarse) {[data-item-section="decoration"] > span span:last-child {width:44px;height:44px;}}
  @container (width < 34rem) {[data-item-section="decoration"] > span span:nth-child(2) {display:none;}}
  @container (width < 20rem) {[data-item-section="decoration"] > span span:first-child {display:none;}}
`;

function RemainingFiles({
  source,
  expanded,
  load,
}: {
  source: ReturnType<typeof taskSource>;
  expanded: ReadonlySet<string>;
  load: (path: string) => void;
}) {
  const pending = [...source.folders].filter(([path, page]) => page.total > page.entries.size && expanded.has(path));
  if (!pending.length) return null;
  return (
    <div className="task-files-more">
      {pending.map(([path, page]) => (
        <button key={path} className="link" onClick={() => load(path)}>
          <span>{path || "This folder"}</span>{" "}
          <span>
            {page.entries.size} of {page.total} · Show more
          </span>
        </button>
      ))}
    </div>
  );
}

function Directory({ task, at, into }: { task: TaskInfo; at: string; into: (path: string) => void }) {
  const [revision, update] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [source] = useState(() => taskSource(task.id, () => update((n) => n + 1)));
  const count = source.folders.get("")?.total;
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set([""]));
  const base = directoryTreeOptions();
  const { model } = useFileTree({
    ...base,
    itemHeight: Math.max(36, base.itemHeight),
    search: true,
    fileTreeSearchMode: "hide-non-matches",
    labels: { ...base.labels, searchPlaceholder: "Filter loaded files and folders" },
    renderRowDecoration: ({ item }) => source.details(item.path),
    unsafeCSS: rowStyles,
  });
  const { notice, session } = useDirectoryTree(model, at, refresh, source.listing, setExpanded);
  // Replacing the same set of names need not invalidate Pierre's rendered rows.
  // Keep live sizes and modification times current even on content-only changes.
  useLayoutEffect(() => {
    model.setComposition(model.getComposition());
  }, [model, revision]);
  const actions = useTaskFileActions(at, into, source);
  const keyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (isMenuKey(event)) return actions.show(event);
    if (!model.isSearchOpen() || event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    const path = model.getFocusedPath();
    if (!path || !model.getVisibleCount()) return;
    model.closeSearch();
    actions.visit(path);
  };
  return (
    <div className="task-files">
      <div className="task-files-head">
        <FolderPath task={task} at={at} into={into} />
        <div className="task-files-tools">
          {count !== undefined && (
            <span className="count">
              {count} {count === 1 ? "item" : "items"}
            </span>
          )}
          <button onClick={() => model.openSearch()} title="Filter loaded files and folders">
            <CodeIcon name="search" /> Filter
          </button>
          <button
            onClick={() => model.setExpandedPaths([])}
            title="Collapse all folders"
            aria-label="Collapse all folders"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              aria-hidden="true"
            >
              <path d="m4 2 4 4 4-4M4 14l4-4 4 4" />
            </svg>
          </button>
          <button aria-label="Refresh files" title="Refresh files" onClick={() => setRefresh((n) => n + 1)}>
            <CodeIcon name="refresh" />
          </button>
        </div>
      </div>
      <div className="codebase-tree">
        <FileTree
          model={model}
          aria-label="Task files"
          onContextMenu={actions.show}
          onKeyDownCapture={keyDown}
          onClickCapture={(event) => {
            if (
              event.nativeEvent
                .composedPath()
                .some(
                  (n) => n instanceof Element && n.matches('[data-item-section="decoration"] > span > span:last-child'),
                )
            )
              actions.show(event);
          }}
          onClick={(event) => {
            const row = treeRowFromEvent(event);
            if (row && !row.directory && event.detail < 2) actions.visit(row.path);
          }}
        />
        {notice}
        {actions.menu}
      </div>
      <RemainingFiles
        source={source}
        expanded={expanded}
        load={(path) => {
          source.more(path);
          session.current?.refreshFolder(path);
        }}
      />
    </div>
  );
}

export function Files({ task, at }: { task: TaskInfo; at: string }) {
  const into = (path: string) => go(`${paths.task(task.id)}?files=${encodeURIComponent(path)}`);
  const root = strip(task.dir);
  const valid =
    at === task.dir ||
    (at.startsWith(`${root}/`) &&
      at
        .slice(root.length + 1)
        .split("/")
        .every((part) => part && part !== ".." && part !== "."));
  if (!valid)
    return (
      <p className="task-files" role="alert">
        Not a folder in this task.{" "}
        <button className="link" onClick={() => into(task.dir)}>
          Open task files
        </button>
      </p>
    );
  return <Directory key={`${task.id}:${at}`} task={task} at={at} into={into} />;
}
