import { useFileTree, FileTree } from "@pierre/trees/react";
import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { bytes, taskFiles, taskPreview, type TaskFiles, type TaskInfo } from "./api.ts";
import { CodeIcon } from "./codebase-tools.tsx";
import { directoryTreeOptions, useDirectoryTree, useTreeSelection } from "./codebase-tree.tsx";
import { treeRowFromEvent } from "./codebase-tree-menu.tsx";
import { Copy } from "./controls.tsx";
import { copyEvidence, isMenuKey, menuPoint, useEvidenceMenu } from "./evidence-menu.tsx";
import { BufferStore } from "./codebase-buffers.ts";
import { BufferPane, BufferTabs, useBufferWatches } from "./codebase-panels.tsx";
import { STACK_CODEBASE_BELOW, useCodebaseLayout, useExplorerPresentation } from "./codebase-layout.ts";
import { SplitPanes } from "./split-panes.tsx";
import { paneSlot } from "./pane.ts";
import { personalKey, session as viewerSession } from "./identity.ts";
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
type Page = { scoped: boolean; total: number; entries: Map<string, Entry> };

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
    folders.set(folder, { scoped: page.scopedPreview === true, entries, total: page.total });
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

function FolderPath({ task, at, into, count }: Place & { count: number | undefined }) {
  const parts = at.slice(task.dir.length).split("/").filter(Boolean);
  return (
    <nav aria-label="Task directory" className="task-files-path">
      {["Files", ...parts].map((name, i) =>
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
      {count !== undefined && (
        <span className="count" title={`${count} ${count === 1 ? "item" : "items"}`}>
          {count}
        </span>
      )}
    </nav>
  );
}

type RowEvent = MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>;
function useTaskFileActions(
  root: string,
  into: (path: string) => void,
  source: ReturnType<typeof taskSource>,
  preview: (path: string, pin: boolean) => void,
) {
  const menu = useEvidenceMenu();
  const { open } = useContext(Workspace);
  const visit = (path: string, pin = false) => {
    if (path.endsWith("/")) return into(inside(root, path));
    if (source.folders.get("")?.scoped) preview(path, pin);
    else open(`file:${inside(root, path)}`);
  };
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
      ...(!row.directory && source.folders.get("")?.scoped
        ? [{ label: "Open and pin tab", run: () => visit(row.path, true) }]
        : []),
      ...(!row.directory ? [{ label: "Copy reference", run: () => copyEvidence(`file:${path}`) }] : []),
      { label: "Copy relative path", run: () => copyEvidence(strip(row.path)) },
      { label: "Copy absolute path", run: () => copyEvidence(path) },
    ]);
  };
  return { menu: menu.menu, visit, show };
}

