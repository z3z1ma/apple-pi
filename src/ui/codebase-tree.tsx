import {
  type FileTree as TreeModel,
  type FileTreeChildLoad,
  type FileTreeChildPage,
  type GitStatus,
  type GitStatusEntry,
} from "@pierre/trees";
import { FileTree, useFileTree } from "@pierre/trees/react";
import { Questions } from "./codebase-questions.tsx";
import { type MouseEvent, useContext, useLayoutEffect, useEffect, useRef, useState } from "react";
import { treeRowFromEvent, useTreeMenu } from "./codebase-tree-menu.tsx";
import { codebaseEntries, watchPath, workspaceChanges } from "./api.ts";
import "./codebase-tree.css";

type Props = {
  root: string;
  active: string | null;
  onOpen: (path: string, pin: boolean) => void;
  refresh: number;
  revealRequest?: { path: string; request: number };
};
const pageSize = 500;
export const parentPaths = (path: string) => {
  const parts = path.replace(/\/$/, "").split("/");
  return parts.slice(0, -1).map((_, i) => `${parts.slice(0, i + 1).join("/")}/`);
};
const stripSlash = (path: string) => path.replace(/\/$/, "");
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

// Pierre expects explicit directories to have trailing slashes, and the API uses
// slashless relative paths. Fetch direct children only, including every page.
async function readDirectory(root: string, path: string, current: () => boolean): Promise<FileTreeChildPage | null> {
  const paths = new Set<string>();
  const unloadedDirectories = new Set<string>();
  let offset = 0;
  let totalEntries = 1;
  while (offset < totalEntries) {
    const { entries, total } = await codebaseEntries(root, stripSlash(path), pageSize, offset);
    if (!current()) return null;
    for (const entry of entries) {
      const child = entry.dir ? `${entry.path}/` : entry.path;
      paths.add(child);
      if (entry.dir) unloadedDirectories.add(child);
    }
    totalEntries = total;
    offset += entries.length;
    if (offset < totalEntries && entries.length === 0)
      throw new Error("Directory changed during reading; refresh to retry.");
  }
  return { paths: [...paths], unloadedDirectories: [...unloadedDirectories] };
}

export function selectTreePath(model: TreeModel, path: string | null) {
  for (const selected of model.getSelectedPaths()) {
    if (selected !== path) model.getItem(selected)?.deselect();
  }
  const item = path && model.getItem(path);
  if (item && !item.isDirectory()) item.select();
}

type OnVisible = (paths: ReadonlySet<string>) => void;
type Notice = { kind: "loading" | "empty" | "error"; message: string } | null;
type Directory = {
  path: string;
  stop: () => void;
  read: Promise<boolean> | null;
  load: FileTreeChildLoad | null;
  dirty: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  error: string | null;
};

// A session retains the model and folds during refresh. Only directories whose
// complete ancestor chain is expanded have flat watches. Closing one also stops
// its descendant watches; their cached rows remain for a future reopen.
class TreeSession {
  private model: TreeModel;
  private root: string;
  private notice: (status: Notice) => void;
  private git: TreeGitStatus | undefined;
  private listing: typeof readDirectory;
  private visible: OnVisible | undefined;
  private directories = new Map<string, Directory>();
  private unsubscribe: () => void;
  private stopped = false;
  private queued = false;
  private rootLoaded = false;

  constructor(
    model: TreeModel,
    root: string,
    notice: (status: Notice) => void,
    listing?: typeof readDirectory,
    visible?: OnVisible,
  ) {
    this.model = model;
    this.root = stripSlash(root);
    this.notice = notice;
    this.visible = visible;
    this.listing = listing ?? readDirectory;
    if (!listing) this.git = new TreeGitStatus(model, this.root);
    this.unsubscribe = model.subscribe(() => this.schedule());
    this.reconcile();
  }

  private report() {
    if (this.stopped) return;
    const failed = [...this.directories.values()].find((dir) => dir.error !== null);
    if (failed) this.notice({ kind: "error", message: `${failed.path || "Files"}: ${failed.error}` });
    else if (!this.rootLoaded) this.notice({ kind: "loading", message: "Reading files…" });
    else if (!this.model.getVisibleCount())
      this.notice({
        kind: "empty",
        message: this.model.getSearchValue() ? "No matching files or folders." : "This folder is empty.",
      });
    else this.notice(null);
  }

