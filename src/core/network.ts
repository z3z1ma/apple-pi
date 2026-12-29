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
  detached?: boolean;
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
export type ApplicationHealth = "connected" | "syncing" | "healthy" | "degraded";
export interface NetworkPeer extends Peer {
  /** Directory and application health are distinct from authenticated presence. */
  available?: boolean;
  application?: ApplicationHealth;
  projection?: { revision: number; at: string };
  online: boolean;
  agents: NetworkAgent[];
}
export interface NetworkDirectory {
  /** Local browser only: recent accepted agent mail across this machine's boundary. */
  contacts?: { sender: string; recipient: string; at: number }[];
  /** A tunneled workspace can only join sessions offered by this machine. */
  codeRoomSource?: string;
  codeRooms?: import("./code-room.ts").RoomEntry[];
  canvasRooms?: import("./canvas-room.ts").CanvasRoomEntry[];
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
  revision?: number;
  seq?: number;
  createdAt?: string;
  status?: "pending" | "answered" | "cancelled";
  spec?: import("./elicitation.ts").ElicitationSpec;
  moreContributions?: true;
  contributions?: import("./decision-room.ts").DecisionContribution[];
}

function counters() {
  return {
    sentBytes: 0,
    receivedBytes: 0,
    sentFrames: 0,
    receivedFrames: 0,
    lastRttMs: null as number | null,
    maxRttMs: 0,
    maxDispatchMs: 0,
    bufferedBytes: 0,
    overflows: 0,
  };
}
export function muxStats() {
  return { binary: false, bulk: false, bulkReconnects: 0, reconnects: 0, primary: counters(), secondary: counters() };
}
export type MuxStats = ReturnType<typeof muxStats>;
