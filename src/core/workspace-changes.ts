// The explicit Git comparisons offered by the workspace inspector. No agent or task ownership is implied.
export const changeSources = ["unstaged", "staged", "untracked", "revisions"] as const;
export type ChangeSource = (typeof changeSources)[number];
export const changeSourceLabel: Record<ChangeSource, string> = {
  unstaged: "Unstaged · index → working tree",
  staged: "Staged · HEAD → index",
  untracked: "Untracked · not ignored by Git",
  revisions: "Revisions · commit → commit",
};
export type RevisionPair = { base: string; target: string };
export type WorkspaceChange = { path: string; status: string };
export type WorkspaceChangesList = {
  project: string; // canonical directory compared with the Git root for a nested or aliased explorer
  root: string;
  source: ChangeSource;
  revisions?: RevisionPair;
  files: WorkspaceChange[];
  mutationState: GitMutationState | null;
  truncated: boolean;
  readAt: string;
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

export type GitCommit = {
  id: string;
  parents: string[];
  subject: string;
  author: string;
  date: string; // ISO author date
  committedAt?: string; // ISO committer date; older hosts only report the author date
  body?: string;
};
export type GitRef = {
  name: string;
  shortName: string;
  kind: "local" | "remote" | "tag";
  commit: string;
  symbolicTarget?: string;
};
export type WorkspaceHistory = {
  sync?: {
    remotes: string[];
    upstream: { remote: string; branch: string; ahead: number | null; behind: number | null } | null;
    token: string; // Opaque snapshot of effective config and remote-tracking refs, not an authorization.
  };
  root: string;
  head: string | null;
  currentBranch: string | null;
  scope?: string; // resolved tip when the history is scoped to a ref/commit
  commits: GitCommit[];
  refs: GitRef[];
  workingFiles?: Record<"staged" | "unstaged" | "untracked", WorkspaceChange[] | null>;
  workingTree: Record<"staged" | "unstaged" | "untracked", number | null>;
  mutationState: GitMutationState | null;
  truncated: boolean;
  refsTruncated: boolean;
  shallow: boolean;
  readAt: string;
};

// An optimistic guard on the repository, checked-out ref and semantic index contents. It does
// not freeze live worktree bytes or prevent a separate Git process from starting afterwards.
export type GitMutationState = {
  root: string;
  head: string | null;
  currentBranch: string | null;
  index: string;
};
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
