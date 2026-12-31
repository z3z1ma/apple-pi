import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { directories, type HostState } from "./api.ts";
import { useFavoriteFolders } from "./favorite-folders.ts";
import { Path } from "./path.tsx";
import "./directory-picker.css";

// Browsing never changes the draft or the open project. Only the host's reply
// for this exact input and validation mode can enable confirmation.
function useDirectory(path: string, project = false, typing = !project) {
  const [reply, setReply] = useState<{
    query: string;
    project: boolean;
    listing?: Awaited<ReturnType<typeof directories>>;
    error?: string;
  }>();
  useEffect(() => {
    setReply(undefined);
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        directories(path, controller.signal, project).then(
          (listing) => {
            if (!controller.signal.aborted) setReply({ query: path, project, listing });
          },
          (error: unknown) => {
            if (!controller.signal.aborted) setReply({ query: path, project, error: String(error) });
          },
        );
      },
      typing ? 150 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [path, project, typing]);
  return reply?.query === path && reply.project === project ? reply : undefined;
}

export const folderName = (path: string) => path.slice(path.lastIndexOf("/") + 1) || "/";
export function Folder() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
      <path d="M1.5 3h5l2 2h6v8h-13zM2 6.5h12" />
    </svg>
  );
}

type Browse = (path: string) => void;
type Locations = {
  favorite?: boolean;
  state: HostState;
  root: string;
  cwd: string;
  project?: { launch: string; recent: string[] };
};
function Places({
  state,
  root,
  cwd,
  project,
  current,
  browse,
  favorite,
}: Locations & { current: string; browse: Browse }) {
  const home = state.home ?? "~";
  const start = project ? project.launch : cwd;
  const recent = [...new Set([root, ...(project?.recent ?? [])])].filter((p) => p && p !== start && p !== home);
  const favorites = useFavoriteFolders().filter((p) => p !== start && p !== home && !recent.includes(p));
  const shown = new Set([start, home, ...recent, ...favorites]);
  const agents = [...new Set(state.trajectories.map((a) => a.cwd).reverse())].filter((p) => p && !shown.has(p));
  const link = (path: string, label = folderName(path)) => (
    <button
      key={label + path}
      type="button"
      title={path}
      aria-current={path === current ? "location" : undefined}
      onClick={() => browse(path)}
    >
      <bdi>{label}</bdi>
      <small>
        <Path value={path} />
      </small>
    </button>
  );
  const group = (label: string, paths: string[]) =>
    paths.length > 0 && (
      <>
        <span className="label">{label}</span>
        {paths.map((p) => link(p))}
      </>
    );
  return (
    <aside aria-label="Places">
      {link(home, "Home")}
      {start && start !== home && link(start, project ? "Launch folder" : favorite ? "Current view" : "Draft folder")}
      {group(project ? "Recent" : "Current view", recent)}
      {group("Favorites", favorites)}
      {group("Agent folders", agents)}
    </aside>
  );
}

function Breadcrumbs({ path, browse }: { path: string; browse: Browse }) {
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    nav.current!.scrollLeft = nav.current!.scrollWidth;
  }, [path]);
  const parts = path.startsWith("/") ? path.split("/").filter(Boolean) : [];
  return (
    <nav ref={nav} aria-label="Folder path">
      <button type="button" onClick={() => browse("/")}>
        /
      </button>
      {parts.map((part, i) => {
        const dir = "/" + parts.slice(0, i + 1).join("/");
        return (
          <button type="button" key={dir} title={dir} onClick={() => browse(dir)}>
            <bdi>{part}</bdi>
          </button>
        );
      })}
    </nav>
  );
}

function folders(list: string[] | undefined, filter: string, hidden: boolean) {
  const query = filter.toLocaleLowerCase();
  return list?.filter((dir) => {
    const name = folderName(dir);
    return (hidden || query.startsWith(".") || !name.startsWith(".")) && name.toLocaleLowerCase().includes(query);
  });
}

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (!(event.target instanceof HTMLButtonElement) || event.altKey || event.metaKey || event.ctrlKey) return;
  const row = event.target;
  const targets: Record<string, Element | null> = {
    ArrowDown: row.nextElementSibling,
    ArrowUp: row.previousElementSibling ?? event.currentTarget.parentElement?.querySelector("input") ?? null,
    Home: event.currentTarget.firstElementChild,
    End: event.currentTarget.lastElementChild,
  };
  const target = targets[event.key];
  if (target instanceof HTMLElement) {
    event.preventDefault();
    target.focus();
  }
}

function FolderHeader({ current, browse, ...locations }: Locations & { current: string; browse: Browse }) {
  const { project, state } = locations;
  return (
    <>
      <header>
        <h2>{project ? "Open project folder" : locations.favorite ? "Favorite a folder" : "Working directory"}</h2>
        <span>
          {project && "Codebase and Git changes · "}
          <bdi>{state.host.hostname}</bdi>
        </span>
      </header>
      <Breadcrumbs path={current} browse={browse} />
      <Places {...locations} current={current} browse={browse} />
    </>
  );
}

