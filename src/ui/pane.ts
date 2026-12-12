// A second workspace document gives the ordinary views their own viewport, focus,
// global shortcuts and DOM ids. Only the shell owns history and the host stream.
// The capability lives on our own same-origin frame, never in a URL or postMessage.
import type { BufferStore } from "./codebase-buffers.ts";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { HostEvent, HostState, OpenChoice } from "./api.ts";

export type HostSnapshot = {
  state: HostState | undefined;
  connected: boolean;
  lastEvent: string;
  partials: Record<string, AgentSessionEvent | null>;
  choices: OpenChoice[];
  signedIn: boolean | undefined;
  setSignedIn: (value: boolean) => void;
};
type Pane = {
  viewer: import("../browser-contract.ts").BrowserSession | undefined;
  path: string;
  host: HostSnapshot;
  navigate: (path: string, replace: boolean) => void;
  open: (tab: string) => void;
  focusTabs: () => void;
  settings: () => void;
  checkpoint: () => void;
  buffers: (root: string) => BufferStore;
  paired: boolean;
  attachToCodebase: (ref: string) => boolean;
  update?: () => void;
  receive?: (event: HostEvent) => void;
};
export type PaneFrame = HTMLIFrameElement & { workspace?: Pane };
export const pane = typeof window === "undefined" ? undefined : (window.frameElement as PaneFrame | null)?.workspace;
