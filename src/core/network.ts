export interface Peer {
  id: string;
  owner: string;
  host: string;
  user: string;
}
export type Visibility = "private" | "read" | "write";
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
  self: Peer;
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
