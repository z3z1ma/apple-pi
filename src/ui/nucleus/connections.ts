import type { Edge, Scene } from "./model-data.ts";

// A relationship may have several kinds of evidence. One curve per pair keeps
// active teams legible even when they are also relatives and exchanging mail.
export type Connection = {
  id: string;
  from: string;
  to: string;
  facts: Edge[];
  at: number;
  priority: number;
  sent: number;
  received: number;
};
const weight = { wait: 5, message: 4, task: 3, spawn: 1, fork: 1 };
export function connections(scene: Scene) {
  const ids = new Map(scene.agents.map((a) => [a.name, a.id]));
  const byPair = new Map<string, Connection>();
  for (const edge of scene.edges) {
    const { from, to } = edge;
    if (from === to) continue;
    const id = JSON.stringify([ids.get(from)!, ids.get(to)!].sort((a, b) => a.localeCompare(b)));
    const row = byPair.get(id) ?? { id, from, to, facts: [], at: 0, priority: 0, sent: 0, received: 0 };
    row.facts.push(edge);
    if (edge.kind === "message") row.at = Math.max(row.at, edge.at ?? 0);
    row.priority = Math.max(row.priority, weight[edge.kind]);
    byPair.set(id, row);
  }
  countContacts(byPair.values(), scene.contacts);
  return [...byPair.values()].sort((a, b) => b.priority - a.priority || b.at - a.at || a.id.localeCompare(b.id));
}
function countContacts(rows: Iterable<Connection>, contacts: Scene["contacts"]) {
  const lookup = new Map<string, Connection>();
  for (const row of rows) {
    lookup.set(JSON.stringify([row.from, row.to]), row);
    lookup.set(JSON.stringify([row.to, row.from]), row);
  }
  for (const c of contacts ?? []) {
    const row = lookup.get(JSON.stringify([c.from, c.to]));
    if (row) {
      if (row.from === c.from) row.sent++;
      else row.received++;
    }
  }
}
export function between(row: Pick<Connection, "from" | "to">, a: string, b: string) {
  return (a === row.from && b === row.to) || (a === row.to && b === row.from);
}
