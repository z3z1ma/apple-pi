import { coast, shoreOutline, shoreline, ground } from "./shore-plan.js";
import { pier, breakwater } from "./harbor-plan.js";
import { clearance, foot, incline, ridgeClip, ridgeY } from "./garden-ridge.js";

const decks = [...pier, ...breakwater];
const [west, entry] = shoreOutline[0],
  east = shoreline.at(-1)[0];
export const harborGate = { x: 0, z: entry };
export const south = Math.ceil(Math.max(...decks.map(([, , , z]) => z)));
export function onShore(x, z) {
  if (x < west || x > east || z > south) return false;
  return z <= coast(x) || decks.some(([a, b, c, d]) => x >= a && x <= b && z >= c && z <= d);
}

// Splice the widened heads of the piers directly into the waterline.
// A zero-height edge catches a swept foot, but lets the camera look back
// from over the water. There is no invisible step across a pier mouth.
function head([[a, b, z, t], [c, d, , u]]) {
  return [
    [a, z],
    [a, t],
    [c, t],
    [c, u],
    [d, u],
    [d, t],
    [b, t],
    [b, z],
  ];
}
export function seawall(block, left, right) {
  const edge = [
    [left, entry],
    [-4, entry],
  ];
  const outline = [
    [4, entry],
    [right, entry],
  ];
  const bank = shoreOutline.slice(0, -1);
  for (const dock of [pier, breakwater]) {
    bank.splice(
      bank.findIndex(([x]) => x > dock[0][0]),
      0,
      ...head(dock),
    );
  }
  for (const line of [edge, outline, bank]) {
    for (let i = 1; i < line.length; i++) {
      const [a, b] = line[i - 1],
        [x, z] = line[i];
      block((x + a) / 2, (z + b) / 2, Math.hypot(x - a, z - b), 0, Math.atan2(b - z, x - a), 0);
    }
  }
}

// On the seaward side of the orchard the ridge tapers in both axes.
// Bound the rate at which the boom closes the gap, then only advance
// by that much. This also handles a boom crossing back into the orchard.
export function orchardClip(p, d, t) {
  if (Math.max(p.z, p.z + d.z * t) <= entry) return ridgeClip(p, d, t);
  if (Math.max(p.x, p.x + d.x * t) <= foot) return t;
  const rate = Math.abs(d.x) * incline + (Math.abs(d.z) * ridgeY) / 8 - d.y;
  if (rate <= 0) return t;
  let u = 0;
  for (let i = 0; i < 24 && u < t; i++) {
    const gap = p.y + d.y * u - ground(p.x + d.x * u, p.z + d.z * u) - clearance;
    if (gap < 0.0001) return u;
    u += gap / rate;
  }
  return Math.min(u, t);
}
