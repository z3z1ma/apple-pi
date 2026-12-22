import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { HostState } from "./api.ts";
import { Folder, FolderBrowser, folderName } from "./directory-picker.tsx";
import { pane } from "./pane.ts";
import { switchProject } from "./route.ts";
import { launchRoot, recentProjects, rememberProject, useViewRoot } from "./view-root.ts";
import "./project-folder.css";

function Picker({ state, root, close }: { state: HostState; root: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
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
      <FolderBrowser
        state={state}
        cwd={root}
        root={root}
        project={{ launch: launchRoot(state), recent: recentProjects() }}
        choose={choose}
        cancel={() => dialog.current?.close()}
      />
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
        <bdi>{folderName(root)}</bdi>
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" aria-hidden="true">
          <path d="m2 4 4 4 4-4" />
        </svg>
      </button>
      {open && createPortal(<Picker state={state} root={root} close={() => setOpen(false)} />, document.body)}
    </>
  );
}
