import type { Body, Field, Point } from "./orbital.ts";
import type { System } from "./workspace-map.ts";

type Box = Point & { w: number; h: number };
type Node<T> = { weight: number; item: T; aspect: number };
type Pose = Omit<Body, "agent">;
export type Track = Point & {
  rx: number;
  ry: number;
  hub: string;
  host: string;
  count: number;
  tilt: number;
  phase: number;
  speed: number;
  radius: number;
};

// A binary treemap gives each host a contiguous patch of sky, then each
// family its own patch. A plane wants more width than a lone star, so stack
// families sooner instead of squeezing their orbits into vertical columns.
function partition<T>(nodes: Node<T>[], box: Box, visit: (item: T, box: Box) => void) {
  if (!nodes.length) return;
  if (nodes.length === 1) return visit(nodes[0]!.item, box);
  const total = nodes.reduce((sum, n) => sum + n.weight, 0);
  let end = 1,
    first = nodes[0]!.weight;
  while (end < nodes.length && first + nodes[end]!.weight / 2 < total / 2) first += nodes[end++]!.weight;
  const left = { ...box },
    right = { ...box };
  const aspect = nodes.reduce((sum, n) => sum + n.weight * n.aspect, 0) / total;
  const [size, axis] = box.w > box.h * aspect ? (["w", "x"] as const) : (["h", "y"] as const);
  left[size] *= first / total;
  right[size] -= left[size];
  right[axis] += left[size];
  partition(nodes.slice(0, end), left, visit);
  partition(nodes.slice(end), right, visit);
}

function regions(systems: System[], field: Field, visit: (system: System, box: Box) => void) {
  const hosts = Map.groupBy(systems, (s) => s.host);
  const patches = [...hosts.keys()].sort().map((host) => {
    const item = hosts.get(host)!.map((s) => {
      const n = s.satellites.length + s.groups.length;
      return { item: s, weight: n ? 2 + Math.sqrt(n) * 1.8 : 1.25, aspect: n ? 1.82 : 1.1 };
    });
    return { item, aspect: 1.4, weight: item.reduce((sum, n) => sum + n.weight, 0) };
  });
  const top = Math.min(field.y * 0.18, 44);
  const inset = field.gutter;
  partition(patches, { x: inset, y: top, w: 2 * (field.x - inset), h: 2 * field.y - top }, (nodes, box) =>
    partition(nodes, box, visit),
  );
}

// Seed the plane from the whole name: generated names often share a prefix.
function bearing(name: string) {
  let seed = 17;
  for (let i = 0; i < name.length; i++) seed = Math.imul(seed ^ name.charCodeAt(i), 16777619);
  return ((seed >>> 0) / 4294967296) * 2 * Math.PI;
}

function path(system: System, box: Box, field: Field, focus: string, alone: boolean, wide: boolean): Track {
  const { host, hub } = system;
  const count = system.satellites.length + system.groups.length;
  const { w, h } = box;
  const phase = bearing(hub);
  const tilt = -0.23 + 0.105 * Math.cos(phase);
  // Project a circle orthographically, then roll the camera. Fit the rotated
  // silhouette, not its unrotated bounds, reserving space for the front row.
  const pitch = (wide ? 0.6 : 0.46) + 0.06 * Math.sin(phase);
  const height = Math.hypot(Math.sin(tilt), pitch * Math.cos(tilt));
  const rx = Math.min(w * 0.406, (h * 0.355) / height);
  const ry = rx * pitch;
  const scatter = alone ? 0 : count ? 0.036 : 0.17;
  const limit = count ? ry * (wide ? 0.31 : 0.5) : Math.min(w, h) * 0.225;
  return {
    hub,
    host,
    count,
    phase,
    tilt,
    rx,
    ry,
    speed: 0.15 + 0.03 * Math.cos(phase),
    radius: Math.min(hub === focus ? field.radius : field.gem * (count ? 1.85 : 1.25), limit),
    x: box.x + w * (0.5 + scatter * Math.sin(phase)),
    y: box.y + h * (0.47 + scatter * Math.cos(phase)),
  };
}

function seat(track: Track, index: number, clock: number, gem: number): Pose {
  const { rx, ry, tilt, count, phase, speed } = track;
  const a = phase + (Math.PI * 2 * index) / count + clock * speed;
  // Ease through the broad faces, faster around the compressed tips. This
  // approximates equal projected arc spacing without any per-frame solver.
  const angle = a + 0.17 * Math.sin(2 * a);
  const z = Math.sin(angle);
  const u = rx * Math.cos(angle),
    v = ry * z;
  const radius = Math.min(gem, ry * 0.26, (rx * 1.47) / count) * (1 + z * 0.23);
  return {
    x: track.x + u * Math.cos(tilt) - v * Math.sin(tilt),
    y: track.y + u * Math.sin(tilt) + v * Math.cos(tilt),
    z,
    alpha: 0.85 + 0.15 * z,
    radius,
  };
}

// In the wide lens spread each family into a field rather than packing all
// its delegates onto the same line. The vacant center reserves the parent's
// corona and caption. Absolute radius within the field is not a ranking.
function star(track: Track, index: number, clock: number, gem: number): Pose {
  const { rx, ry, tilt, count, phase, speed } = track;
  const angle = phase + 2.399963229728653 * index + clock * speed * 0.54;
  const d = Math.sqrt(0.26 + (0.74 * (index + 1)) / count);
  const z = d * Math.sin(angle);
  const u = rx * d * Math.cos(angle),
    v = ry * z;
  return {
    x: track.x + u * Math.cos(tilt) - v * Math.sin(tilt),
    y: track.y + u * Math.sin(tilt) + v * Math.cos(tilt),
    radius: Math.min(gem, ry * 0.22, (ry * 0.51) / Math.sqrt(count)) * (1 + z * 0.18),
    z,
    alpha: 0.88 + 0.12 * z,
  };
}

// An alphabetical insert should not fling the entire field through the hub.
// Keep surviving seats and fill gaps with arrivals, then displaced tail seats.
export function retainSeats(names: string[], prior: string[]) {
  const remaining = new Set(names);
  const slots = prior.slice(0, remaining.size).map((name) => (remaining.delete(name) ? name : undefined));
  const free = [...remaining];
  let next = 0;
  return names.map((_, i) => slots[i] ?? free[next++]!);
}

export function arrange(systems: System[], previous: System[]) {
  const old = new Map(previous.map((s) => [s.hub, s.satellites]));
  return systems.map((s) => {
    const prior = old.get(s.hub);
    return prior ? { ...s, satellites: retainSeats(s.satellites, prior) } : s;
  });
}

export function atlas(systems: System[], field: Field, clock: number, focus: string, wide = false) {
  const place = wide ? star : seat;
  const poses = new Map<string, Pose>(),
    groups = new Map<string, Pose>();
  const tracks: Track[] = [];
  regions(systems, field, (s, box) => {
    const track = path(s, box, field, focus, systems.length === 1, wide);
    tracks.push(track);
    const { x, y, radius } = track;
    poses.set(s.hub, { x, y, radius, z: 0, alpha: 1 });
    s.satellites.forEach((name, i) => poses.set(name, place(track, i, clock, field.gem)));
    s.groups.forEach((id, i) => groups.set(id, place(track, i + s.satellites.length, clock, field.gem)));
  });
  return { poses, groups, tracks };
}
