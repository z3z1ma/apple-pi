import type { ElicitationAnswer, ElicitationSpec } from "./elicitation.ts";

/** Snapshot identity, not a session, grant of authority, or live display name. */
export interface DecisionAuthor {
  kind: "agent" | "person";
  id: string;
  name: string;
}

export interface DecisionRevision {
  revision: number;
  spec: ElicitationSpec;
  createdAt: string;
  author: DecisionAuthor;
  reason?: string;
}

interface RoomEntry {
  id: number;
  revision: number;
  author: DecisionAuthor;
  body: string;
  createdAt: string;
}

export interface DecisionContribution extends RoomEntry {
  refs: string[];
  answer?: ElicitationAnswer;
  visual?: { title: string; html: string };
  replyTo?: number;
  /** Reviewed input shared by the named participant; not an address or a grant. */
  advisor?: string;
  /** Local presentation hint only; never accepted from a peer. */
  canReply?: true;
  attachments?: import("./attachments.ts").Attachment[];
}

export interface DecisionInvitation extends RoomEntry {
  to: DecisionAuthor;
}

export interface DecisionRoom {
  revisions: DecisionRevision[];
  contributions: DecisionContribution[];
  invitations: DecisionInvitation[];
}
