import { session } from "./identity.ts";
import { createContext, useContext, useLayoutEffect, useRef } from "react";
import { openCheckpoint } from "./shell.tsx";
import { openSettings } from "./settings.tsx";
import { buffers } from "./workspace-buffers.ts";
import * as api from "./api.ts";
import { Workspace } from "./instruments.tsx";
import { navigateSplit, openSide, codebaseAgent, paths } from "./route.ts";
import type { HostSnapshot, PaneFrame } from "./pane.ts";

export const SharedHost = createContext<HostSnapshot | null>(null);

export function WorkspacePane({ path, title }: { path: string; title: string }) {
  const frame = useRef<PaneFrame>(null);
  const host = useContext(SharedHost)!;
  const workspace = useContext(Workspace);
  useLayoutEffect(() => {
    const element = frame.current!;
    const pairing = codebaseAgent();
    const agent = pairing && host.state?.trajectories.find((t) => t.id === pairing);
    const paired =
      location.pathname === paths.codebase && !!agent && path.split("?")[0] === paths.trajectory(agent.name);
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
  return <iframe className="workspace-pane" title={title} ref={frame} src="/" />;
}
