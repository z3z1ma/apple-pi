// A topological history graph, independent of Git, the repository, and the UI.
// An active lane stands for one not-yet-visited ancestor. Every edge reaches
// exactly one lane at the row boundary; consecutive rows therefore join up.
export type GitGraphNode = { id: string; parents: readonly string[] };
type Lane = { id: string; color: number; outside: boolean };
export type GitGraphEdge = {
  from: number;
  to: number;
  color: number;
  kind: "incoming" | "parent" | "passing";
  outside: boolean;
};
export type GitGraphRowLayout = {
  id: string;
  lane: number;
  color: number;
  merge: boolean;
  edges: GitGraphEdge[];
};
export type GitGraphLayout = { lanes: number; rows: GitGraphRowLayout[] };

function nodeOrder(nodes: readonly GitGraphNode[]) {
  const order = new Map(nodes.map((node, index) => [node.id, index]));
  if (order.size !== nodes.length) throw new Error("History contains duplicate node IDs");
  for (const [index, node] of nodes.entries()) {
    if (node.parents.some((parent) => (order.get(parent) ?? Infinity) <= index)) {
      throw new Error(`History must put children before parents (${node.id})`);
    }
  }
  return order;
}

function edge(lane: Lane, from: number, to: number, kind: GitGraphEdge["kind"]): GitGraphEdge {
  return { from, to, kind, color: lane.color, outside: lane.outside };
}

// The first unvisited parent takes over the node's lane when it is the first
// parent. Other parents get their own color. Parents already on the frontier
// keep their existing lane and color, so a merge never duplicates a lane.
export function buildGitGraph(nodes: readonly GitGraphNode[]): GitGraphLayout {
  const order = nodeOrder(nodes);
  let frontier: Lane[] = [];
  let nextColor = 0;
  let lanes = 1;
  const rows = nodes.map((node): GitGraphRowLayout => {
    const laneIndex = frontier.findIndex((lane) => lane.id === node.id);
    const lane = laneIndex < 0 ? frontier.length : laneIndex;
    const current = frontier[lane] ?? { id: node.id, color: nextColor++, outside: false };
    const parents = [...new Set(node.parents)];
    const newLanes = parents.flatMap((id, index): Lane[] =>
      frontier.some((active) => active.id === id)
        ? []
        : [{ id, color: index === 0 ? current.color : nextColor++, outside: !order.has(id) }],
    );
    const bottom = [...frontier.slice(0, lane), ...newLanes, ...frontier.slice(lane + 1)];
    const target = new Map(bottom.map((active, index) => [active.id, index]));
    const edges = frontier.map((active, index) =>
      index === lane ? edge(active, lane, lane, "incoming") : edge(active, index, target.get(active.id)!, "passing"),
    );
    for (const parent of parents) {
      const index = target.get(parent)!;
      edges.push(edge(bottom[index]!, lane, index, "parent"));
    }
    frontier = bottom;
    lanes = Math.max(lanes, lane + 1, bottom.length);
    return { id: node.id, lane, color: current.color, merge: parents.length > 1, edges };
  });
  return { lanes, rows };
}

// Follow the actual edge through crossings, not a color: several children can
// share an ancestor and a first parent can join an existing, differently colored lane.
export function firstParentPath(layout: GitGraphLayout, start: string | null | undefined) {
  const path = new Set<GitGraphEdge>();
  let lane: number | undefined;
  for (const row of layout.rows) {
    if (row.id === start || lane === row.lane) {
      const incoming = row.edges.find((edge) => edge.kind === "incoming");
      if (incoming && lane !== undefined) path.add(incoming);
      const parent = row.edges.find((edge) => edge.kind === "parent");
      if (!parent) break;
      path.add(parent);
      lane = parent.to;
    } else if (lane !== undefined) {
      const passing = row.edges.find((edge) => edge.kind === "passing" && edge.from === lane)!;
      path.add(passing);
      lane = passing.to;
    }
  }
  return path;
}