  private schedule() {
    if (this.queued || this.stopped) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      if (!this.stopped) this.reconcile();
    });
  }

  private reconcile() {
    const expanded = new Set(this.model.getExpandedPaths());
    const visible = new Set([
      "",
      ...[...expanded].filter((path) => parentPaths(path).every((parent) => expanded.has(parent))),
    ]);
    if (visible.size !== this.directories.size || [...visible].some((path) => !this.directories.has(path)))
      this.visible?.(visible);
    for (const [path, dir] of this.directories) {
      if (visible.has(path)) continue;
      this.release(dir);
      this.directories.delete(path);
    }
    for (const path of visible) if (!this.directories.has(path)) this.openDirectory(path);
    this.report();
  }

  private openDirectory(path: string) {
    const present = this.directories.get(path);
    if (present) return present;
    const dir: Directory = { path, stop: () => {}, read: null, load: null, dirty: false, timer: null, error: null };
    this.directories.set(path, dir);
    dir.stop = watchPath(
      path ? `${this.root}/${stripSlash(path)}` : this.root || "/",
      false,
      (reason) => {
        if (reason === "changed") this.git?.queue();
        if (dir.timer) clearTimeout(dir.timer);
        dir.timer = setTimeout(() => {
          dir.timer = null;
          this.read(dir, true);
        }, 180);
      },
      this.git ? this.root || "/" : undefined,
    );
    this.read(dir);
    return dir;
  }

  private release(dir: Directory) {
    dir.stop();
    if (dir.timer) clearTimeout(dir.timer);
    dir.load?.fail();
    dir.load = null;
  }

  private current(dir: Directory) {
    return (
      !this.stopped &&
      this.directories.get(dir.path) === dir &&
      (!dir.path || !!this.model.getItem(dir.path)?.isDirectory())
    );
  }

  private read(dir: Directory, refresh = false): Promise<boolean> {
    if (dir.read) {
      if (refresh) dir.dirty = true;
      return dir.read;
    }
    if (!this.current(dir)) return Promise.resolve(false);
    dir.load =
      dir.path && this.model.getDirectoryLoadState(dir.path) !== "loaded" ? this.model.beginChildLoad(dir.path) : null;
    dir.read = this.fetchListing(dir).finally(() => this.finishRead(dir));
    return dir.read;
  }

  private async fetchListing(dir: Directory): Promise<boolean> {
    try {
      const listing = await this.listing(this.root || "/", dir.path, () => this.current(dir));
      if (!listing || !this.current(dir)) return false;
      this.model.replaceChildren(dir.path || null, listing);
      if (!dir.path) this.rootLoaded = true;
      dir.error = null;
      return true;
    } catch (error) {
      if (this.current(dir)) {
        dir.error = errorText(error);
        dir.load?.fail(dir.error);
      }
      return false;
    }
  }

  private finishRead(dir: Directory) {
    dir.load = null;
    dir.read = null;
    if (!this.current(dir)) return;
    this.report();
    if (dir.dirty) {
      dir.dirty = false;
      this.read(dir, true);
    }
  }

  refreshFolder(path: string) {
    const dir = this.directories.get(path);
    if (dir) this.read(dir, true);
  }

  refresh() {
    this.git?.refresh();
    for (const dir of this.directories.values()) this.read(dir, true);
  }

  private async expandParent(path: string) {
    const item = this.model.getItem(path);
    if (!item || !("expand" in item)) return false;
    if (!item.isExpanded()) item.expand();
    const dir = this.openDirectory(path);
    if (dir.read) await dir.read;
    return (
      !this.stopped && !!this.model.getItem(path)?.isDirectory() && this.model.getDirectoryLoadState(path) === "loaded"
    );
  }

  private async ensureChild(path: string, parent: string) {
    if (this.model.getItem(path)) return;
    const dir = this.directories.get(parent);
    if (dir) await this.read(dir);
  }

  async reveal(path: string | null, current: () => boolean, explicit = false) {
    if (!path) {
      this.select(null);
      return;
    }
    // Do not reposition a row that was just clicked (notably between the two
    // clicks of a double-click), but expand missing ancestors for external opens.
    const ancestors = parentPaths(path);
    if (!explicit && this.selectedVisible(path, ancestors)) return;
    if (!(await this.ensureVisible(path, ancestors, current))) return;
    // Revealing a background tab must not replace the active file's selection.
    if (!explicit) this.select(path);
    this.model.scrollToPath(path, { focus: false, offset: "nearest" });
  }

  private selectedVisible(path: string, ancestors: readonly string[]) {
    const expanded = new Set(this.model.getExpandedPaths());
    return this.model.getSelectedPaths().includes(path) && ancestors.every((parent) => expanded.has(parent));
  }

  private async ensureVisible(path: string, ancestors: readonly string[], current: () => boolean) {
    if (!this.rootLoaded) await this.read(this.openDirectory(""));
    const valid = () => current() && !this.stopped;
    let containingDirectory = "";
    for (const parent of ancestors) {
      if (!valid()) return false;
      await this.ensureChild(parent, containingDirectory);
      if (!valid() || !(await this.expandParent(parent))) return false;
      containingDirectory = parent;
    }
    if (!valid()) return false;
    await this.ensureChild(path, containingDirectory);
    return valid() && this.model.getItem(path)?.isDirectory() === false;
  }

  select(path: string | null) {
    selectTreePath(this.model, path);
  }

  dispose() {
    this.stopped = true;
    this.git?.dispose();
    this.unsubscribe();
    for (const dir of this.directories.values()) this.release(dir);
    this.directories.clear();
  }
}

