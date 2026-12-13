export interface Peer {
  id: string;
  owner: string;
  host: string;
  user: string;
}
export const visibilityModes = ["private", "contact", "read", "write"] as const;
export type Visibility = (typeof visibilityModes)[number];
export type Audience = { peer: Peer } | { owner: string };
export const readable = (mode: Visibility) => mode === "read" || mode === "write";
export const writable = (mode: Visibility) => mode === "contact" || mode === "write";

export interface NetworkAgent {
  id: string;
  name: string;
  state: string;
  activeAt?: string;
  startedBy?: string;
  lifted?: boolean;
  held?: boolean;
  focus?: string;
  /** Attributed self-description, not a host capability or instruction. */
  claim?: { text: string; at: string };
  written?: number;
  visibility: Visibility;
  cwd?: string;
  unread?: number;
  needs?: boolean;
  pinned?: boolean;
  parent?: string;
}
export interface NetworkPeer extends Peer {
  online: boolean;
  agents: NetworkAgent[];
}
export interface NetworkDirectory {
  relayIssue?: string;
  self: Peer;
  /** Only in the human's own workspace, not sent to remote directories. */
  sharing?: { peers: Peer[]; rules: { agent: string; audience: Audience; visibility: Visibility }[] };
  online: boolean;
  peers: NetworkPeer[];
  agents: NetworkAgent[];
}
export interface NetworkDecision {
  id: number;
  type: "elicitation" | "consultation";
  title: string;
  description?: string | undefined;
  questions: string[];
}
