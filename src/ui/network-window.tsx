import { bindRoomFrame } from "./workspace-rooms.ts";
import { sideVisit, inSideVisit, refreshSide } from "./side-slots.ts";
import { activatePane, paneGeneration, type PaneVisit } from "./pane.ts";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Peer } from "../core/network.ts";
import { leaveNetworkArea } from "./area-focus.ts";
import { connectionOwner } from "./identity.ts";
import { openSettings } from "./settings.tsx";
import { prepareRemoteLaunch } from "./composer.tsx";
import { directories, type HostState } from "./api.ts";
import { DirectoryPicker } from "./directory-picker.tsx";
import { requestedFolder } from "./remote-start.tsx";
import { useOwnerIssues } from "./owner-snapshots.tsx";
import { networkPeer } from "./network-scope.ts";
import { networkAddress, networkTarget, stillSelected } from "./network-routes.ts";
import { buffers } from "./workspace-buffers.ts";
import type { HostSnapshot, PaneFrame } from "./pane.ts";
import { machineName, useDirectory } from "./remote-directory.tsx";
import { bindNetworkRoutes, workspaceHref, go, navigateSplit, paths, type Place } from "./route.ts";
import "./network-window.css";

// The machine is fixed for the lifetime of the document. Keep the document
// (and its editor buffers) across switches, but stop the inactive host stream.
type Frame = PaneFrame & {
  splitVisit?: PaneVisit;
  target?: string | null;
  changed?: () => void;
  selected?: (path: string) => boolean;
  folder?: (request: string) => string | undefined;
  visit?: (from: string, path: string, replace: boolean) => boolean;
  ready?: (target: string, settings?: () => void) => void;
  reconnect?: () => void;
  leaveArea?: (backwards: boolean) => void;
};
function PeerWindow({ peer, target, split }: { peer: Peer; target: string | null; split: boolean }) {
  const frame = useRef<Frame>(null);
  const [shown, show] = useState<string | null>(null);
  const [settings, setSettings] = useState<() => void>();
  const [attempt, retry] = useState(0);
  const { id } = peer;
  useLayoutEffect(() => bindRoomFrame(frame.current!, id), [id, attempt]);
  const navigate = split ? navigateSplit : go;
  const { slot, generation } = split ? sideVisit() : { slot: "", generation: 0 };
  useLayoutEffect(() => {
    const element = frame.current!;
    const visit = { slot, generation };
    if (split) element.splitVisit = visit;
    element.target = target;
    element.selected = (path) => target === path && (!split || inSideVisit(visit)) && stillSelected(id, path, split);
    element.folder = (request) => requestedFolder(id, request);
    if (split) element.remoteBuffers = (root, right) => buffers(root, right, id);
    element.ready = (path, open) => {
      show(path);
      setSettings(() => open);
    };
    element.leaveArea = split
      ? () => document.querySelector<HTMLButtonElement>(".side-tabs [aria-selected=true]")?.focus()
      : leaveNetworkArea;
    let expected = target;
    element.visit = (from, path, replace) => {
      if (split && !inSideVisit(visit)) return true;
      if (from !== target || !expected || !stillSelected(id, expected, split)) return true;
      const next = networkAddress(id, path);
      if (!next) return false;
      // An edit, panel selection or entry jump already happened inside the
      // document. Don't briefly make it inert and steal the user's focus.
      expected = next.target;
      show(next.target);
      navigate(next.path, replace);
      return true;
    };
    if (target === null) show(null);
    element.changed?.();
    return () => {
      delete element.remoteBuffers;
      delete element.selected;
      delete element.folder;
      delete element.visit;
      delete element.ready;
      delete element.leaveArea;
    };
  }, [target, id, attempt, navigate, slot, generation]);
  function reconnect() {
    if (frame.current?.reconnect) frame.current.reconnect();
    else retry((n) => n + 1);
  }
  return (
    <section className="network-window" hidden={target === null}>
      <header className="network-bar">
        <strong>{machineName(peer)}</strong>
        <span>
          {id}
          {target !== shown && " · Connecting…"}
        </span>
        {settings && target === shown && (
          <button className="link" aria-haspopup="dialog" aria-label={`Settings on ${id}`} onClick={() => settings()}>
            Settings
          </button>
        )}
        {target !== paths.home && (
          <button
            className="link"
            title={`Home on ${machineName(peer)}`}
            onClick={() => navigate(paths.remote(id), false)}
          >
            Home
          </button>
        )}
        {target !== shown && (
          <button className="link" onClick={reconnect}>
            Reconnect
          </button>
        )}
      </header>
      <iframe
        key={attempt}
        className={split ? "workspace-pane" : undefined}
        inert={shown !== target}
        title={`Workspace on ${id}`}
        data-network={id}
        data-network-split={split || undefined}
        ref={frame}
        src={`/?network=${encodeURIComponent(id)}`}
      />
    </section>
  );
}

