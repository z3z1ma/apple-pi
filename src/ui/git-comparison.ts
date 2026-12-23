import { emptyTreeBase, type GitCommit, type RevisionPair, type WorkspaceHistory } from "../core/workspace-changes.ts";

export type StartComparison = (id?: string, side?: keyof RevisionPair) => void;

export function commitPair(commit: GitCommit): RevisionPair {
  return { base: commit.parents[0] ?? emptyTreeBase, target: commit.id };
}

function defaultPair(history: WorkspaceHistory, id: string) {
  const entry = history.commits.find((commit) => commit.id === id);
  return entry ? commitPair(entry) : { base: "", target: id };
}

// History can be scoped to an unrelated branch. Never infer HEAD or ancestry from row order.
export function comparisonDraft(
  history: WorkspaceHistory,
  previous: RevisionPair | undefined,
  id?: string,
  side?: keyof RevisionPair,
): RevisionPair {
  const head = history.head ?? "";
  if (!id) return previous ?? defaultPair(history, head);
  if (side === "base") return { base: id, target: previous ? previous.target : head };
  const pair = defaultPair(history, id);
  if (side === "target" && previous) return previous.base === emptyTreeBase ? pair : { ...previous, target: id };
  return pair;
}

export function revisionCaption(value: string, history: WorkspaceHistory) {
  if (value === emptyTreeBase) return "Empty tree";
  if (!value) return "";
  const commit = history.commits.find((item) => item.id === value);
  const name = value === history.head ? "HEAD" : history.refs.find((ref) => ref.commit === value)?.shortName;
  return [name, commit?.subject].filter(Boolean).join(" · ");
}

// Resolve HEAD and parent walks against the same history snapshot on both sides.
// Other expressions (including reflogs) retain their native Git semantics.
export function pinRevision(input: string, head: string | null) {
  const value = input.trim();
  return head && /^HEAD(?:[~^]\d*)*$/.test(value) ? head + value.slice(4) : value;
}