const gitStatus: Record<string, GitStatus> = {
  A: "added",
  D: "deleted",
  M: "modified",
  R: "renamed",
  "?": "untracked",
  U: "modified",
  T: "modified",
};

async function readGitStatuses(root: string): Promise<GitStatusEntry[]> {
  const groups = await Promise.all(
    (["staged", "unstaged", "untracked"] as const).map((source) => workspaceChanges(root || "/", source)),
  );
  const entries = new Map<string, GitStatusEntry>();
  for (const group of groups) {
    const base = stripSlash(group.root);
    const project = stripSlash(group.project);
    if (project !== base && !project.startsWith(`${base}/`)) continue;
    const prefix = project === base ? "" : `${project.slice(base.length + 1)}/`;
    for (const file of group.files) {
      const status = gitStatus[file.status];
      if (!status || !file.path.startsWith(prefix)) continue;
      const path = file.path.slice(prefix.length);
      if (path) entries.set(path, { path, status });
    }
  }
  return [...entries.values()];
}

// Git status queries cover the repository, not a particular directory. Coalesce
// events from all the visible flat watches, and keep a single reading in flight.
class TreeGitStatus {
  private model: TreeModel;
  private root: string;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private dirty = false;
  private stopped = false;

  constructor(model: TreeModel, root: string) {
    this.model = model;
    this.root = root;
    this.refresh();
  }

  queue() {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.refresh(), 350);
  }

  async refresh() {
    if (this.stopped) return;
    clearTimeout(this.timer);
    if (this.running) {
      this.dirty = true;
      return;
    }
    this.running = true;
    try {
      const entries = await readGitStatuses(this.root);
      if (!this.stopped) this.model.setGitStatus(entries);
    } catch {
      if (!this.stopped) this.model.setGitStatus([]);
    } finally {
      this.running = false;
      if (this.dirty) {
        this.dirty = false;
        this.queue();
      }
    }
  }

  dispose() {
    this.stopped = true;
    clearTimeout(this.timer);
  }
}

// Both explorers share lazy loading, flat watches, refresh and error recovery.
// A custom listing uses ordinary file watches, never project API or Git access.
export function useDirectoryTree(
  model: TreeModel,
  root: string,
  refresh: number,
  listing?: typeof readDirectory,
  visible?: OnVisible,
) {
  const session = useRef<TreeSession | null>(null);
  const [notice, setNotice] = useState<Notice>({ kind: "loading", message: "Reading files…" });
  useEffect(() => {
    const next = new TreeSession(
      model,
      root,
      (status) => setNotice((old) => (old?.kind === status?.kind && old?.message === status?.message ? old : status)),
      listing,
      visible,
    );
    session.current = next;
    return () => {
      next.dispose();
      session.current = null;
    };
  }, [model, root, listing, visible]);
  const lastRefresh = useRef(refresh);
  useEffect(() => {
    if (lastRefresh.current !== refresh) session.current?.refresh();
    lastRefresh.current = refresh;
  }, [refresh]);
  return {
    session,
    notice: notice && (
      <div className="codebase-tree-notice" data-kind={notice.kind} role={notice.kind === "error" ? "alert" : "status"}>
        <span>{notice.message}</span>
        {notice.kind === "error" && (
          <button type="button" className="btn small" onClick={() => session.current?.refresh()}>
            Retry
          </button>
        )}
      </div>
    ),
  };
}

