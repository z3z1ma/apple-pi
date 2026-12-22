import type { GitGraphNode } from "./git-graph.ts";

function linear(node: GitGraphNode, next: GitGraphNode | undefined, children: Map<string, number>) {
  return children.get(node.id) === 1 && node.parents.length === 1 && node.parents[0] === next?.id;
}

/** Only fold contiguous, one-child, one-parent chains. Refs, merges, forks, roots,
 * the newest rows and the loaded boundary always retain their actual graph nodes. */
export function overviewRuns(nodes: readonly GitGraphNode[], pinned: ReadonlySet<string>) {
  const children = new Map<string, number>();
  for (const node of nodes) for (const id of node.parents) children.set(id, (children.get(id) ?? 0) + 1);
  const runs = new Map<string, number>();
  let start = 0;
  for (const [i, node] of nodes.entries()) {
    if (i >= 5 && !pinned.has(node.id) && linear(node, nodes[i + 1], children)) continue;
    if (i - start >= 4) runs.set(nodes[start]!.id, i - start);
    start = i + 1;
  }
  return runs;
}