function useDestination(place: Place) {
  const { data, enabled } = useDirectory();
  const issues = useOwnerIssues();
  const [id, agent] = place.view === "network" ? place.address.split("/") : [];
  const peer = data && data.peers.find((p) => p.id === id);
  const owned = peer && peer.owner === data.self.owner;
  const active = owned && enabled && data.online && peer.online && issues.get(peer.id) !== "offline" ? peer : null;
  return { id, agent, peer, owned, active };
}

function Unavailable({ id }: { id: string }) {
  const { data, error, refresh } = useDirectory();
  return (
    <p className="empty" role="status">
      {!data && !error ? (
        "Finding machine…"
      ) : (
        <>
          {id} is unavailable.{" "}
          <button className="link" onClick={refresh}>
            Retry
          </button>
        </>
      )}
    </p>
  );
}

type Surface = { place: Place; children: ReactNode; splitPath?: string };
export function NetworkSurface({ place, children, splitPath }: Surface) {
  const [visited, remember] = useState<Peer[]>([]);
  const { id, agent, peer, owned, active } = useDestination(place);
  useLayoutEffect(() => {
    if (!active || visited.some((p) => p.id === active.id)) return;
    // Retain the frame identity, not its entire first directory listing.
    const { id, owner, host, user } = active;
    remember([...visited, { id, owner, host, user }]);
  }, [active, visited]);
  const params = splitPath ? new URL(splitPath, location.origin).searchParams : new URLSearchParams(location.search);
  const target = place.view === "network" ? networkTarget(place.address, params) : null;
  const unavailable = id && !active && (!peer || owned || !agent);
  return (
    <>
      {visited.map((p) => (
        <PeerWindow key={p.id} peer={p} target={active?.id === p.id ? target : null} split={!!splitPath} />
      ))}
      {unavailable ? (
        <Unavailable id={id} />
      ) : active ? (
        !target && <p className="empty">Invalid workspace link.</p>
      ) : (
        children
      )}
    </>
  );
}

const frame = () => window.frameElement as Frame;
const Selection = createContext("");
export function NetworkFrame({ children }: { children: ReactNode }) {
  const [target, select] = useState<string | null>(null);
  const [attempt, restart] = useState(0);
  useLayoutEffect(() => {
    const element = frame();
    // Apply Back/Forward before rendering. replaceState keeps joint history
    // owned by the outer shell. Never replay matching child-originated writes.
    element.changed = () => {
      const next = element.target ?? null;
      const visit = element.splitVisit;
      const switched = visit && visit.generation !== paneGeneration();
      if (next && (switched || workspaceHref(next) !== location.pathname + location.search)) {
        history.replaceState(null, "", workspaceHref(next));
        refreshSide();
        if (visit) activatePane(visit);
        dispatchEvent(new Event("route"));
      }
      if (!next && visit) activatePane(visit);
      select(next);
    };
    element.reconnect = () => restart((n) => n + 1);
    element.changed();
    return () => {
      delete element.changed;
      delete element.reconnect;
    };
  }, []);
  return (
    target !== null && (
      <Selection.Provider key={attempt} value={target}>
        {children}
      </Selection.Provider>
    )
  );
}

