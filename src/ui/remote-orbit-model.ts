import { readable, type NetworkPeer } from "../core/network.ts";
import type { NetworkOrbit } from "../core/network-orbit.ts";
import { population } from "./nucleus/grouping.ts";
import type { Scene } from "./nucleus/model-data.ts";
import { projectedAgent } from "./nucleus/projected-agent.ts";

// Neither a directory listing nor a name in a local workspace establishes a
// relationship. Orbit decides who appears. Both Orbit and the latest directory
// must agree before we offer navigation to that agent's own content.
export function sharedScene(
  host: NetworkPeer,
  system: NetworkOrbit,
  selected: string | null,
): Scene & { openable: Set<string> } {
  const { satellites } = system;
  const listed = new Set(host.agents.filter((a) => readable(a.visibility)).map((a) => a.id));
  const openable = new Set([system.center.id]);
  for (const a of satellites) if (readable(a.visibility) && listed.has(a.id)) openable.add(a.id);
  const project = (a: Parameters<typeof projectedAgent>[0]) => projectedAgent(a, `${host.id}/${a.id}`);
  const focus = project(system.center);
  const others = satellites.map(project);
  const all = [focus, ...others];
  const ties = new Map(satellites.map(({ id, rank, reason }) => [id, { rank, reason }]));
  // The finder includes the overflow cluster. Give a picked agent a seat.
  const ranked = others.sort((a, b) => Number(b.id === selected) - Number(a.id === selected));
  return {
    openable,
    focus,
    all,
    ties,
    ...population(all, focus, "orbit", ranked, new Set(), [], null),
    events: [],
    edges: [],
  };
}
