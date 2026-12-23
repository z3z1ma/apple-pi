import type { Tiers } from "./attention.ts";
import type { HostState, TrajectoryInfo } from "./api.ts";
import { indexOf, needOf } from "./facts.ts";
import type { OwnerSnapshot } from "./owner-snapshots.tsx";

import { go, paths, type Place } from "./route.ts";

interface Candidate {
  t: TrajectoryInfo;
  rank: number;
  peer?: string;
}
function candidates(state: HostState, tiers: Tiers, current: string | undefined, peer?: string): Candidate[] {
  const { roster, order } = indexOf(state);
  return roster
    .map(({ t }) => t)
    .filter(
      (t) =>
        t.id !== current &&
        (tiers.unseen.get(t.name) ?? 0) > 0 &&
        !tiers.done.has(t.name) &&
        !tiers.snoozed.has(t.name),
    )
    .sort((a, b) => order.get(a.name)! - order.get(b.name)!)
    .map((t) => ({ t, rank: needOf(state, t), ...(peer && { peer }) }));
}
export function nextUnread(state: HostState, tiers: Tiers, place: Place, owners: ReadonlyMap<string, OwnerSnapshot>) {
  const name = place.view === "trajectory" ? place.name : undefined;
  const local = name ? indexOf(state).byName.get(name)?.id : undefined;
  const [machine, agent] = place.view === "network" ? place.address.split("/") : [];
  const choices = candidates(state, tiers, local);
  for (const [id, owner] of owners)
    if (owner.live) choices.push(...candidates(owner.state, owner.tiers, id === machine ? agent : undefined, id));
  return choices.sort((a, b) => a.rank - b.rank)[0];
}
export function visitUnread({ t, peer }: Candidate) {
  // Leave the cursor intact for the new-since divider. Only the visible record advances it.
  go(peer ? paths.remote(`${peer}/${t.id}`) : paths.trajectory(t.name));
}
