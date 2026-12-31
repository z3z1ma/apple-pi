import { harborGate, onShore, south, seawall, orchardClip } from "./littoral.js";
import { trailCompass } from "./highland-waypoint.js";
import { mountainBounds, mountainClip, onMountain, trailSweep } from "./highland.js";
import { east, clearance } from "./garden-ridge.js";
import { rampFoot, rampRun, onRamp } from "./garden-plan.js";
import { deckY, onDeck } from "./promenade-plan.js";
// All distances are metres. Movement, route smoothing and camera obstruction use
// the same continuous sweep, including around the rounded corners of furniture.
const radius = 0.27;
const skin = 0.0001;
const west = -52,
  north = mountainBounds.north;
const clampX = (x) => Math.max(west, Math.min(east, x));
const clampZ = (z) => Math.max(north, Math.min(south, z));

function onLand(x, z) {
  if (z < mountainBounds.south) return onMountain(x, z);
  if (z > harborGate.z) return onShore(x, z);
  return x >= west && x <= east && (x >= rampFoot - rampRun || onDeck(x, z));
}

function overlaps(b, x, z, r) {
  const u = Math.abs(b.c * x - b.s * z) - b.w;
  const v = Math.abs(b.s * x + b.c * z) - b.d;
  return Math.max(u, 0) ** 2 + Math.max(v, 0) ** 2 < r * r - 1e-12;
}

// A rounded rectangle is the union of two strips and four corner discs.
// Only inward crossings matter: tangential motion must remain unrestricted.
function corner(hit, x, z, dx, dz, r) {
  const dot = x * dx + z * dz;
  if (dot >= 0) return;
  const a = dx * dx + dz * dz;
  const disc = dot * dot - a * (x * x + z * z - r * r);
  if (disc <= 0) return;
  const t = (-dot - Math.sqrt(disc)) / a;
  if (t < -1e-9 || t >= hit.t) return;
  hit.t = Math.max(0, t);
  hit.u = (x + t * dx) / r;
  hit.v = (z + t * dz) / r;
}

function face(hit, x, z, dx, dz, w, d, r, swap) {
  if (!dx) return;
  const sign = -Math.sign(dx);
  const t = (sign * (w + r) - x) / dx;
  if (t < -1e-9 || t >= hit.t || Math.abs(z + t * dz) > d) return;
  hit.t = Math.max(0, t);
  hit.u = swap ? 0 : sign;
  hit.v = swap ? sign : 0;
}

function sweep(hit, b, x, z, dx, dz, r) {
  if (Math.abs(x) > b.w + r + Math.abs(dx) || Math.abs(z) > b.d + r + Math.abs(dz)) return;
  const before = hit.t;
  face(hit, x, z, dx, dz, b.w, b.d, r, false);
  face(hit, z, x, dz, dx, b.d, b.w, r, true);
  for (const i of signs) {
    for (const j of signs) corner(hit, x + i * b.w, z + j * b.d, dx, dz, r);
  }
  if (hit.t < before) {
    hit.nx = hit.u * b.c + hit.v * b.s;
    hit.nz = hit.v * b.c - hit.u * b.s;
  }
}
const signs = [-1, 1];

// Clip the horizontal sweep to the interval where the camera sphere
// can actually touch the obstacle. A descending boom may hit the top first.
function cast(hit, b, x, z, dx, dz, r, y, dy) {
  if (b.seen === hit.serial) return;
  b.seen = hit.serial;
  const top = b.height + r;
  if (Math.min(y, y + dy) > top) return;
  const start = y > top ? (top - y) / dy : 0;
  if (start >= hit.t) return;
  const end = y + dy > top ? Math.min(hit.t, (top - y) / dy) : hit.t;
  const rx = x - b.x + start * dx,
    rz = z - b.z + start * dz;
  if (overlaps(b, rx, rz, r)) {
    hit.t = start;
    return;
  }
  const prev = hit.t;
  hit.t = end - start;
  sweep(hit, b, b.c * rx - b.s * rz, b.s * rx + b.c * rz, b.c * dx - b.s * dz, b.s * dx + b.c * dz, r);
  hit.t = hit.t < end - start ? hit.t + start : prev;
}

// The camera can dive through the market floor when looking steeply up
// in third person. Intersect the boom with the deck and incline planes,
// retaining the first hit inside each footprint. Side rails handle edges.
function quayClip(p, d, t) {
  const clearance = 0.17; // camera radius plus the raised stone setts
  if (p.y + d.y * t >= deckY + clearance || Math.min(p.x, p.x + d.x * t) > rampFoot + clearance) return t;
  const atDeck = (deckY + clearance - p.y) / d.y;
  if (atDeck >= 0 && atDeck < t && onDeck(p.x + d.x * atDeck, p.z + d.z * atDeck)) return atDeck;
  const grade = deckY / rampRun;
  const atRamp = (clearance - p.y + (rampFoot - p.x) * grade) / (d.y + d.x * grade);
  if (atRamp >= 0 && atRamp < t && onRamp(p.x + d.x * atRamp, p.z + d.z * atRamp, clearance)) return atRamp;
  return t;
}

