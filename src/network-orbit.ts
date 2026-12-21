import { automaticLeave } from "./core/leave.ts";
import { isSideThreadName } from "./core/trajectory-name.ts";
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
  // Compute membership on the owner's roster, including private delegates.
  // Only the small drawing records of actual satellites leave this host.
  const rows = store.trajectorySummaries().filter((t) => !isSideThreadName(t.name));
  const needs = store.network.orbitNeeds();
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
    node: { id: row.id, name: row.name, state: row.state, visibility: visible.get(row.id) ?? ("private" as const) },
    t: {
      ...row,
      started_by: row.detached ? null : row.started_by,
      addressed: !!row.addressed,
      interrupted: !!row.pending_interruption,
      held: !!row.held,
      select_wait: summaries.get(row.id) ?? null,
    },
    commands: byOwner.get(row.id) ?? [],
    parent: row.detached ? null : (row.parent ?? row.started_by),
    fork: !!row.parent,
    needs: Number(needs.has(row.id)),
  }));
}

function project(store: Store, scope: string, from: Peer, id: string, owned: boolean): NetworkOrbit | undefined {
  const all = eligible(store, scope, from, owned);
  const focus = all.find((a) => a.id === id);
  if (!focus || focus.node.visibility === "private") return;
  // Manual marks, snoozes and read receipts belong to individual browsers.
  // Apply automatic Leave here, without publishing any of those preferences.
  const now = Date.now();
  const terminals = store.network.orbitTerminalOwners();
  const available = all.filter(
    (a) =>
      a === focus || a.t.pinned || a.commands.length || a.needs || terminals.has(a.id) || !automaticLeave(a.t, 0, now),
  );
  const { candidates, ties } = orbit(available, focus, {
    now,
    tasks: store.taskSummaries(),
    contacts: store.network.orbitContacts(),
  });
  // The private tie map can contain task labels AND participants outside all.
  // Reconstruct solely from allowed candidates and a closed reason vocabulary.
  const satellites = candidates.slice(0, satelliteLimit).map(({ id, node }) => {
    const { rank } = ties.get(id)!;
    return { ...node, rank, reason: reasons[rank]! };
  });
  return { center: { ...focus.node, visibility: focus.node.visibility }, satellites };
}

export function networkOrbit(store: Store, scope: string, access: Access) {
  // Heartbeats only need a membership check. A projection is not a read grant:
  // recheck the center on every heartbeat. Satellite grants only affect navigation.
  const recent = new Map<string, { expires: number; center: string; ids: Set<string> }>();
  const key = (p: Peer, id: string) => JSON.stringify([p.id, p.owner, p.user, p.host, id]);
  function read(from: Peer, id: string) {
    if (!access.canRead(from, id)) return;
    const owned = access.owns(from);
    const view = project(store, scope, from, id, owned);
    if (view && !owned) {
      const k = key(from, id);
      recent.delete(k);
      if (recent.size >= 256) recent.delete(recent.keys().next().value!);
      recent.set(k, {
        center: id,
        expires: performance.now() + 60_000,
        ids: new Set(view.satellites.map((a) => a.id)),
      });
    }
    return view;
  }
  function visible(peer: Peer, center: string, agent: string) {
    if (!access.canRead(peer, center)) return false;
    if (agent === center) return true;
    if (access.owns(peer)) return access.canRead(peer, agent);
    // Pointing identifies a satellite already projected for this viewer.
    // Opening it as a new center still requires its own read grant.
    const view = recent.get(key(peer, center));
    return !!view && view.expires > performance.now() && view.ids.has(agent);
  }
  function reset(center: string) {
    for (const [k, view] of recent) if (view.center === center) recent.delete(k);
  }
  return { read, visible, reset };
}
