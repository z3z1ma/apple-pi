import { useEffect, useRef, useState } from "react";
import { directories, type HostState } from "./api.ts";
import { Path } from "./path.tsx";
import "./directory-picker.css";

// Browsing never changes the addressed draft. Only a successful reply to the
// current input can be committed, and the host checks again at creation.
export function useDirectory(path: string, project = false) {
  const [reply, setReply] = useState<{
    query: string;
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
            if (!controller.signal.aborted) setReply({ query: path, listing });
          },
          (error: unknown) => {
            if (!controller.signal.aborted) setReply({ query: path, error: String(error) });
          },
        );
      },
      project ? 0 : 150,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [path, project]);
  return reply?.query === path ? reply : undefined;
}

function Browse({ cwd, recent, choose }: { cwd: string; recent: string[]; choose: (cwd: string) => void }) {
  const [path, setPath] = useState(cwd);
  const reply = useDirectory(path);
  const listing = reply?.listing;
  const browse = (dir: string) => (
    <button type="button" key={dir} onClick={() => setPath(dir)}>
      <Path value={dir} />
    </button>
  );
  return (
    <div className="form">
      <label>
        Directory on this host
        <input
          autoFocus
          autoComplete="off"
          placeholder="Absolute path or ~"
          spellCheck={false}
          value={path}
          onChange={(event) => setPath(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (listing) choose(listing.path);
          }}
        />
      </label>
      <div className="directory-options" key={path}>
        {listing?.parent && (
          <button type="button" onClick={() => setPath(listing.parent!)}>
            ↑ <Path value={listing.parent} />
          </button>
        )}
        {listing?.directories.map(browse)}
        {!reply && <p role="status">Checking directory…</p>}
        {reply?.error && <p role="alert">{reply.error}</p>}
      </div>
      <div className="directory-options">
        <span className="label">Recent directories</span>
        {recent.map(browse)}
      </div>
      <div className="row">
        <button
          type="button"
          className="btn primary"
          disabled={!listing}
          onClick={() => listing && choose(listing.path)}
        >
          Use directory
        </button>
        {listing && <Path value={listing.path} />}
      </div>
    </div>
  );
}

export function DirectoryPicker({
  state,
  cwd,
  root,
  disabled,
  choose,
}: {
  state: HostState;
  cwd: string;
  root: string;
  disabled: boolean;
  choose: (cwd: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const layer = useRef<HTMLDivElement>(null);
  const host = state.host.hostname;
  return (
    <>
      <button
        type="button"
        className="agent-directory addr"
        aria-label={`Host ${host}, directory ${cwd}`}
        disabled={disabled}
        popoverTarget="agent-directories"
      >
        <span title={host}>{host}</span> {cwd ? <Path value={cwd} /> : "Choose directory"} ▾
      </button>
      <div id="agent-directories" popover="auto" ref={layer} onToggle={(event) => setOpen(event.newState === "open")}>
        {open && !disabled && (
          <Browse
            cwd={cwd}
            recent={[...new Set([root, ...state.trajectories.map((t) => t.cwd).reverse()])].slice(0, 6)}
            choose={(dir) => {
              choose(dir);
              layer.current?.hidePopover();
            }}
          />
        )}
      </div>
    </>
  );
}