const rowStyles = `
  :host {color-scheme:inherit;container:task-tree / inline-size;}
  [data-file-tree-search-container] {margin-inline:var(--s2);}
  [data-file-tree-search-input] {background:var(--bg);font-family:var(--f-sans);}
  button[data-type="item"]:not(:focus-visible)::before {outline:none;}
  [data-item-section="icon"] > svg {width:16px;height:16px;}
  [data-item-type="folder"] [data-item-section="content"] {font-weight:550;}
  [data-item-section="decoration"] > span {display:flex;align-items:center;font:400 var(--mono-s)/1 var(--f-mono);color:var(--fg-3);}
  [data-item-section="decoration"] > span span:nth-child(2) {width:19ch;text-align:right;}
  [data-item-section="decoration"] > span span:last-child {display:grid;place-items:center;width:36px;height:32px;margin-left:8px;cursor:pointer;pointer-events:auto;border-radius:6px;letter-spacing:1px;}
  [data-item-section="decoration"] > span span:last-child:hover {background:var(--select);color:var(--fg);}
  @media (hover:hover) {[data-type="item"]:not(:hover,:focus-visible) [data-item-section="decoration"] > span span:last-child {visibility:hidden;}}
  @media (pointer:coarse) {[data-item-section="decoration"] > span span:last-child {width:44px;height:44px;}}
  @container task-tree (width < 34rem) {[data-item-section="decoration"] > span span:nth-child(2) {display:none;}}
  @container task-tree (width < 16rem) {[data-item-section="decoration"] > span span:first-child {display:none;}}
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

type Place = { task: TaskInfo; at: string; into: (path: string) => void };
type Tree = {
  open: (path: string, pin: boolean) => void;
  active: string | null;
  revealRequest: { path: string; request: number } | undefined;
  refresh: number;
  refreshAll: () => void;
  loaded: (page: Page) => void;
};

function DirectoryTree({ task, at, into, open, active, revealRequest, refresh, refreshAll, loaded }: Place & Tree) {
  const [revision, update] = useState(0);
  const [source] = useState(() => taskSource(task.id, () => update((n) => n + 1)));
  const first = source.folders.get("");
  const count = first?.total;
  useEffect(() => {
    if (first) loaded(first);
  }, [first, loaded]);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set([""]));
  const base = directoryTreeOptions();
  const { model } = useFileTree({
    ...base,
    itemHeight: Math.max(36, base.itemHeight),
    search: true,
    fileTreeSearchMode: "hide-non-matches",
    labels: { ...base.labels, searchPlaceholder: "Filter files…", searchAriaLabel: "Filter loaded files and folders" },
    renderRowDecoration: ({ item }) => source.details(item.path),
    unsafeCSS: rowStyles,
  });
  const { notice, session } = useDirectoryTree(model, at, refresh, source.listing, setExpanded);
  // Replacing the same set of names need not invalidate Pierre's rendered rows.
  // Keep live sizes and modification times current even on content-only changes.
  useLayoutEffect(() => {
    model.setComposition(model.getComposition());
  }, [model, revision]);
  useTreeSelection(session, active, revealRequest);
  const actions = useTaskFileActions(at, into, source, open);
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
    <>
      <div className="task-files-head">
        <FolderPath task={task} at={at} into={into} count={count} />
        <div className="task-files-tools">
          <Copy value={at} label="Copy directory path" />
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
          <button aria-label="Refresh files" title="Refresh files" onClick={refreshAll}>
            <CodeIcon name="refresh" />
          </button>
        </div>
      </div>
      {first && !first.scoped && (
        <p className="task-files-legacy">
          Files open in the workspace. Update and restart this host for inline previews.
        </p>
      )}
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
          onDoubleClick={(event) => {
            const row = treeRowFromEvent(event);
            if (row && !row.directory && first?.scoped) actions.visit(row.path, true);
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
    </>
  );
}

function Welcome({ page, open }: { page: Page | undefined; open: Tree["open"] }) {
  if (!page?.scoped) return null;
  const recent = [...page.entries]
    .filter(([, entry]) => !entry.dir)
    .sort(([, a], [, b]) => (b.modified ?? "").localeCompare(a.modified ?? ""))
    .slice(0, 5);
  return (
    <div className="codebase-empty">
      <section aria-label="Open a task file">
        <h2>{page.total ? "Choose a file to preview" : "No files to preview"}</h2>
        {recent.length > 0 && <h3 className="label">Recently modified here</h3>}
        {recent.map(([path, entry]) => (
          <button key={path} onClick={() => open(path, false)}>
            <b>{entry.name}</b>
            <span>{entry.size !== null ? bytes(entry.size) : ""}</span>
          </button>
        ))}
      </section>
    </div>
  );
}

function useTaskBuffers(task: TaskInfo, at: string) {
  const [store] = useState(() => new BufferStore({ read: (path) => taskPreview(task.id, path) }));
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot);
  useBufferWatches(task.dir, store, snapshot.tabs, "task");
  const prefix = at === task.dir ? "" : at.slice(strip(task.dir).length + 1) + "/";
  const active = snapshot.tabs.find((t) => t.path === snapshot.active);
  const layout = useCodebaseLayout();
  const { narrow, editor } = layout;
  const panels = useExplorerPresentation(narrow, Boolean(active), false);
  const { setFilesFolded } = panels;
  const open = (path: string, pin: boolean) => {
    store.open(prefix + path, pin);
    if (narrow) {
      setFilesFolded(true);
      requestAnimationFrame(() => editor.current?.focus({ preventScroll: true }));
    }
  };
  const askClose = (path: string) => {
    store.close(path);
    if (!store.snapshot().active) setFilesFolded(false);
    requestAnimationFrame(() =>
      layout.page.current
        ?.querySelector<HTMLButtonElement>(
          store.snapshot().active ? '[role="tab"][aria-selected="true"]' : ".task-files-tools button",
        )
        ?.focus(),
    );
  };
  return { store, snapshot, active, layout, panels, open, askClose, prefix };
}

// Remember only task-relative paths in this document, never files or editor state.
// Bound both history and the number of fresh, owner-checked reads on a return.
type ReturnPoint = { tabs: { path: string; pinned: boolean }[]; active: string | null; tree: boolean };
const visits = new Map<string, ReturnPoint>();

function restoreTabs(store: BufferStore, saved: ReturnPoint, showTree: () => void) {
  for (const tab of saved.tabs) store.open(tab.path, tab.pinned);
  if (saved.active) store.select(saved.active);
  if (saved.tree && saved.tabs.length) showTree();
}

export default function Directory(props: Place) {
  const host = useContext(Workspace).state?.host.id;
  const viewer = viewerSession();
  const { task, at } = props;
  const scope =
    viewer && host ? personalKey(JSON.stringify([viewer.sessionId, host, paneSlot(), task.id, task.dir, at])) : null;
  return <TaskBrowser key={scope} {...props} scope={scope} />;
}

function TaskBrowser(props: Place & { scope: string | null }) {
  const { task, at } = props;
  const { store, snapshot, active, layout, panels, open, askClose, prefix } = useTaskBuffers(task, at);
  const { page, editor, narrow, width } = layout;
  // Keep the initial explorer compact on wide screens, but respect manual resizing.
  const [sizes, resize] = useState<number[]>();
  const tree = Math.min(296, width * 0.26);
  const { filesFolded, setFilesFolded, reveal, revealRequest } = panels;
  const [first, loaded] = useState<Page>();
  const [refresh, setRefresh] = useState(0);
  const explorer = useId();
  // Keep file actions beside the tabs without remounting the tablist when the active buffer changes.
  const [toolbar, setToolbar] = useState<HTMLElement | null>(null);
  const { scope } = props;
  const started = useRef(false);
  useLayoutEffect(() => {
    if (!scope || !first?.scoped) return;
    return () => {
      const { active, tabs } = store.snapshot();
      const kept = tabs.filter((t) => !t.error && (t.pinned || t.path === active));
      // Keep the first eight in order, reserving the last slot for a later active tab.
      const retained = kept.slice(0, 8);
      const selected = kept.find((t) => t.path === active);
      if (selected && !retained.includes(selected)) retained[7] = selected;
      const paths = retained.map(({ path, pinned }) => ({ path, pinned }));
      visits.delete(scope);
      visits.set(scope, { tabs: paths, active: selected?.path ?? null, tree: narrow && !filesFolded });
      if (visits.size > 16) visits.delete(visits.keys().next().value!);
    };
  }, [scope, first?.scoped, store, narrow, filesFolded]);
  useEffect(() => {
    if (!first || started.current) return;
    started.current = true;
    if (!first.scoped || store.snapshot().active) return;
    const saved = scope && visits.get(scope);
    if (saved) restoreTabs(store, saved, () => setFilesFolded(false));
    else if (!narrow && at === task.dir && first.entries.has("task.md")) store.open("task.md", false);
  }, [first, narrow, store, at, task.dir, scope, setFilesFolded]);
  const refreshAll = () => {
    setRefresh((n) => n + 1);
    snapshot.tabs.forEach((tab) => void store.refresh(tab.path));
  };
  const toggle = () =>
    (!narrow || active) && (
      <button
        type="button"
        className="codebase-files-toggle"
        aria-expanded={!filesFolded}
        aria-controls={explorer}
        title={filesFolded ? "Show files" : "Hide files"}
        aria-label="Toggle file explorer"
        onClick={() => setFilesFolded(!filesFolded)}
      >
        <CodeIcon name="files" />
        {narrow && (filesFolded ? "Files" : "Back to preview")}
      </button>
    );
  return (
    <section
      className="task-files codebase-page"
      ref={page}
      aria-label="Task file browser"
      data-legacy={(first && !first.scoped) || undefined}
    >
      <SplitPanes
        className="codebase-split"
        fill
        paneScroll={false}
        sizes={sizes ?? [tree, width - tree]}
        onSizesChange={resize}
        minSizes={[200, 260]}
        labels={["Files", "Preview"]}
        collapsible="external"
        folded={filesFolded}
        onFoldChange={setFilesFolded}
        stackBelow={STACK_CODEBASE_BELOW}
      >
        <section className="codebase-explorer" id={explorer} aria-label="File explorer">
          <DirectoryTree
            {...props}
            open={open}
            active={snapshot.active?.slice(prefix.length) ?? null}
            refresh={refresh}
            refreshAll={refreshAll}
            revealRequest={revealRequest}
            loaded={loaded}
          />
        </section>
        <section ref={editor} className="codebase-buffers" tabIndex={-1} aria-label="Task previews">
          <header className="codebase-bar">
            {toggle()}
            {active && (
              <BufferTabs
                state={snapshot}
                store={store}
                askClose={askClose}
                reveal={(path) => reveal(path.slice(prefix.length))}
              />
            )}
            {active && <div className="task-preview-actions" ref={setToolbar} />}
          </header>
          {active ? (
            <BufferPane
              key={active.path}
              toolbar={toolbar}
              root={task.dir}
              store={store}
              tab={active}
              reveal={(path) => reveal(path.slice(prefix.length))}
            />
          ) : (
            <Welcome page={first} open={open} />
          )}
        </section>
      </SplitPanes>
    </section>
  );
}
