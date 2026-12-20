import type { Peer } from "./core/network.ts";
import { reasons, satelliteLimit, type NetworkOrbit, type OrbitNode } from "./core/network-orbit.ts";
import { orbit } from "./core/orbit.ts";
import type { Store } from "./store.ts";

interface Access {
  owns(peer: Peer): boolean;
  canRead(peer: Peer, id: string): boolean;
}

function eligible(store: Store, scope: string, peer: Peer, owned: boolean) {
  const visible = new Map<string, OrbitNode["visibility"]>();
  for (const { id, visibility } of store.network.agents(scope, owned, peer, true)) {
    if (owned) visible.set(id, "write");
    else if (visibility === "read" || visibility === "write") visible.set(id, visibility);
  }
  // Remove hidden intermediaries before following delegation chains. Only use
  // visible identities when resolving a wait; no private roster goes on the wire.
  const rows = store.trajectorySummaries().filter((t) => visible.has(t.id));
  const names = new Map(rows.map((t) => [t.id, t.name]));
  const commands = store.network.commandOwners().filter((c) => names.has(c.trajectory_id));
  const byOwner = Map.groupBy(commands, (c) => c.trajectory_id);
  const { summaries } = store.selectSummaries(
    rows.flatMap((t) => t.wait ?? []),
    names,
    new Map(commands.map((c) => [c.id, names.get(c.trajectory_id)!])),
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    node: { id: row.id, name: row.name, state: row.state, visibility: visible.get(row.id)! },
    t: { ...row, addressed: !!row.addressed, select_wait: summaries.get(row.id) ?? null },
    commands: byOwner.get(row.id) ?? [],
    parent: row.lifted ? null : (row.parent ?? row.started_by),
    fork: !!row.parent,
    // Private human attention must not affect the order or add a delegate.
    needs: 0,
  }));
}

function project(store: Store, scope: string, from: Peer, id: string, owned: boolean): NetworkOrbit | undefined {
  const all = eligible(store, scope, from, owned);
  const focus = all.find((a) => a.id === id);
  if (!focus) return;
  const { candidates, ties } = orbit(all, focus, {
    now: Date.now(),
    tasks: store.taskSummaries(),
    contacts: store.network.orbitContacts(),
  });
  // The private tie map can contain task labels AND participants outside all.
  // Reconstruct solely from allowed candidates and a closed reason vocabulary.
  const satellites = candidates.slice(0, satelliteLimit).map(({ id, node }) => {
    const { rank } = ties.get(id)!;
    return { ...node, rank, reason: reasons[rank]! };
  });
  return { center: focus.node, satellites };
}

export function networkOrbit(store: Store, scope: string, access: Access) {
  // Heartbeats only need a membership check. A projection is not a read grant:
  // reauthorize both ends on every check, and discard all sets on a rule change.
  const recent = new Map<string, { expires: number; ids: Set<string> }>();
  const key = (p: Peer, id: string) => JSON.stringify([p.id, p.owner, p.user, p.host, id]);
  function read(from: Peer, id: string) {
    if (!access.canRead(from, id)) return;
    const owned = access.owns(from);
    const view = project(store, scope, from, id, owned);
    if (view && !owned) {
      const k = key(from, id);
      recent.delete(k);
      if (recent.size >= 256) recent.delete(recent.keys().next().value!);
      recent.set(k, { expires: performance.now() + 60_000, ids: new Set(view.satellites.map((a) => a.id)) });
    }
    return view;
  }
  function visible(peer: Peer, center: string, agent: string) {
    if (!access.canRead(peer, center)) return false;
    if (agent === center) return true;
    if (!access.canRead(peer, agent)) return false;
    if (access.owns(peer)) return true;
    const view = recent.get(key(peer, center));
    return !!view && view.expires > performance.now() && view.ids.has(agent);
  }
  return { read, visible, reset: () => recent.clear() };
}
