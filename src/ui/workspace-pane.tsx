import { bindRoomFrame } from "./workspace-rooms.ts";
import { sideState, sideVisit, inSideVisit } from "./side-slots.ts";
import { networkTarget } from "./network-routes.ts";
import { NetworkSurface } from "./network-window.tsx";
import { networkPeer } from "./network-scope.ts";
import { session } from "./identity.ts";
import { AppPanel, type PanelProps } from "./views/app-panel.tsx";
import { createContext, useContext, useLayoutEffect, useRef, useState } from "react";
import { openSettings } from "./settings.tsx";
import { buffers } from "./workspace-buffers.ts";
import * as api from "./api.ts";
import { Workspace } from "./apps.tsx";
import { switchProject, navigateSplit, openSide, codebaseAgent, paths, place } from "./route.ts";
import type { HostSnapshot, PaneFrame } from "./pane.ts";

export const SharedHost = createContext<HostSnapshot | null>(null);

type WorkspaceProps = { path: string; title: string };
export function WorkspacePane(props: WorkspaceProps) {
  // An owned peer needs its own session and stream, not the host snapshot
  // inherited by ordinary splits. Avoid nesting an intermediate local app.
  const local = <SharedPane {...props} />;
  if (networkPeer) return local;
  return (
    <NetworkSurface place={place(props.path.split("?")[0])} splitPath={props.path}>
      {local}
    </NetworkSurface>
  );
}

// Only a direct workspace in this panel is eligible. Peer documents stay
// mounted in hidden sections; neither those nor an app are candidates.
export function focusSplitWriting(path: string) {
  const content = document.getElementById("active-side-view");
  const frames = content?.querySelectorAll<PaneFrame>(
    ":scope > iframe.workspace-pane, :scope > .network-window:not([hidden]) > iframe[data-network-split]",
  );
  if (frames?.length !== 1) return false;
  const frame = frames[0]!;
  if (
    frame.closest("[hidden],[inert]") ||
    !frame.getClientRects().length ||
    getComputedStyle(frame).visibility !== "visible"
  )
    return false;
  const expected = splitTarget(frame, path);
  return !!expected && !!frame.focusWriting?.(expected);
}

function splitTarget(frame: PaneFrame, path: string) {
  if (frame.workspace) return inSideVisit(frame.workspace.visit) && frame.workspace.path === path ? path : null;
  const url = new URL(path, location.origin);
  const route = place(url.pathname);
  if (route.view !== "network" || route.address.split("/")[0] !== frame.dataset.network) return null;
  return networkTarget(route.address, url.searchParams);
}

function SharedPane({ path, title }: WorkspaceProps) {
  const frame = useRef<PaneFrame>(null);
  const [patch, setPatch] = useState<PanelProps>();
  useLayoutEffect(() => bindRoomFrame(frame.current!), []);
  const host = useContext(SharedHost)!;
  const workspace = useContext(Workspace);
  const visit = sideVisit();
  const waiting = useRef(false);
  useLayoutEffect(() => {
    const element = frame.current!;
    const pairing = codebaseAgent();
    const agent = pairing && host.state?.trajectories.find((t) => t.id === pairing);
    const paired =
      location.pathname === paths.codebase &&
      !!agent &&
      [agent.name, agent.id].some((key) => path.split("?")[0] === paths.trajectory(key));
    let expected = sideState().active?.address;
    const selected = () => element.isConnected && inSideVisit(visit) && sideState().active?.address === expected;
    const data = {
      visit,
      ready: (generation: number) => {
        if (waiting.current && generation === visit.generation && inSideVisit(visit)) {
          waiting.current = false;
          element.inert = false;
        }
      },
      viewer: session(),
      path,
      host,
      paired,
      buffers: (root: string) => buffers(root, true),
      attachToCodebase: (ref: string) => Boolean(workspace.pick(ref)),
      open: (tab: string) => {
        if (selected()) openSide(tab);
      },
      switchProject: (root: string) => {
        if (selected()) switchProject(root);
      },
      navigate: (next: string, replace: boolean) => {
        if (!selected()) return false;
        navigateSplit(next, replace);
        expected = sideState().active?.address;
        return true;
      },
      settings: openSettings,
      // Render in this document, not via a cross-realm portal: the reader's
      // shortcuts, focus handling and measurements all belong to this window.
      showPatch: (props: PanelProps) => {
        if (!selected() || element.inert || document.activeElement !== element) {
          props.close();
          return;
        }
        setPatch(props);
        return () => setPatch((current) => (current === props ? undefined : current));
      },
      focusTabs: () => document.querySelector<HTMLButtonElement>(".side-tabs [aria-selected=true]")?.focus(),
    };
    if (!element.workspace) element.workspace = data;
    else {
      // A phone reveal keeps the same surface ready for immediate keyboard
      // focus. Only release an inert lock acquired here, not a caller's lock.
      blockDuringSwitch(element, path, visit.slot, waiting);
      Object.assign(element.workspace, data);
      element.workspace.update?.();
    }
  });
  useLayoutEffect(() => {
    const element = frame.current!;
    return api.onHostEvent((event) => element.workspace?.receive?.(event));
  }, []);
  // The URL is fixed. Only our own application shell can receive the bridge;
  // navigation changes props, not the document or its session history.
  return (
    <>
      <iframe
        className="workspace-pane"
        title={title}
        ref={frame}
        data-network={networkPeer}
        src={networkPeer ? `/?network=${encodeURIComponent(networkPeer)}` : "/"}
      />
      {patch && <AppPanel {...patch} kind="patch" />}
    </>
  );
}

function blockDuringSwitch(element: PaneFrame, path: string, slot: string, waiting: { current: boolean }) {
  const previous = element.workspace!;
  if (
    !element.inert &&
    (previous.visit.slot !== slot || (previous.path !== path && previous.visit.generation !== sideVisit().generation))
  ) {
    waiting.current = true;
    element.inert = true;
  }
}
