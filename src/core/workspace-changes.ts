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
  root: string;
  source: ChangeSource;
  revisions?: RevisionPair;
  files: WorkspaceChange[];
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
