import type { Agent, AgentGroup, Edge } from "./model-data.ts";
import type { OrbitContext } from "./orbit.ts";

// One seat per agent. A delegate with children holds an orbit of its own;
// the lineage arc back to its parent spans the two systems. A hidden parent
// never becomes a phantom node, nor do we infer a parent from a task or name.
export type System = { hub: string; host: string; satellites: string[]; groups: string[] };
function families(agents: Agent[], groups: AgentGroup[]) {
  const visible = new Map(agents.map((a) => [a.name, a]));
  const parents = new Set(agents.map((a) => a.parent));
  for (const g of groups) parents.add(g.anchor);
  const result = new Map<string, System>();
  const ordered = agents.toSorted((a, b) => a.name.localeCompare(b.name));
  for (const a of ordered) {
    const hub = parents.has(a.name) ? a : (visible.get(a.parent ?? "") ?? a);
    const system: System = result.get(hub.name) ?? {
      hub: hub.name,
      host: hub.network?.host ?? "",
      satellites: [],
      groups: [],
    };
    if (hub !== a) system.satellites.push(a.name);
    result.set(hub.name, system);
  }
  return result;
}
export function systems(agents: Agent[], groups: AgentGroup[], expanded: string | null) {
  const result = families(agents, groups);
  for (const group of groups) {
    if (group.id === expanded) continue;
    const anchor = result.get(group.anchor ?? "") ?? result.get(agents[0]!.name) ?? result.values().next().value!;
    anchor.groups.push(group.id);
  }
  return [...result.values()];
}

// Round-robin only the visible prefix. Keep the existing priority order
// inside each workspace and the rest available in the overflow picker.
export function interleave(agents: Agent[], limit: number) {
  if (agents.length <= limit) return agents;
  const hosts = Map.groupBy(agents, (a) => a.network?.host ?? "");
  if (hosts.size < 2) return agents;
  const picked = new Set<Agent>();
  for (let i = 0; i < limit && picked.size < agents.length; i++) {
    for (const queue of hosts.values()) {
      const a = queue[i];
      if (a) picked.add(a);
      if (picked.size === limit) return [...picked, ...agents.filter((a) => !picked.has(a))];
    }
  }
  return [...picked];
}

function recentContacts(roster: Agent[], context: OrbitContext) {
  const names = new Map(roster.map((a) => [a.id, a.name]));
  const contacts = [];
  for (const c of context.contacts ?? []) {
    if (!Number.isFinite(c.at) || context.now - c.at >= 86400000) continue;
    const from = names.get(c.sender),
      to = names.get(c.recipient);
    if (!from || !to || from === to) continue;
    contacts.push({ from, to, at: c.at, ...(c.delivery ? { delivery: c.delivery } : {}) });
  }
  return contacts.sort((a, b) => b.at - a.at);
}
function mail(roster: Agent[], edges: Edge[], context: OrbitContext) {
  const contacts = recentContacts(roster, context);
  // The journal observes recipient entries, not send attempts. A delayed
  // delivery must point the same way before and after a reload. Keep contacts
  // themselves in send order for the inspector.
  const routes = new Map(edges.filter((e) => e.kind === "message").map((e) => [JSON.stringify([e.from, e.to]), e]));
  for (const c of contacts) {
    const route = JSON.stringify([c.from, c.to]);
    const at = c.delivery?.at ?? c.at;
    const previous = routes.get(route);
    if (previous) previous.at = Math.max(previous.at ?? 0, at);
    else {
      const edge: Edge = { from: c.from, to: c.to, at, kind: "message" };
      routes.set(route, edge);
      edges.push(edge);
    }
  }
  return contacts;
}
// Use one star per shared, focused task rather than a quadratic clique.
// These are relationships, not events: opening a lens must not play old mail.
export function workspaceEdges(agents: Agent[], edges: Edge[], context: OrbitContext, roster = agents) {
  const local = agents.filter((a) => !a.network);
  const visible = new Map(local.map((a) => [a.id, a.name]));

  for (const task of context.tasks ?? []) {
    if (task.status === "closed" || task.status === "draft") continue;
    const members = task.participants.filter((p) => visible.has(p.id));
    const hub = members.find((p) => p.focused);
    if (!hub) continue;
    for (const p of members)
      if (p !== hub)
        edges.push({
          from: visible.get(hub.id)!,
          to: visible.get(p.id)!,
          kind: "task",
          task: `#${task.id} · ${task.title}`,
        });
  }
  return mail(roster, edges, context);
}
