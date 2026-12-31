import { harborGate } from "./littoral.js";
import { walks, mountainBounds } from "./highland.js";
// Carry the bearing around the Atelier and up through the switchbacks,
// not straight at a summit on the other side of a cliff.
const gate = { x: 0, z: mountainBounds.south };
const gates = [gate, harborGate];
function outside(q) {
  if (q.z < gate.z) return gate;
  if (q.z > harborGate.z) return harborGate;
}
function nearGate(q) {
  return outside(q) || gates.some((g) => Math.abs(q.z - g.z) <= 2 && Math.abs(q.x) < 3);
}
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
function bearing(a, b, remaining = 0) {
  return { dx: b.x - a.x, dz: b.z - a.z, distance: distance(a, b) + remaining };
}
// Prefer the broad trading street to slipping between the market stalls,
// and the east alley to skimming the ponds on a gate-to-gate crossing.
// Always check each leg against the actual buildings and furniture.
function avenue(a, b, clear) {
  if (clear(a, b)) return [a, b];
  let bend;
  if (Math.min(a.z, b.z) >= harborGate.z) {
    bend = [
      { x: a.x, z: 72 },
      { x: b.x, z: 72 },
    ];
  } else if (Math.min(a.z, b.z) < -30 && Math.max(a.z, b.z) > 30) {
    bend = [
      { x: 12, z: 28 * Math.sign(a.z) },
      { x: 12, z: 28 * Math.sign(b.z) },
    ];
  } else return;
  const lane = [a, ...bend, b];
  if (lane.every((p, i) => !i || clear(lane[i - 1], p))) return lane;
}
function trail(path, clear, a, b) {
  const across = gates.find((g) => (a.z - g.z) * (b.z - g.z) < 0);
  if (across) {
    const first = trail(path, clear, a, across),
      second = trail(path, clear, across, b);
    return first.length > 1 && second.length > 1 ? [...first, ...second.slice(1)] : [];
  }
  const lane = avenue(a, b, clear);
  if (lane) return lane;
  // Pathfinding expands from the destination. Search from the mountain
  // end so a descent doesn't flood the campus grid before finding the gate.
  if (a.z >= b.z) return [a, ...path(a, b)];
  return [b, ...path(b, a)].reverse();
}
// Route smoothing cuts the inside of a turn very close. Give a walker
// following an eight-way arrow more room by aiming at the paving instead.
const stones = walks.flat().map(([x, , z]) => ({ x, z }));
function center(route, clear) {
  for (let i = 1; i < route.length - 1; i++) {
    const p = route[i];
    let d = 3.5;
    let target = p;
    for (const stone of stones) {
      const gap = distance(p, stone);
      if (gap < d) {
        d = gap;
        target = stone;
      }
    }
    if (clear(route[i - 1], target) && clear(target, route[i + 1])) route[i] = target;
  }
  return route;
}
function nearestLeg(p, route) {
  let best = 2.5,
    nearest;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1],
      b = route[i],
      x = b.x - a.x,
      z = b.z - a.z;
    const dot = (p.x - a.x) * x + (p.z - a.z) * z;
    const t = Math.max(0, Math.min(1, dot / (x * x + z * z)));
    const d = Math.hypot(a.x + t * x - p.x, a.z + t * z - p.z);
    if (d < best) {
      best = d;
      nearest = { i, along: t * distance(a, b) };
    }
  }
  return nearest;
}
// A compass with eight headings can miss distant corners by metres. Aim
// a stride ahead along the route, correcting drift before a rail or post.
function aim(route, leg, p, extra) {
  let advance = leg.along + 1;
  for (let i = leg.i; i < route.length; i++) {
    const a = route[i - 1],
      b = route[i],
      length = distance(a, b);
    if (advance >= length) {
      advance -= length;
      continue;
    }
    const t = advance / length;
    for (let j = i + 1; j < route.length; j++) extra += distance(route[j - 1], route[j]);
    return bearing(p, { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }, extra + length - advance);
  }
  return bearing(p, route.at(-1), extra);
}
export function trailCompass(path, clear) {
  let route = [],
    last,
    origin;
  function locate(a, b) {
    const same = last && distance(last, b) < 0.25;
    if (same) {
      const leg = nearestLeg(a, route);
      if (leg || distance(origin, a) < 1) return leg;
    }
    origin = { x: a.x, z: a.z };
    last = { x: b.x, z: b.z };
    route = center(trail(path, clear, origin, last), clear);
    return nearestLeg(a, route);
  }
  return (p, to, moving) => {
    // A moving person in town shouldn't trigger a search on every step.
    // Descend to the gate, then use a live bearing as on the rest of campus.
    if (moving && !outside(p)) return bearing(p, to);
    if (!nearGate(to) && !nearGate(p) && (!last || distance(last, to) > 0.25)) return bearing(p, to);
    const b = moving ? outside(p) : to;
    const leg = locate(p, b);
    return leg ? aim(route, leg, p, distance(b, to)) : bearing(p, to);
  };
}
