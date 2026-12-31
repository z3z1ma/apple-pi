import { climbs } from "./mountain-plan.js";
import { ridge } from "./garden-ridge.js";
import * as T from "./graphics.js";

const { lerp, smoothstep, clamp } = T.MathUtils;
export const walks = climbs.map((points) => {
  const curve = new T.CatmullRomCurve3(points.map(([x, y, z]) => new T.Vector3(x, y, z)));
  return curve.getSpacedPoints(Math.ceil(curve.getLength() * 2)).map((p) => p.toArray());
});

// Stamp a broad bench along each switchback. Blending neighbouring
// samples instead of taking the nearest height rounds off the hairpins.
export const mountainBounds = { west: -44, east: 49, north: -130, south: -38 };
const { west, east, north, south } = mountainBounds;
const stride = east - west + 1;
const index = (x, z) => (z - north) * stride + x - west;
const relief = new Float32Array(stride * (south - north + 1));
const margin = new Float32Array(relief.length);
function stamp(distance, total, weights, [u, v, w]) {
  for (let z = Math.max(north, Math.ceil(w - 7)); z <= Math.min(south, w + 7); z++) {
    for (let x = Math.max(west, Math.ceil(u - 7)); x <= Math.min(east, u + 7); x++) {
      const i = index(x, z);
      const d2 = (x - u) ** 2 + (z - w) ** 2;
      const weight = Math.exp(-d2 / 3.8);
      distance[i] = Math.min(distance[i], Math.sqrt(d2));
      total[i] += weight * v;
      weights[i] += weight;
    }
  }
}
function hillside(x, z) {
  const depth = south - z;
  const spurs =
    3 * Math.sin(x * 0.23 + z * 0.12) + 2.2 * Math.cos(x * 0.47 - z * 0.29) + 1.6 * Math.sin(z * 0.54 + x * 0.1);
  const crest = depth * 0.36 + spurs * smoothstep(depth, 0, 14);
  const edge = Math.min(x - west, east - x, z - north);
  return Math.max(ridge(x), lerp(Math.min(18, crest), crest, smoothstep(edge, 0, 25)));
}
function falls(x, z, y) {
  const u = Math.abs(x);
  if (z >= -76 && z <= -62 && u <= 10) return 4.7;
  const lip = Math.max(u - 10, -80 - z);
  if (z <= -77) return lerp(25.9, y, smoothstep(lip, 0, 3));
  return y;
}
function vertex(x, z, d, trail) {
  const tea = Math.max(Math.abs(x + 24) - 9, Math.abs(z + 86.5) - 7.5);
  const peak = Math.max(Math.abs(x - 24) - 8, Math.abs(z + 108) - 8);
  const i = index(x, z);
  const bench = lerp(trail, hillside(x, z), smoothstep(d, 3.6, 7));
  const garden = lerp(15, bench, smoothstep(tea, 0, Math.min(6, d + 1.5)));
  const summit = lerp(30, garden, smoothstep(peak, 0, Math.min(6, d + 1.5)));
  relief[i] = z === south ? ridge(x) : falls(x, z, summit);
  // Signed room to walk: union the two terraces and trail benches,
  // then cut out the pool and waterfall. Positive is inside.
  const shore = Math.max(Math.abs(x) - 10.85, -80.5 - z, z + 61.4);
  margin[i] = Math.min(shore, Math.max(2.76 - d, -tea, -peak));
}
function survey() {
  const distance = new Float32Array(relief.length).fill(10);
  const total = new Float64Array(relief.length),
    weights = new Float64Array(relief.length);
  for (const path of walks) for (const p of path) stamp(distance, total, weights, p);
  for (let z = north; z <= south; z++) {
    for (let x = west; x <= east; x++) {
      const i = index(x, z);
      vertex(x, z, distance[i], total[i] / (weights[i] || 1));
    }
  }
}
survey();

// Sample the same two triangles the renderer draws. Their common edge
// runs from (x,z) to (x+1,z+1), not between the other two corners.
function sample(field, x, z) {
  const u = Math.min(east - 1, Math.floor(x)),
    w = Math.min(south - 1, Math.floor(z));
  const i = index(u, w);
  const a = x - u,
    b = z - w;
  const mid = field[i + (a > b ? 1 : stride)];
  return field[i] * (1 - Math.max(a, b)) + mid * Math.abs(a - b) + field[i + stride + 1] * Math.min(a, b);
}
export function altitude(x, z) {
  return sample(relief, clamp(x, west, east), clamp(z, north, south));
}

export function onMountain(x, z) {
  return x >= west && x <= east && z >= north && sample(margin, x, z) >= 0;
}

// A swept line changes triangle only at an integer x, z, or x-z.
// Between crossings both ground height and trail clearance are linear:
// find the first contact exactly, even on a long route across a cliff.
function first(a, d) {
  if (!d) return Infinity;
  return ((d > 0 ? Math.floor(a) + 1 : Math.ceil(a) - 1) - a) / d;
}
function crossing(x, z, dx, dz, end, gap, contact) {
  let tx = first(x, dx),
    tz = first(z, dz),
    td = first(x - z, dx - dz);
  let t = 0,
    last = gap(x, z, 0);
  if (last < 0) return 0;
  while (t < end) {
    const next = Math.min(tx, tz, td, end);
    const value = gap(x + next * dx, z + next * dz, next);
    if (value < 0) {
      const mid = (next + t) / 2;
      contact?.(x + mid * dx, z + mid * dz);
      return lerp(t, next, last / (last - value));
    }
    if (next === tx) tx += 1 / Math.abs(dx);
    if (next === tz) tz += 1 / Math.abs(dz);
    if (next === td) td += 1 / Math.abs(dx - dz);
    t = next;
    last = value;
  }
  return end;
}

export function mountainClip(p, d, t) {
  if (Math.min(p.z, p.z + d.z * t) >= south) return t;
  return crossing(p.x, p.z, d.x, d.z, t, (x, z, w) => p.y + d.y * w - altitude(x, z) - 0.21);
}
function trailGap(x, z) {
  return sample(margin, clamp(x, west, east), clamp(z, north, south));
}
function inward(hit, x, z) {
  const i = index(Math.floor(x), Math.floor(z));
  const upper = x - Math.floor(x) > z - Math.floor(z);
  const left = i + (upper ? 0 : stride),
    top = i + (upper ? 1 : 0);
  const nx = margin[left + 1] - margin[left],
    nz = margin[top + stride] - margin[top];
  const length = Math.hypot(nx, nz);
  hit.nx = nx / length;
  hit.nz = nz / length;
}
export function trailSweep(hit, x, z, dx, dz) {
  if (Math.min(z, z + dz * hit.t) >= south) return;
  const gate = (south - z) / dz;
  const start = z >= south ? gate : 0;
  const end = dz > 0 ? Math.min(gate, hit.t) : hit.t;
  // The campus is open right up to the old north wall. Outside the gate
  // it is the boundary itself, not a bank to slide along on the far side.
  if (z >= south && trailGap(x + dx * start, south) < 0) {
    hit.t = start;
    hit.nx = 0;
    hit.nz = 1;
    return;
  }
  const t = crossing(x + dx * start, z + dz * start, dx, dz, end - start, trailGap, (u, w) => inward(hit, u, w));
  if (t < end - start) hit.t = start + t;
}
