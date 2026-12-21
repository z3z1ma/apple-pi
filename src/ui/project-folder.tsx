import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { HostState } from "./api.ts";
import { useDirectory } from "./directory-picker.tsx";
import { pane } from "./pane.ts";
import { switchProject } from "./route.ts";
import { launchRoot, recentProjects, rememberProject, useViewRoot } from "./view-root.ts";
import "./project-folder.css";

const name = (path: string) => path.split("/").at(-1) || "/";
function Folder() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
      <path d="M1.5 3h5l2 2h6v8h-13zM2 6.5h12" />
    </svg>
  );
}
type Browse = (path: string) => void;
function Breadcrumbs({ path, browse }: { path: string; browse: Browse }) {
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    nav.current!.scrollLeft = nav.current!.scrollWidth;
  }, [path]);
  const parts = path.split("/").filter(Boolean);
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
function Places({ state, browse, root }: { state: HostState; browse: Browse; root: string }) {
  const launch = launchRoot(state);
  const recent = [...new Set([root, ...recentProjects()])].filter((p) => p !== launch);
  const agents = [...new Set(state.trajectories.map((a) => a.cwd))].filter((p) => p !== launch && !recent.includes(p));
  const link = (path: string, label = name(path)) => (
    <button key={label + path} type="button" title={path} onClick={() => browse(path)}>
      <bdi>{label}</bdi>
      <small>{path}</small>
    </button>
  );
  return (
    <aside aria-label="Places">
      {link(state.home ?? "~", "Home")}
      {link(launch, "Launch folder")}
      {recent.length > 0 && <span className="label">Recent</span>}
      {recent.map((p) => link(p))}
      {agents.length > 0 && <span className="label">Agent folders</span>}
      {agents.map((p) => link(p))}
    </aside>
  );
}
function FolderActions({ path, directory, choose }: { path: string; directory: string | undefined; choose: Browse }) {
  return (
    <footer>
      <bdi title={directory ?? path}>{directory ?? path}</bdi>
      <button type="button" className="btn" onClick={(e) => e.currentTarget.closest("dialog")?.close()}>
        Cancel
      </button>
      <button
        type="button"
        className="btn primary"
        disabled={!directory}
        onClick={() => directory && choose(directory)}
      >
        Open folder
      </button>
    </footer>
  );
}
function FolderList({ path, browse, choose }: { path: string; browse: Browse; choose: Browse }) {
  const reply = useDirectory(path, true);
  const listing = reply?.listing;
  const [hidden, showHidden] = useState(false);
  const [filter, setFilter] = useState("");
  const query = filter.toLocaleLowerCase();
  const visible = listing?.directories.filter(
    (dir) =>
      (hidden || query.startsWith(".") || !name(dir).startsWith(".")) && name(dir).toLocaleLowerCase().includes(query),
  );
  useEffect(() => setFilter(""), [path]);
  return (
    <>
      <div className="project-list">
        <div className="project-filter">
          <button
            type="button"
            className="btn small"
            aria-label="Up one folder"
            title="Up one folder"
            disabled={path === "/"}
            onClick={() => browse(path.slice(0, path.lastIndexOf("/")) || "/")}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
              <path d="M8 14V2m-5 5 5-5 5 5" />
            </svg>
          </button>
          <input
            type="search"
            aria-label="Filter folders"
            placeholder="Filter folders"
            value={filter}
            onChange={(e) => setFilter(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && visible?.[0]) browse(visible[0]);
            }}
          />
          <label>
            <input type="checkbox" checked={hidden} onChange={(e) => showHidden(e.currentTarget.checked)} /> Hidden
          </label>
        </div>
        <div key={path} role="group" aria-label="Folders">
          {!reply && <p role="status">Reading folders…</p>}
          {reply?.error && <p role="alert">{reply.error}</p>}
          {visible?.length === 0 && <p role="status">No folders to show</p>}
          {visible?.map((dir) => (
            <button key={dir} type="button" title={dir} onClick={() => browse(dir)}>
              <Folder />
              <bdi>{name(dir)}</bdi>
            </button>
          ))}
        </div>
      </div>
      <FolderActions path={path} directory={listing?.path} choose={choose} />
    </>
  );
}
function Picker({ state, root, close }: { state: HostState; root: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [path, browse] = useState(root);
  useLayoutEffect(() => {
    dialog.current!.showModal();
    dialog.current!.querySelector("input")?.focus();
  }, []);
  function choose(dir: string) {
    dialog.current!.close();
    rememberProject(dir, root);
    switchProject(dir);
  }
  return (
    <dialog ref={dialog} className="project-picker" aria-label="Open project folder" onClose={close}>
      <header>
        <h2>Open project folder</h2>
        <span>
          Codebase and Git changes · <bdi>{state.host.hostname}</bdi>
        </span>
      </header>
      <Breadcrumbs path={path} browse={browse} />
      <Places state={state} root={root} browse={browse} />
      <FolderList path={path} browse={browse} choose={choose} />
    </dialog>
  );
}
export function ProjectFolder({ state }: { state: HostState }) {
  const root = useViewRoot();
  const [open, setOpen] = useState(false);
  // Back and Forward restore the primary view's choice for later rail visits.
  useEffect(() => {
    if (!pane && recentProjects().length) rememberProject(root, root);
  }, [root]);
  return (
    <>
      <button
        type="button"
        className="project-folder"
        aria-haspopup="dialog"
        aria-label={`Change project folder: ${root}`}
        title={`${root}\nChange folder for Codebase and Git changes`}
        onClick={() => setOpen(true)}
      >
        <Folder />
        <bdi>{name(root)}</bdi>
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" aria-hidden="true">
          <path d="m2 4 4 4 4-4" />
        </svg>
      </button>
      {open && createPortal(<Picker state={state} root={root} close={() => setOpen(false)} />, document.body)}
    </>
  );
}