function useSelection(host: HostSnapshot, target: string) {
  const { state } = host;
  const pending = useRef<{ from: string; generation: number; path: string; replace: boolean } | null>(null);
  useLayoutEffect(() => {
    if (!state) return;
    const visit = (path: string, replace: boolean) => {
      // A spawn can navigate by name before the new UUID arrives on the stream.
      // Never publish that name as an immutable outer address.
      const handled = frame().visit?.(target, workspaceHref(path), replace);
      pending.current = handled === false ? { from: target, generation: paneGeneration(), path, replace } : null;
    };
    const cleanup = bindNetworkRoutes(state, visit);
    frame().ready?.(target, connectionOwner() ? openSettings : undefined);
    const retry = pending.current;
    if (retry?.from === target && retry.generation === paneGeneration()) visit(retry.path, retry.replace);
    else pending.current = null;
    return cleanup;
  }, [target, state]);
}

// Don't expose a sendable previous/default draft while the peer checks the
// requested path. The keyed visit cancels outstanding reads on navigation.
function RemoteLaunch({ state, target, children }: { state: HostState; target: string; children: ReactNode }) {
  const [attempt, retry] = useState(0);
  const [ready, show] = useState(false);
  const [error, fail] = useState("");
  const root = state.cwd;
  function open(cwd?: string) {
    if (!frame().selected?.(target)) return;
    try {
      prepareRemoteLaunch(root, cwd);
      show(true);
    } catch (cause) {
      fail(String(cause));
    }
  }
  useEffect(() => {
    if (ready) return;
    const controller = new AbortController();
    const id = target.slice("/?networkNew=".length);
    async function check() {
      if (!id.startsWith("folder-")) return open();
      const cwd = frame().folder?.(id);
      if (!cwd) return fail("This folder link has expired. Choose a folder on this machine.");
      try {
        const listing = await directories(cwd, controller.signal);
        if (listing.path !== cwd) throw new Error("The machine returned a different folder.");
        if (!controller.signal.aborted) open(cwd);
      } catch (cause) {
        if (controller.signal.aborted) return;
        const reason = cause instanceof Error ? cause.message : String(cause);
        fail(`Couldn’t open ${reason.includes(cwd) ? "the folder" : cwd} on ${networkPeer}. ${reason}`);
      }
    }
    void check();
    return () => controller.abort();
  }, [attempt, root, target, ready]);
  if (ready) return children;
  if (!error)
    return (
      <p className="empty" role="status">
        Checking folder on {networkPeer}…
      </p>
    );
  return (
    <section className="network-welcome network-launch-error">
      <p role="alert">{error}</p>
      <button
        className="link"
        onClick={() => {
          fail("");
          retry((n) => n + 1);
        }}
      >
        Retry
      </button>
      <DirectoryPicker state={state} cwd={root} root={root} disabled={false} choose={open}>
        Choose another folder…
      </DirectoryPicker>
    </section>
  );
}
export function RemoteApp({ host, children }: { host: HostSnapshot; children: ReactNode }) {
  const target = useContext(Selection);
  useSelection(host, target);
  useLayoutEffect(() => {
    if (host.signedIn === false) frame().ready?.(target);
  }, [host.signedIn, target]);
  if (!host.signedIn)
    return (
      <p className="empty" role="alert">
        Cannot open {networkPeer}.{" "}
        <button className="link" onClick={() => frame().reconnect?.()}>
          Retry
        </button>
      </p>
    );
  if (!host.state) return null;
  return target.startsWith("/?networkNew=") ? (
    <RemoteLaunch key={target} state={host.state} target={target}>
      {children}
    </RemoteLaunch>
  ) : (
    children
  );
}