function FolderRows({
  ref,
  reply,
  filter,
  visible,
  browse,
}: {
  ref: Ref<HTMLDivElement>;
  reply: ReturnType<typeof useDirectory>;
  filter: string;
  visible: string[] | undefined;
  browse: Browse;
}) {
  return (
    <div className="directory-options" ref={ref} role="group" aria-label="Folders" onKeyDown={moveFocus}>
      {!reply && <p role="status">Reading folders…</p>}
      {reply?.error && <p role="alert">{reply.error}</p>}
      {visible?.length === 0 && <p role="status">{filter ? "No matching folders" : "No folders to show"}</p>}
      {visible?.map((dir, i) => (
        <button key={dir} type="button" title={dir} tabIndex={i === 0 ? 0 : -1} onClick={() => browse(dir)}>
          <Folder />
          <bdi className="path" title={dir}>
            {folderName(dir)}
          </bdi>
        </button>
      ))}
    </div>
  );
}

export function FolderBrowser({ choose, cancel, ...locations }: Locations & { choose: Browse; cancel: () => void }) {
  const { cwd, project } = locations;
  const [path, setPath] = useState(cwd);
  const [typing, setTyping] = useState(false);
  const reply = useDirectory(path, !!project, typing);
  const listing = reply?.listing;
  const [hidden, showHidden] = useState(!project);
  const [filter, setFilter] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const address = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Browsing deep trees should keep the component that changed in view.
    const input = address.current;
    if (input && !typing) input.scrollLeft = input.scrollWidth;
  }, [path, typing]);
  const visible = folders(listing?.directories, filter, hidden);
  const parent = listing?.parent;
  // Only build breadcrumb links from host paths, not arbitrary pasted text.
  const current = listing?.path ?? (typing ? "" : path);
  function browse(dir: string) {
    setFilter("");
    setTyping(false);
    setPath(dir);
    if (document.activeElement?.matches("button:focus-visible")) search.current?.focus();
  }
  function fieldKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.key !== "Enter") return;
    // Inputs live inside the composer form. Never let Enter launch an agent.
    event.preventDefault();
    if (event.currentTarget.type === "checkbox") return;
    if (event.currentTarget === search.current) {
      if (visible?.[0]) browse(visible[0]);
    } else if (listing) choose(listing.path);
  }
  function focusFirst() {
    rows.current?.querySelector("button")?.focus();
  }
  return (
    <div
      className="folder-browser"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.altKey && event.key === "ArrowUp" && parent) {
          event.preventDefault();
          browse(parent);
        } else if (event.target instanceof HTMLInputElement) {
          if (event.key === "ArrowDown" && !event.altKey && !event.shiftKey) {
            event.preventDefault();
            focusFirst();
          }
        }
      }}
    >
      <FolderHeader {...locations} current={current} browse={browse} />
      <div className="folder-list">
        <div className="folder-filter">
          <button
            type="button"
            className="btn"
            aria-label="Up one folder"
            title="Up one folder (Alt+↑)"
            disabled={!parent}
            onClick={() => parent && browse(parent)}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
              <path d="M8 14V2m-5 5 5-5 5 5" />
            </svg>
          </button>
          <input
            type="search"
            ref={search}
            autoComplete="off"
            spellCheck={false}
            aria-label="Filter folders"
            placeholder="Filter folders"
            value={filter}
            onChange={(e) => setFilter(e.currentTarget.value)}
            onKeyDown={fieldKey}
          />
          <label>
            <input
              type="checkbox"
              onKeyDown={fieldKey}
              checked={hidden}
              onChange={(e) => showHidden(e.currentTarget.checked)}
            />{" "}
            Hidden
          </label>
        </div>
        <FolderRows key={path} ref={rows} reply={reply} filter={filter} visible={visible} browse={browse} />
      </div>
      <footer>
        <input
          type="text"
          ref={address}
          title={path}
          aria-label="Directory on this host"
          autoFocus={!project}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="Absolute path or ~"
          value={path}
          onChange={(event) => {
            setTyping(true);
            setFilter("");
            setPath(event.currentTarget.value);
          }}
          onKeyDown={fieldKey}
        />
        <button type="button" className="btn" onClick={cancel}>
          Cancel
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={!listing}
          onClick={() => listing && choose(listing.path)}
        >
          {project ? "Open folder" : locations.favorite ? "Add to favorites" : "Use directory"}
        </button>
      </footer>
    </div>
  );
}

export function DirectoryPicker({
  state,
  cwd,
  root,
  disabled,
  choose,
  children,
}: Omit<Locations, "project"> & { disabled: boolean; choose: Browse; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const layer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (disabled && layer.current?.matches(":popover-open")) layer.current.hidePopover();
  }, [disabled]);
  const host = state.host.hostname;
  const cancel = () => layer.current?.hidePopover();
  return (
    <>
      <button
        type="button"
        className={children ? "spawn-directory" : "agent-directory addr"}
        aria-label={`Change folder on ${host}, current folder: ${cwd || "none"}`}
        disabled={disabled}
        popoverTarget="agent-directories"
        aria-haspopup="dialog"
      >
        {children ?? (
          <>
            <span title={host}>{host}</span> {cwd ? <Path value={cwd} /> : "Choose directory"} ▾
          </>
        )}
      </button>
      <div
        id="agent-directories"
        popover="auto"
        role="dialog"
        aria-label="Working directory"
        ref={layer}
        onToggle={(event) => setOpen(event.newState === "open")}
      >
        {open && !disabled && (
          <FolderBrowser
            state={state}
            cwd={cwd}
            root={root}
            cancel={cancel}
            choose={(dir) => {
              choose(dir);
              cancel();
            }}
          />
        )}
      </div>
    </>
  );
}
