import type { ChangeSource } from "./workspace-changes.ts";

export type AttributionEvidence = {
  kind: "revision-link" | "path-link" | "write-command" | "path-command" | "git-name";
  ref: string;
  reason: string;
  assertsAuthorship?: boolean;
  recordedAt?: string;
};
export type AttributionCandidate = {
  agentId: string;
  agentName: string;
  retired: boolean;
  evidence: AttributionEvidence[];
  entry?: string;
};
export type GitAuthorEvidence = {
  commit: string;
  name: string;
  email: string;
  date: string;
  lines?: { from: number; to: number }[];
};
export type AttributionRecommendation = {
  agentId: string;
  agentName: string;
  entry?: string;
  kind: "evidence" | "fallback";
  reason: string;
  ambiguous: boolean;
};
export type WorkspaceAttribution = {
  revision: string;
  file: string;
  source: ChangeSource;
  scope: "file" | "lines";
  gitAuthors: GitAuthorEvidence[];
  candidates: AttributionCandidate[];
  recommended: AttributionRecommendation | null;
  status: "candidates" | "no-match";
  limitations: string[];
  truncated: boolean;
};