// Two-metre buckets include walking clearance, so stationary point tests
// visit just one list. Long traces deduplicate solids spanning many buckets.
const columns = Math.ceil((east - west + 1) / 2),
  rows = Math.ceil((south - north + 2) / 2);
const col = (x) => Math.max(0, Math.min(columns - 1, Math.floor((x - west) / 2)));
const row = (z) => Math.max(0, Math.min(rows - 1, Math.floor((z - north + 1) / 2)));

export function traffic() {
  const cells = Array.from({ length: columns * rows }, () => []);
  let serial = 0;
  const routes = navigation(free, clear);
  function block(x, z, w, d, yaw = 0, height = 1.2, desk = false) {
    const c = Math.cos(yaw),
      s = Math.sin(yaw);
    const b = { x, z, w: w / 2, d: d / 2, c, s, height, desk, seen: 0 };
    const ex = Math.abs(c) * b.w + Math.abs(s) * b.d + radius;
    const ez = Math.abs(s) * b.w + Math.abs(c) * b.d + radius;
    for (let j = row(z - ez); j <= row(z + ez); j++) {
      for (let i = col(x - ex); i <= col(x + ex); i++) cells[j * columns + i].push(b);
    }
    routes.invalidate();
  }
  function clearDesks() {
    for (let i = 0; i < cells.length; i++) cells[i] = cells[i].filter((b) => !b.desk);
    routes.invalidate();
  }
  function free(x, z) {
    if (!onLand(x, z)) return false;
    for (const b of cells[row(z) * columns + col(x)]) {
      if (overlaps(b, x - b.x, z - b.z, radius)) return false;
    }
    return true;
  }
  function trace(x, z, dx, dz, r = radius, y = 0, dy = 0) {
    serial++;
    const hit = { serial, t: 1, nx: 0, nz: 0, u: 0, v: 0 };
    const right = col(Math.max(x, x + dx)),
      bottom = row(Math.max(z, z + dz));
    for (let j = row(Math.min(z, z + dz)); j <= bottom; j++) {
      for (let i = col(Math.min(x, x + dx)); i <= right; i++) {
        for (const b of cells[j * columns + i]) {
          cast(hit, b, x, z, dx, dz, r, y, dy);
        }
      }
    }
    if (r === radius) trailSweep(hit, x, z, dx, dz);
    return hit;
  }
  function clear(a, b) {
    return trace(a.x, a.z, b.x - a.x, b.z - a.z).t === 1;
  }
  function move(x, z, dx, dz) {
    if (!free(x, z)) ({ x, z } = routes.nearest(x, z));
    for (let i = 0; i < 4; i++) {
      const distance = Math.hypot(dx, dz);
      if (distance < 1e-8) break;
      const { t, nx, nz } = trace(x, z, dx, dz);
      const step = t === 1 ? 1 : Math.max(0, t - skin / distance);
      x += dx * step;
      z += dz * step;
      const inward = dx * nx + dz * nz;
      dx = (dx - nx * inward) * (1 - t);
      dz = (dz - nz * inward) * (1 - t);
    }
    return { x: clampX(x), z: clampZ(z) };
  }
  function clip(from, to) {
    const delta = to.clone().sub(from);
    const hit = trace(from.x, from.z, delta.x, delta.z, 0.16, from.y, delta.y);
    const t = to.y < clearance ? Math.min(hit.t, (clearance - from.y) / delta.y) : hit.t;
    const max = mountainClip(from, delta, orchardClip(from, delta, t));
    return from.clone().lerp(to, Math.max(0, quayClip(from, delta, max)));
  }
  for (const sign of signs) {
    block((sign < 0 ? west : east) + sign * (radius + 1), 0, 2, 100, 0, 100);
  }
  seawall(block, west, east);
  return {
    waypoint: trailCompass(routes.path, clear),
    block,
    clearDesks,
    move,
    clip,
    free,
    path: routes.path,
    nearest: routes.nearest,
  };
}

// The lattice is a search aid only. Both ends can be anywhere, and long
// unobstructed stretches (even between buildings) become single walk targets.
const scale = 5;
const width = (east - west) * scale + 1;
const count = width * ((south - north) * scale + 1);
const point = (id) => ({ x: (id % width) / scale + west, z: Math.floor(id / width) / scale + north });
const directions = [1, width + 1, width, width - 1, -1, -width - 1, -width, 1 - width];

function queue() {
  const heap = [];
  function push(id, score) {
    let i = heap.length;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent].score <= score) break;
      heap[i] = heap[parent];
      i = parent;
    }
    heap[i] = { id, score };
  }
  function pop() {
    const id = heap[0].id;
    const last = heap.pop();
    if (!heap.length) return id;
    let i = 0;
    while (i * 2 + 1 < heap.length) {
      let child = i * 2 + 1;
      if (child + 1 < heap.length && heap[child + 1].score < heap[child].score) child++;
      if (heap[child].score >= last.score) break;
      heap[i] = heap[child];
      i = child;
    }
    heap[i] = last;
    return id;
  }
  return { push, pop, heap };
}

