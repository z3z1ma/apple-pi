import { NetworkSurface } from "./network-window.tsx";
import { networkPeer } from "./network-scope.ts";
import { session } from "./identity.ts";
import { createContext, useContext, useLayoutEffect, useRef } from "react";
import { openCheckpoint } from "./shell.tsx";
import { openSettings } from "./settings.tsx";
import { buffers } from "./workspace-buffers.ts";
import * as api from "./api.ts";
import { Workspace } from "./instruments.tsx";
import { navigateSplit, openSide, codebaseAgent, paths, place } from "./route.ts";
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

function SharedPane({ path, title }: WorkspaceProps) {
  const frame = useRef<PaneFrame>(null);
  const host = useContext(SharedHost)!;
  const workspace = useContext(Workspace);
  useLayoutEffect(() => {
    const element = frame.current!;
    const pairing = codebaseAgent();
    const agent = pairing && host.state?.trajectories.find((t) => t.id === pairing);
    const paired =
      location.pathname === paths.codebase &&
      !!agent &&
      [agent.name, agent.id].some((key) => path.split("?")[0] === paths.trajectory(key));
    const data = {
      viewer: session(),
      path,
      host,
      paired,
      buffers: (root: string) => buffers(root, true),
      attachToCodebase: (ref: string) => Boolean(workspace.pick(ref)),
      open: openSide,
      navigate: navigateSplit,
      settings: openSettings,
      checkpoint: openCheckpoint,
      focusTabs: () => document.querySelector<HTMLButtonElement>(".side-tabs [aria-selected=true]")?.focus(),
    };
    if (!element.workspace) element.workspace = data;
    else {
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
    <iframe
      className="workspace-pane"
      title={title}
      ref={frame}
      data-network={networkPeer}
      src={networkPeer ? `/?network=${encodeURIComponent(networkPeer)}` : "/"}
    />
  );
}
