import { blocks, radius } from "./bell-plan.js";

const shoulder = 0.3;
const edge = radius - shoulder;
const gap = 0.00001;
export const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// Clip the proposed endpoint first. The plaza is convex, so every point
// along the resulting segment (including its first contact) is on land.
function inland(x, z) {
  const s = edge / Math.max(edge, Math.hypot(x, z));
  return { x: x * s, z: z * s };
}

// Unlike a shoulder sliding along the rail, a far tap should stop on
// the sightline, not walk sideways in search of the nearest railing.
export function sightline(p, q) {
  if (Math.hypot(q.x, q.z) <= edge) return advance(p, q.x, q.z, false);
  const length = distance(p, q);
  const dx = (q.x - p.x) / length,
    dz = (q.z - p.z) / length;
  const normal = dx * p.x + dz * p.z;
  const reach = Math.sqrt(Math.max(0, normal * normal + edge * edge - p.x * p.x - p.z * p.z)) - normal;
  return advance(p, p.x + reach * dx, p.z + reach * dz, false);
}

// Segment / slab overlap. The same clearance is used for individual
// footfalls, click targets, and the long sight lines between corners.
function enters(center, half, delta) {
  return delta ? (center - Math.sign(delta) * half) / delta : -Infinity;
}
function contact(a, b) {
  let t = 1,
    vertical = false;
  const dx = b.x - a.x,
    dz = b.z - a.z;
  for (const block of blocks) {
    const x = block.x - a.x,
      z = block.z - a.z,
      w = block.w * 0.5 + shoulder,
      d = block.d * 0.5 + shoulder;
    if (Math.abs(x) >= w + Math.abs(dx) || Math.abs(z) >= d + Math.abs(dz)) continue;
    const tx = enters(x, w, dx);
    const tz = enters(z, d, dz);
    const entry = Math.max(tx, tz);
    if (entry < 0 || entry >= t) continue;
    if (-enters(x, w, -dx) <= entry) continue;
    if (-enters(z, d, -dz) <= entry) continue;
    t = entry;
    vertical = tx > tz;
  }
  return { t, vertical };
}

export function advance(a, x, z, slide = true) {
  const b = inland(x, z);
  const { t, vertical } = contact(a, b);
  if (t === 1) return b;
  const step = Math.max(0, t - gap / distance(a, b));
  const p = { x: a.x + (b.x - a.x) * step, z: a.z + (b.z - a.z) * step };
  if (!slide) return p;
  return advance(p, vertical ? p.x : b.x, vertical ? b.z : p.z, false);
}

function clear(p) {
  if (Math.hypot(p.x, p.z) > edge) return false;
  return !blocks.some((b) => Math.abs(p.x - b.x) < b.w / 2 + shoulder && Math.abs(p.z - b.z) < b.d / 2 + shoulder);
}
function corners() {
  const points = [];
  for (const { x, z, w, d } of blocks) {
    for (const i of [-1, 1])
      for (const j of [-1, 1]) {
        const q = { x: x + i * (w / 2 + shoulder + gap), z: z + j * (d / 2 + shoulder + gap) };
        points.push(q);
      }
  }
  return points.filter(clear);
}

function closest(a, goal, remaining) {
  let best = null;
  for (const q of remaining) {
    const cost = a.cost + distance(a, q);
    if (cost < (q.cost ?? Infinity) && contact(a, q).t === 1) {
      q.cost = cost;
      q.score = cost + distance(q, goal);
      q.previous = a;
    }
    if (q.score < (best?.score ?? Infinity)) best = q;
  }
  return best;
}

// On a circular plaza with rectangular solids the only necessary turns
// are exposed building corners. Search only when the direct path is blocked.
export function directions(start, end) {
  if (!clear(end)) return [];
  if (contact(start, end).t === 1) return [end];
  const goal = { ...end };
  const remaining = new Set([...corners(), goal]);
  let current = { ...start, cost: 0 };
  while (current && current !== goal) {
    remaining.delete(current);
    current = closest(current, goal, remaining);
  }
  const result = [];
  for (let p = goal; p.previous; p = p.previous) result.unshift({ x: p.x, z: p.z });
  return result;
}
