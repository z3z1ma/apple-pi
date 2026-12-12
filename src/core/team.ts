// Host-scoped addresses are opaque to consumers. Agents: hostId/trajectoryId; people: person:<id>.
export interface TeamActor {
  address: string;
  name: string;
  owner: string;
}
interface TeamAgent {
  id: string;
  name: string;
  state: string;
}
export interface TeamPublication {
  allowStart?: boolean;
  installation: string;
  agents: TeamAgent[];
}
export interface TeamHost extends TeamPublication {
  id: string;
  name: string;
  owner: string;
  allowStart: boolean;
  online: boolean;
  lastSeen: number;
}
export interface TeamTask {
  id: string;
  title: string;
  body: string;
  members: string[];
  closed: boolean;
  revision: number;
}
interface TeamArtifact {
  name: string;
  text: string;
}
export interface TeamMessage {
  id: string;
  at: number;
  from: TeamActor;
  to: string[];
  task?: string;
  message: string;
  request?: string;
  answers?: string;
  answeredBy?: string;
  wake?: boolean;
  refs?: string[];
  artifact?: TeamArtifact;
}
export interface TeamDelivery {
  id: string;
  from: TeamActor;
  target: string;
  status: "queued" | "delivered" | "failed";
  error?: string;
  created?: string;
  message?: TeamMessage;
  start?: { name?: string; cwd: string; message: string };
}
// History carries the message once, even for a broadcast with many delivery receipts.
export type TeamReceipt = Omit<TeamDelivery, "message"> & { message?: Pick<TeamMessage, "id" | "wake"> };
export interface TeamSnapshot {
  viewer: TeamActor;
  hosts: TeamHost[];
  people: { id: string; name: string }[];
  tasks: TeamTask[];
  messages: TeamMessage[];
  deliveries: TeamReceipt[];
}
export type TeamAction =
  | {
      kind: "send";
      message: string;
      to?: string[];
      task?: string;
      broadcast?: boolean;
      request?: string;
      answers?: string;
      wake?: boolean;
      refs?: string[];
      artifact?: TeamArtifact;
    }
  | { kind: "start"; host: string; cwd: string; name?: string; message: string }
  | { kind: "task"; title: string; body?: string }
  | { kind: "join" | "leave" | "close" | "reopen"; task: string; revision: number };
export type TeamRequest = TeamAction & { id: string };
export interface TeamResult {
  id: string;
  text: string;
}
export interface TeamAck {
  id: string;
  error?: string;
  created?: string;
}
export interface TeamPeer {
  id: string;
  owner: string;
  name: string;
  allowStart: boolean;
}
export interface TeamClient {
  snapshot(agentId?: string, lookup?: TeamLookup): Promise<TeamSnapshot>;
  act(request: TeamRequest, agentId?: string): Promise<TeamResult>;
}
export interface TeamLookup {
  message?: string;
  delivery?: string;
  task?: string;
}