function snap(free, x, z, max) {
  if (free(x, z)) return { x, z };
  // Small radial increments near a chair; coarser sampling inside large props.
  for (let r = 0.025; r <= max + 1e-9; r += r < 1 ? 0.025 : 0.1) {
    const n = 4 * Math.ceil((Math.PI * r) / (r <= 1.001 ? 0.05 : 0.2));
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      const px = x + r * Math.cos(a),
        pz = z + r * Math.sin(a);
      if (free(px, pz)) return { x: px, z: pz };
    }
  }
  return null;
}

function anchor(p, free, clear) {
  const x = Math.round((p.x - west) * scale),
    z = Math.round((p.z - north) * scale);
  let best = -1,
    dist = Infinity;
  for (let j = z - 1; j <= z + 1; j++) {
    for (let i = x - 1; i <= x + 1; i++) {
      const q = point(j * width + i);
      const d = (p.x - q.x) ** 2 + (p.z - q.z) ** 2;
      if (d < dist && free(q.x, q.z) && clear(p, q)) {
        best = j * width + i;
        dist = d;
      }
    }
  }
  return best;
}

function smooth(start, end, back, goal, clear) {
  const reverse = [end];
  for (let id = goal; id !== -1; id = back[id]) reverse.push(point(id));
  const route = [];
  let prev = start;
  for (let i = reverse.length - 2; i >= 0; i--) {
    if (clear(prev, reverse[i])) continue;
    prev = reverse[i + 1];
    route.push(prev);
  }
  route.push(end);
  // Pull the final approach taut as well. A first pass from the start can
  // leave a dogleg in open space after clearing the last corner.
  for (let i = route.length - 2; i >= 0; i--) {
    if (clear(route[i - 1] ?? start, route[i + 1])) route.splice(i, 1);
  }
  return route;
}

function navigation(free, clear) {
  // Cache undirected links, not whole paths: a new destination in the same
  // room reuses the expensive sweep checks. No grid work on construction.
  const known = new Uint8Array(count),
    open = new Uint8Array(count);
  let dirty = true;
  function invalidate() {
    dirty = true;
  }
  function linked(id, i, next) {
    const mask = 1 << i;
    if (known[id] & mask) return open[id] & mask;
    known[id] |= mask;
    if (next < 0 || next >= count || Math.abs((id % width) - (next % width)) > 1) return false;
    const opposite = 1 << ((i + 4) % 8);
    known[next] |= opposite;
    const q = point(next);
    if (!free(q.x, q.z) || !clear(point(id), q)) return false;
    open[id] |= mask;
    open[next] |= opposite;
    return true;
  }
  const closed = new Uint8Array(count),
    cost = new Float64Array(count),
    back = new Int32Array(count);
  const { push, pop, heap } = queue();
  function beginSearch() {
    if (dirty) {
      known.fill(0);
      open.fill(0);
      dirty = false;
    }
    heap.length = 0;
    cost.fill(Infinity);
    closed.fill(0);
  }
  function search(start, goal) {
    if (closed[start]) return false;
    cost[start] = 0;
    back[start] = -1;
    push(start, 0);
    while (heap.length) {
      const id = pop();
      if (id === goal) return true;
      if (closed[id]) continue;
      closed[id] = 1;
      for (let i = 0; i < 8; i++) {
        const next = id + directions[i];
        const g = cost[id] + (i % 2 ? Math.SQRT2 : 1);
        if (closed[next] || g >= cost[next] || !linked(id, i, next)) continue;
        back[next] = id;
        cost[next] = g;
        const dx = Math.abs((next % width) - (goal % width)),
          dz = Math.abs(Math.floor(next / width) - Math.floor(goal / width));
        // Modest heuristic weighting favours responsive routes over exact grid optimality.
        push(next, g + 1.15 * (Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz)));
      }
    }
    return false;
  }
  function nearest(x, z) {
    return snap(free, clampX(x), clampZ(z), 115) ?? { x: 0, z: 0 };
  }
  function path(from, to) {
    const a = snap(free, from.x, from.z, 1);
    if (!a) return [];
    const prefix = free(from.x, from.z) ? [] : [a];
    if (free(to.x, to.z) && clear(a, to)) return [...prefix, { x: to.x, z: to.z }];
    const start = anchor(a, free, clear);
    if (start < 0) return [];
    beginSearch();
    // Search outwards from the destination. If the closest point beside
    // a chair is trapped, keep that whole pocket closed and try another
    // approach. Never substitute a different destination for a free one.
    function reachable(x, z) {
      if (!free(x, z)) return false;
      const goal = anchor({ x, z }, free, clear);
      return goal >= 0 && search(goal, start);
    }
    const b = free(to.x, to.z) ? (reachable(to.x, to.z) ? to : null) : snap(reachable, to.x, to.z, 1);
    if (!b) return [];
    const route = smooth(b, a, back, start, clear);
    route.pop();
    return [...prefix, ...route.reverse(), { x: b.x, z: b.z }];
  }
  return { invalidate, nearest, path };
}
