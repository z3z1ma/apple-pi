import { useContext, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { gitRequest, type GitRequest } from "../../apps/components/git.ts";
import { GitVisit } from "../git-workspace.tsx";
import { launchRoot, useViewRoot, ViewRoot } from "../view-root.ts";
import { Workspace } from "./host.tsx";
import { GitNative } from "./git-native.tsx";
import type { PanelProps } from "./app-panel.tsx";
import "./git-panel.css";

const titles = {
  GitWorkspace: "Git workspace",
  GitCompare: "Git changes",
  GitHistory: "Git history",
  GitRefs: "Git references",
};

// Native dialog submission restores focus to the originating iframe. Escape,
// Close and nested dialogs never return the current selection to the app.
function ShareSelection({ selected, path }: { selected: string | null; path: boolean }) {
  return (
    <footer>
      <code>{selected ?? (path ? "Select a file" : "Select a commit")}</code>
      <form method="dialog">
        <button className="btn primary" type="submit" disabled={!selected} value={selected ?? ""}>
          {path ? "Share path with app" : "Share commit with app"}
        </button>
      </form>
    </footer>
  );
}

function Panel({ request, close }: { request: GitRequest; close: PanelProps["close"] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { state } = useContext(Workspace);
  const current = useViewRoot() || launchRoot(state);
  const [root] = useState(current);
  const [selected, setSelected] = useState<string | null>(null);
  const [commit, setCommit] = useState<string>();
  const workbench = request.type === "GitWorkspace";
  const title = titles[request.type];
  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);
  return createPortal(
    <dialog
      className="app-git-panel"
      aria-label={title}
      ref={dialog}
      onClose={(event) => {
        if (event.target === event.currentTarget) close(event.currentTarget.returnValue || undefined);
      }}
      data-workbench={workbench || undefined}
    >
      <header>
        <strong>{title}</strong>
        <span title={root} className="git-ellipsis">
          {root}
        </span>
        <button className="btn small" type="button" onClick={() => dialog.current?.close()}>
          Close
        </button>
      </header>
      <ViewRoot.Provider value={root}>
        {!root || !state ? (
          <p role="status">Waiting for the current project…</p>
        ) : workbench ? (
          <GitVisit embedded state={state} target={request.props.commit ?? undefined} />
        ) : (
          <>
            <div className="app-git-reader">
              <GitNative request={request} choose={setSelected} inspect={setCommit} />
            </div>
            <ShareSelection selected={selected} path={request.type === "GitCompare"} />
            {commit && (
              <Panel request={{ type: "GitWorkspace", props: { commit } }} close={() => setCommit(undefined)} />
            )}
          </>
        )}
      </ViewRoot.Provider>
    </dialog>,
    document.body,
  );
}

export default function GitPanel({ request, close }: PanelProps) {
  const parsed = gitRequest.safeParse(request);
  if (!parsed.success)
    return (
      <button className="btn" type="button" onClick={() => close()}>
        Invalid Git request · Dismiss
      </button>
    );
  return <Panel request={parsed.data} close={close} />;
}
