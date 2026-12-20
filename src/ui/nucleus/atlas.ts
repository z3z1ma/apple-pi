import type { Body, Field, Point } from "./orbital.ts";
import type { System } from "./workspace-map.ts";

type Box = Point & { w: number; h: number };
type Node<T> = { weight: number; item: T };
type Pose = Omit<Body, "agent">;
export type Track = Point & { rx: number; ry: number; hub: string; host: string; count: number };

// A binary treemap gives each host a contiguous patch of sky, then each
// family its own patch. Split along the long axis so a phone gets a portrait
// composition rather than a squashed desktop map. No simulation or jitter.
function partition<T>(nodes: Node<T>[], box: Box, visit: (item: T, box: Box) => void) {
  if (nodes.length === 1) return visit(nodes[0]!.item, box);
  const total = nodes.reduce((sum, n) => sum + n.weight, 0);
  let end = 1,
    first = nodes[0]!.weight;
  while (end < nodes.length && first + nodes[end]!.weight / 2 < total / 2) first += nodes[end++]!.weight;
  const left = { ...box },
    right = { ...box };
  const [size, axis] = box.w > box.h * 1.16 ? (["w", "x"] as const) : (["h", "y"] as const);
  left[size] *= first / total;
  right[size] -= left[size];
  right[axis] += left[size];
  partition(nodes.slice(0, end), left, visit);
  partition(nodes.slice(end), right, visit);
}

function regions(systems: System[], field: Field, visit: (system: System, box: Box) => void) {
  const hosts = Map.groupBy(systems, (s) => s.host);
  const patches = [...hosts.keys()].sort().map((host) => {
    const item = hosts
      .get(host)!
      .map((s) => ({ item: s, weight: 2 + Math.sqrt(s.satellites.length + s.groups.length) * 1.6 }));
    return { item, weight: item.reduce((sum, n) => sum + n.weight, 0) };
  });
  const top = Math.min(field.y * 0.18, 44);
  partition(patches, { x: 0, y: top, w: 2 * field.x, h: 2 * field.y - top }, (nodes, box) =>
    partition(nodes, box, visit),
  );
}

function path(system: System, box: Box): Track {
  const { host, hub } = system;
  const count = system.satellites.length + system.groups.length;
  const { w, h } = box;
  const r = count ? 0.367 : 0.252;
  const phase = hub.charCodeAt(0) * 0.51 + hub.length;
  return {
    hub,
    host,
    count,
    x: box.x + w * (0.5 + 0.036 * Math.sin(phase)),
    y: box.y + h * (0.49 + 0.036 * Math.cos(phase)),
    rx: Math.min(w, h * 1.85) * r,
    ry: Math.min(h, w * 1.4) * r,
  };
}

function seat(track: Track, index: number, clock: number, gem: number): Pose {
  const { rx, ry, hub, count } = track;
  const angle = hub.length * 1.47 + (2 * Math.PI * index) / count + clock * (hub.charCodeAt(0) % 2 ? 0.18 : -0.15);
  const z = Math.sin(angle);
  const radius = Math.min(gem, Math.min(rx, ry) * Math.min(0.21, 2.55 / count));
  return { x: track.x + rx * Math.cos(angle), y: track.y + ry * z, z, alpha: 0.91 + 0.09 * z, radius };
}

export function atlas(systems: System[], field: Field, clock: number, focus: string) {
  const poses = new Map<string, Pose>(),
    groups = new Map<string, Pose>();
  const tracks: Track[] = [];
  regions(systems, field, (s, box) => {
    const track = path(s, box);
    tracks.push(track);
    const { x, y, rx, ry } = track;
    const radius = Math.min(s.hub === focus ? field.radius : field.gem * 1.75, Math.min(rx, ry) * 0.41);
    poses.set(s.hub, { x, y, radius, z: 0, alpha: 1 });
    s.satellites.forEach((name, i) => poses.set(name, seat(track, i, clock, field.gem)));
    s.groups.forEach((id, i) => groups.set(id, seat(track, i + s.satellites.length, clock, field.gem)));
  });
  return { poses, groups, tracks };
}
