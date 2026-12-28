import type { ChangeSource, RevisionPair, GitMutationState } from "./api-results.d.ts";
export type {
  ChangeSource,
  RevisionPair,
  WorkspaceChange,
  WorkspaceChangesList,
  GitCommit,
  GitRef,
  WorkspaceHistory,
  GitMutationState,
} from "./api-results.d.ts";

// The explicit Git comparisons offered by the workspace inspector. No agent or task ownership is implied.
export const changeSources = [
  "unstaged",
  "staged",
  "untracked",
  "revisions",
] as const satisfies readonly ChangeSource[];
export const changeSourceLabel: Record<ChangeSource, string> = {
  unstaged: "Unstaged · index → working tree",
  staged: "Staged · HEAD → index",
  untracked: "Untracked · not ignored by Git",
  revisions: "Revisions · commit → commit",
};
export type WorkspacePatch = {
  root: string;
  source: ChangeSource;
  revisions?: RevisionPair;
  file: string;
  path: string;
  revision: string;
  text: string;
  readAt: string;
};

// An explicit empty base is valid only for a true root commit. Unlike a missing form value,
// this marker survives list/capture round trips without needing to write an empty tree object.
export const emptyTreeBase = "empty-tree";

export function sameMutationState(
  a: GitMutationState | null | undefined,
  b: GitMutationState | null | undefined,
): boolean {
  return (
    !!a && !!b && a.root === b.root && a.head === b.head && a.currentBranch === b.currentBranch && a.index === b.index
  );
}

export type GitMutationRequest = { expected: GitMutationState } & (
  | { action: "fetch"; token: string; remote: string; prune?: boolean }
  | { action: "pull" | "push" | "track"; token: string; remote: string; branch: string }
  | { action: "publish"; token: string; remote: string }
  | { action: "stage"; source: "unstaged" | "untracked"; path: string }
  | { action: "stage-paths"; files: { path: string; source: "unstaged" | "untracked" }[] }
  | { action: "unstage"; path: string }
  | { action: "unstage-paths"; paths: string[] }
  | { action: "commit"; message: string; body?: string }
  | { action: "create-branch"; name: string; startCommit: string }
  | { action: "switch-branch"; name: string; commit: string }
  | { action: "rename-branch"; name: string; newName: string; commit: string }
  | { action: "delete-branch"; name: string; commit: string }
);
export type GitMutationResult = { mutationState: GitMutationState | null };
