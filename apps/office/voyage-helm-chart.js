import { MathUtils } from "./graphics.js";
import { pier, breakwater } from "./harbor-plan.js";
import { reefs } from "./ocean-reef.js";
import { islands, berth, bounds, banks } from "./voyage-plan.js";

const { clamp } = MathUtils;
const { minX, maxX, minZ, maxZ } = bounds;
export function range(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

// Four metres enclose the entire hull at every heading. Also enclose
// the piles, rock aprons and pier lights, not just the visible deck.
const hazards = [
  ...islands,
  ...reefs.map(([x, z, w]) => ({ x, z, r: w * 1.3 })),
  // The two outer skerries nearly touch. Keep their tiny intervening
  // pocket out of the navigable channel even when the tide is high.
  { x: 59, z: 101, r: 4 },
  ...[...pier, ...breakwater].map(([a, b, c, d]) => ({
    x: (a + b) / 2,
    z: (c + d) / 2,
    r: Math.hypot(b - a, d - c) / 2 + 1,
  })),
];
function blocked(x, z, margin) {
  for (const h of hazards) if ((x - h.x) ** 2 + (z - h.z) ** 2 < (h.r + margin) ** 2) return true;
  return false;
}
// Glancing blows shed the component of motion into the obstacle.
export function move(b, dt) {
  const dx = -Math.sin(b.yaw) * b.speed * dt,
    dz = -Math.cos(b.yaw) * b.speed * dt;
  let x = clamp(b.x + dx, minX, maxX),
    z = clamp(b.z + dz, minZ, maxZ);
  let clear = x === b.x + dx && z === b.z + dz;
  for (const h of hazards) {
    const u = x - h.x,
      v = z - h.z,
      d2 = u * u + v * v;
    if (d2 >= (h.r + 4) ** 2) continue;
    const k = (h.r + 4.001) / Math.sqrt(d2);
    x = h.x + u * k;
    z = h.z + v * k;
    clear = false;
  }
  if (!clear) {
    if (x < minX || x > maxX || z < minZ || z > maxZ || blocked(x, z, 4)) {
      b.speed = 0;
      return false;
    }
    b.speed *= clamp(((x - b.x) * dx + (z - b.z) * dz) / (dx * dx + dz * dz), 0, 1);
  }
  b.x = x;
  b.z = z;
  return clear;
}

// Stay clear of the whale's surfacing circle and leave the calf in view.
// Sweep to either side of the approach if the bank lies near land.
function watching(start, bank) {
  const bearing = Math.atan2(start.z - bank.z, start.x - bank.x);
  for (let i = 0; i < 24; i++) {
    const a = bearing + (Math.ceil(i / 2) * (i % 2 ? 1 : -1) * Math.PI) / 12;
    const x = bank.x + 42 * Math.cos(a),
      z = bank.z + 42 * Math.sin(a);
    if (!blocked(x, z, 17)) return { x, z };
  }
  return bank;
}

// A plotted island means an anchorage on the approach side, not its summit.
function anchorage(start, target) {
  if (range(target, berth) < 5) return { x: berth.x, z: berth.z + 5 };
  const bank = banks.find((h) => h.x === target.x && h.z === target.z);
  if (bank) return watching(start, bank);
  const p = { x: clamp(target.x, minX + 10, maxX - 10), z: clamp(target.z, minZ + 26, maxZ - 10) };
  for (const h of islands) {
    const d = range(h, p);
    if (d >= h.r + 17) continue;
    const from = d <= h.r ? start : p;
    const scale = (h.r + 19) / range(from, h);
    p.x = h.x + (from.x - h.x) * scale;
    p.z = h.z + (from.z - h.z) * scale;
  }
  return p;
}

// A few offings around each island and open-water turning points allow
// the route to beat to windward without prescribing a lane or an itinerary.
function marks() {
  const list = [{ x: berth.x, z: berth.z + 24 }];
  for (const h of islands) {
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      list.push({ x: h.x + (h.r + 18) * Math.cos(a), z: h.z + (h.r + 18) * Math.sin(a) });
    }
  }
  for (let i = 0; i <= 6; i++) {
    const x = minX + 10 + ((maxX - minX - 20) * i) / 6;
    for (let j = 0; j <= 5; j++) list.push({ x, z: minZ + 30 + ((maxZ - minZ - 40) * j) / 5 });
  }
  return list.filter(({ x, z }) => !blocked(x, z, 16));
}
const turningPoints = marks();

// Prevailing westerly. Leave a margin for gusts and for rounding a mark
// under way. A boat already inside that margin may always sail back out.
function leg(a, b, minLength = 8) {
  const dx = b.x - a.x,
    dz = b.z - a.z;
  if (Math.abs(dz) < -1.15 * dx) return Infinity;
  const l2 = dx * dx + dz * dz;
  if (l2 < minLength ** 2) return Infinity;
  for (const h of hazards) {
    const x = h.x - a.x,
      z = h.z - a.z;
    const t = clamp((x * dx + z * dz) / l2, 0, 1);
    if (t === 0 || t === 1) continue;
    const d2 = (x - t * dx) ** 2 + (z - t * dz) ** 2;
    if (d2 >= (h.r + 11) ** 2) continue;
    const margin = (Math.min(range(h, a), range(h, b)) + h.r + 4) / 2;
    if (d2 < margin ** 2) return Infinity;
  }
  return Math.sqrt(l2) + 15;
}

function closest(cost) {
  let best = -1,
    low = Infinity;
  for (let i = 0; i < cost.length; i++) {
    if (cost[i] < 0 || cost[i] >= low) continue;
    best = i;
    low = cost[i];
  }
  return best;
}

function tacks(a, b) {
  const points = [];
  for (const slope of [-1.32, 1.32]) {
    const x = (a.x + b.x + (a.z - b.z) / slope) / 2;
    const z = (a.z + b.z + (a.x - b.x) * slope) / 2;
    if (x > minX + 8 && x < maxX - 8 && z > minZ + 24 && z < maxZ - 8 && !blocked(x, z, 15)) points.push({ x, z });
  }
  return points;
}

export function passage(start, target) {
  const goal = anchorage(start, target);
  if (range(start, goal) < 4.5 || Number.isFinite(leg(start, goal, 0))) return [goal];
  // Dijkstra on directed lines of sight; charge per turn so that long,
  // uninterrupted tacks win over zigzagging between neighbouring marks.
  const points = [goal, start, ...turningPoints, ...tacks(start, goal)];
  const cost = points.map(() => Infinity),
    previous = [];
  cost[1] = 0;
  for (let i = 1; i > 0; i = closest(cost)) {
    const spent = cost[i];
    cost[i] = -1;
    for (let j = 0; j < points.length; j++) {
      if (cost[j] <= spent) continue;
      const price = spent + leg(points[i], points[j]);
      if (price >= cost[j]) continue;
      cost[j] = price;
      previous[j] = i;
    }
  }
  const path = [];
  for (let i = 0; i !== 1 && i !== undefined; i = previous[i]) path.push(points[i]);
  return path.reverse();
}
