/** A retained human question and its isolated answer; not a trajectory. */
export interface EphemeralBranch {
  id: number;
  ref: `ephemeral:${number}`;
  sourceId: string;
  sourceName: string;
  /** Immutable committed transcript cut (null for an empty transcript). */
  entry: string | null;
  seq: number;
  stackVersionId: number;
  question: string;
  refs: string[];
  status: "running" | "complete" | "failed" | "cancelled" | "interrupted";
  answer: string | null;
  error: string | null;
  model: string;
  effort: string;
  createdAt: string;
  resolvedAt: string | null;
  cost: number | null;
  /** SHA-256 of the bounded text evidence actually sent, not the full source stack. */
  evidenceSha256: string;
  /** Current workspace used for exploration (not a historical checkout). */
  cwd?: string;
  turns?: number;
  toolCalls?: EphemeralToolCall[];
}

/** Attributed to the question, never to the source trajectory. */
export interface EphemeralToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  status: "running" | "complete" | "failed" | "cancelled" | "interrupted";
  startedAt: string;
  resolvedAt: string | null;
  result: string | null;
  truncated: boolean;
}