// Pierre sets `color-scheme: light dark` on the shadow host. The app's
// explicit theme must win even when it differs from the OS preference.
export const directoryTreeCSS = `
      :host { color-scheme: inherit; }
      [data-item-section="icon"] > svg { width: var(--trees-icon-width); height: var(--trees-icon-width); }
      [data-item-section="spacing-item"] + [data-item-section="spacing-item"] { margin-left: 0; }
      [data-item-type="folder"] [data-item-section="content"] { font-weight: 500; }
      button[data-type="item"][data-item-selected] { font-weight: 550; }
      button[data-type="item"]:not(:focus-visible)::before { outline: none; }
`;

export function directoryTreeOptions() {
  return {
    paths: [],
    initialExpansion: "closed",
    flattenEmptyDirectories: false,
    stickyFolders: false,
    itemHeight: matchMedia("(pointer: coarse)").matches ? 44 : 28,
    icons: { set: "standard", colored: true },
    labels: { folderLoadError: "Could not read folder; reopen or refresh to retry." },
  } as const;
}

export function useTreeSelection(
  session: ReturnType<typeof useDirectoryTree>["session"],
  active: string | null,
  revealRequest: Props["revealRequest"],
) {
  const lastReveal = useRef<number | undefined>(undefined);
  const requestedPath = revealRequest?.path;
  const request = revealRequest?.request;
  useEffect(() => {
    let current = true;
    const explicit = request !== lastReveal.current && requestedPath !== undefined;
    lastReveal.current = request;
    void session.current?.reveal(explicit ? requestedPath : active, () => current, explicit);
    return () => {
      current = false;
    };
  }, [active, requestedPath, request]);
}

function ProjectTree({ root, active, refresh, onOpen, revealRequest }: Props) {
  const { ask, index } = useContext(Questions);
  const questions = useRef(index);
  const { model } = useFileTree({
    renderRowDecoration: ({ item }) => {
      const count = questions.current.get(item.path)?.length;
      return count
        ? { text: `? ${count}`, title: `Ask or view ${count} previous ${count === 1 ? "question" : "questions"}` }
        : { text: "?", title: "Ask about this path" };
    },
    ...directoryTreeOptions(),
    unsafeCSS: `${directoryTreeCSS}
      [data-item-section="decoration"] > span[title] {pointer-events:auto;cursor:pointer;padding:2px 5px;border-radius:4px;font:500 var(--mono-s)/1.2 var(--f-mono);color:var(--fg-2);}
      [data-item-section="decoration"] > span[title]:hover {background:var(--select);color:var(--fg);}
      @media (pointer:coarse) {
        [data-item-section="decoration"] > span[title] {display:grid;place-items:center;min-width:44px;min-height:44px;}
      }
      @media (hover:hover) {
        [data-type="item"]:not(:hover,:focus-visible) [title="Ask about this path"] {visibility:hidden;}
      }
    `,
  });
  useLayoutEffect(() => {
    if (questions.current === index) return;
    questions.current = index;
    // Pierre retains the initial renderer; redraw its rows without replacing the lazy tree.
    model.setComposition(model.getComposition());
  }, [model, index]);
  const { session, notice } = useDirectoryTree(model, root, refresh);
  useTreeSelection(session, active, revealRequest);
  const menu = useTreeMenu(root, model, onOpen);
  const preview = (event: MouseEvent) => {
    const row = treeRowFromEvent(event);
    if (!row || row.directory) session.current?.select(active);
    else if (event.detail < 2) {
      session.current?.select(row.path);
      onOpen(row.path, false);
    }
  };
  const pin = (event: MouseEvent) => {
    const row = treeRowFromEvent(event);
    if (row && !row.directory) onOpen(row.path, true);
  };
  return (
    <div className="codebase-tree">
      <FileTree
        model={model}
        aria-label="Project files"
        onClickCapture={(event) => {
          const row = treeRowFromEvent(event);
          if (
            !row ||
            !event.nativeEvent
              .composedPath()
              .some(
                (node) => node instanceof HTMLElement && node.matches('[data-item-section="decoration"] > span[title]'),
              )
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          ask({ path: row.path });
        }}
        onClick={preview}
        onDoubleClick={pin}
        {...menu.events}
      />
      {menu.layer}
      {notice}
    </div>
  );
}

export function CodebaseTree(props: Props) {
  return <ProjectTree key={props.root} {...props} />;
}
