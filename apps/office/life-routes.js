import { foot, crest } from "./garden-ridge.js";

// Journeys are local choreography, never evidence that an agent visited a
// place or spoke with someone. Only the roster and work data are assertions.
const rooms = [
  [-24, -17],
  [0, -17],
  [24, -17],
  [-24, 17],
  [0, 17],
  [24, 17],
];
const overlooks = [
  [-1.26, 4.2, 1.57],
  [1.26, -4.7, -1.57],
  [-1.26, -4.6, 1.57],
  [1.26, 4.3, -1.57],
  [-49.5, 0.45, 1.57],
  [-47.45, -5.65, -1.57],
  [-47.22, 5.25, -1.57],
  [41, -0.7, -1.57],
];
// Stand off the centre aisle: watch the pond from either side, or
// look back from the end of a bench, clear of the three label sightlines.
const glasshouse = [
  [54, -3, -2.03],
  [54, 3, -1.11],
  [52.7, -9.4, 1.96],
  [52.7, 9.4, 1.18],
  [57.3, -9.4, -1.96],
  [57.3, 9.4, -1.18],
];
const starts = [
  [-3, 0.6],
  [1.1, -4.6],
  [6, -0.9],
  [-0.8, 5.3],
  [-8, -0.7],
  [-12, -10],
  [12, 11],
  [0, -13],
  glasshouse[2],
  [-24, 13],
  [-47.63, -11],
  [-12, 17],
  [24, -13],
  [-24, -13],
  [0.8, 13],
  glasshouse[5],
  [19, -0.8],
  [-47.06, 13.67],
];
const { abs, sin, cos, atan2, hypot } = Math;
export const dist = (a, b) => hypot(a.x - b.x, a.z - b.z);
export const face = (a, b) => atan2(a.x - b.x, a.z - b.z);
export const delta = (a, b) => atan2(sin(b - a), cos(b - a));
// Match the dry footprints in weather.js, including the projecting
// west awning. Start folding a canopy before the walker gets there.
export function exposed(p, margin = 0) {
  const x = abs(p.x),
    z = abs(p.z);
  const bay = Math.min(x, abs(x - 24));
  const under = (dx, dz, w, d) => dx <= w + margin && dz <= d + margin;
  return !(
    under(abs(p.x - 55), z, 9.26, 15.26) ||
    under(abs(p.x - 45.175), z, 0.825, 2.95) ||
    under(bay, abs(z - 17), 10.64, 8.64) ||
    under(bay, abs(z - 9), 3.46, 1.49) ||
    under(abs(x - 12), abs(z - 17), 3.13, 2.39) ||
    under(abs(p.x + 47.7), abs(p.z - 24.55), 0.96, 1.9) ||
    under(abs(p.x + 45.37), abs(p.z + 5.65), 1.47, 2.4) ||
    under(abs(p.x + 45.25), Math.min(abs(p.z - 5.25), abs(p.z - 10.7)), 1.2, 2)
  );
}
function pick(a, list) {
  return list[Math.floor(a.random() * list.length)];
}
function vacant(ctx, p, radius) {
  if (ctx.partner?.placed && dist(p, ctx.partner.group.position) <= radius) return false;
  return dist(p, ctx.player) > radius && ctx.actors.every((other) => dist(other.group.position, p) > radius);
}
export function spawn(ctx, a) {
  for (let i = 0; i < 60; i++) {
    const [x, z, yaw] = starts[(ctx.actors.length + Math.floor(i / 3)) % starts.length];
    const p = { x: x + a.random() - 0.5, z: z + a.random() - 0.5, yaw };
    if (ctx.free(p.x, p.z) && vacant(ctx, p, 1.2)) return p;
  }
  return null;
}
function vocation(person) {
  const tool = person.activity ?? "";
  if (/send|spawn|task|elicit|fork/.test(tool)) return 4;
  if (/bash|pipe|terminal|control/.test(tool)) return 2;
  if (/idea|artifact/.test(tool)) return 5;
  if (/record|introspect|direction|state/.test(tool)) return 0;
  return 1;
}
function room(a, wet) {
  const p = a.group.position;
  // Favour short trips indoors and the two covered passages in the rain.
  if (wet && a.random() < 0.81) {
    const col = Math.round(Math.min(1, Math.max(-1, p.x / 24))) + 1;
    const row = p.z > 0 ? 3 : 0;
    if (abs(p.z) < 10 || a.random() < 0.53) return row + col;
    return row + (col === 1 ? pick(a, [0, 2]) : 1);
  }
  if (a.person.working && a.random() < 0.61) return vocation(a.person);
  return a.random() < 0.36 ? a.favorite : pick(a, [0, 1, 2, 3, 3, 4, 5]);
}
function seatDestination(ctx, a, x, z) {
  const available = ctx.seats.filter(
    (s) => abs(s.x - x) < 9 && abs(s.z - z) < 7 && vacant(ctx, s, 0.68) && !ctx.actors.some((b) => b.seat === s),
  );
  // A free point behind the backrest isn't a way into a seat. Prefer a
  // different seat over sliding through a table or the arms of a sofa.
  while (available.length) {
    const [seat] = available.splice(Math.floor(a.random() * available.length), 1);
    for (const d of [0.57, 0.64, 0.72, 0.8]) {
      const p = { x: seat.x - d * sin(seat.yaw), z: seat.z - d * cos(seat.yaw), seat };
      if (ctx.free(p.x, p.z) && vacant(ctx, p, 0.67)) return p;
    }
  }
  return null;
}
function indoors(ctx, a, index) {
  const [x, z] = rooms[index];
  if (a.random() < 0.69) {
    const chair = seatDestination(ctx, a, x, z);
    if (chair) return chair;
  }
  for (let i = 0; i < 12; i++) {
    const p = { x: x + (a.random() - 0.5) * 14, z: z + (a.random() - 0.5) * 10 };
    if (ctx.free(p.x, p.z) && vacant(ctx, p, 0.91)) return { ...p, yaw: face(p, { x, z }) };
  }
  return null;
}
function outdoors(ctx, a) {
  if (a.random() < 0.4) {
    const bench =
      a.random() < 0.26
        ? seatDestination(ctx, a, -49, pick(a, [-17, 17]))
        : seatDestination(ctx, a, pick(a, [-24, 24]), 0);
    if (bench) return bench;
  }
  const [x, z, yaw] = pick(a, overlooks);
  return { x, z, yaw };
}
function gathering(ctx, a) {
  const card = ctx.data?.board?.find((row) => row.agents.length > 1 && row.agents.includes(a.id));
  if (!card) return null;
  const friend = ctx.actors.find((b) => b.id !== a.id && card.agents.includes(b.id) && b.goal && !b.friend);
  if (!friend) return null;
  const target = friend.goal;
  for (let i = 0; i < 8; i++) {
    const phi = (target.seat?.yaw ?? target.yaw) + pick(a, [-0.8, 0, 0.8]);
    const p = { x: target.x - 1.26 * sin(phi), z: target.z - 1.26 * cos(phi) };
    if (ctx.free(p.x, p.z) && vacant(ctx, p, 0.84)) return { ...p, yaw: face(p, target), friend: friend.id };
  }
  return null;
}
function orchard(ctx, a) {
  const side = a.group.position.z > 0 ? 1 : -1;
  if (a.random() < 0.61) {
    const bench = seatDestination(ctx, a, 60.5, side * 30.05);
    if (bench) return bench;
  }
  return { x: 63, z: side * 28, yaw: -1.57 };
}
function terrace(ctx, a, wet) {
  const p = a.group.position;
  // Cross the ridge occasionally, then take shorter walks between
  // the wings and the orchard. In rain, stay under glass for longer.
  if (p.x < foot) {
    if (wet || a.random() > 0.068) return null;
  } else if (a.random() > (wet ? 0.87 : 0.59)) return null;
  if (!wet && p.x > crest && a.random() < 0.34) return orchard(ctx, a);
  const [x, z, yaw] = pick(a, glasshouse);
  return { x, z, yaw };
}
function destination(ctx, a) {
  const wet = ctx.rain > 0.23;
  if (a.random() < 0.53 && !wet) {
    const group = gathering(ctx, a);
    if (group) return group;
  }
  const visit = terrace(ctx, a, wet);
  if (visit) return visit;
  if (!wet && a.random() < (a.person.working ? 0.2 : 0.42)) return outdoors(ctx, a);
  return indoors(ctx, a, room(a, wet));
}
export function depart(ctx, a) {
  const goal = destination(ctx, a),
    p = a.group.position;
  if (!goal || dist(p, goal) < 1.3) return;
  const path = ctx.path(p, goal);
  if (!path.length) return;
  const end = path.at(-1);
  if (goal.seat && dist(end, goal) > 0.01) return;
  if (!vacant(ctx, end, 0.58)) return;
  a.route = path;
  a.goal = goal;
  a.friend = goal.friend;
  a.seat = goal.seat;
  a.index = 0;
  a.stuck = 0;
}

// Yield before reaching the other person's centre, keeping to our right
// in head-on encounters. Slide along railings rather than through them.
function steer(p, other, v, clearance) {
  const dx = other.x - p.x,
    dz = other.z - p.z;
  const along = dx * v.x + dz * v.z,
    across = dz * v.x - dx * v.z;
  if (along <= 0 || along > 1.52 || abs(across) >= clearance) return;
  const pressure = (1 - abs(across) / clearance) * (1 - along / 1.52);
  const side = across > 0.05 ? -1 : 1;
  v.turn += side * pressure * 2.35;
  v.speed *= 1 - 0.68 * pressure;
}
function crowds(p, next, other) {
  const gap = dist(next, other);
  return gap < 0.61 && gap < dist(p, other);
}
function occupied(ctx, a, p, next) {
  if (ctx.eye.y < p.y + 2.2 && crowds(p, next, ctx.eye)) return true;
  if (crowds(p, next, ctx.player) || ctx.extra.some((q) => crowds(p, next, q))) return true;
  return ctx.actors.some((b) => b !== a && (crowds(p, next, b.group.position) || (b.sit && crowds(p, next, b.anchor))));
}
function step(ctx, a, target, dt) {
  const p = a.group.position;
  const d = dist(p, target);
  const v = { x: (target.x - p.x) / d, z: (target.z - p.z) / d, speed: 1, turn: 0 };
  for (const b of ctx.actors) if (a !== b) steer(p, b.group.position, v, a.open + b.open > 0.9 ? 1.28 : 0.79);
  steer(p, ctx.player, v, 1.02);
  if (ctx.player.third && ctx.eye.y < p.y + 2.2) steer(p, ctx.eye, v, 0.76);
  for (const q of ctx.extra) steer(p, q, v, 0.85);
  const length = Math.min(d, (a.speed * dt * v.speed) / hypot(1, v.turn));
  const dx = length * (v.x - v.z * v.turn),
    dz = length * (v.z + v.x * v.turn);
  const next = ctx.move(p.x, p.z, dx, dz);
  if (occupied(ctx, a, p, next)) {
    a.stuck += dt;
    return 0;
  }
  const moved = dist(p, next);
  a.stuck = dist(next, target) > d - 0.07 * dt ? a.stuck + dt : 0;
  if (moved > 0.0001) a.aim = face(p, next);
  p.set(next.x, 0, next.z);
  return moved;
}
function stop(a, failed) {
  a.route = null;
  a.speed = 0;
  if (failed) {
    a.seat = null;
    a.goal = null;
    a.friend = null;
  }
  if (a.goal) a.aim = a.seat?.yaw ?? a.goal.yaw;
  a.wait = failed ? 0.6 + a.random() * 1.9 : (a.person.working ? 4 : 8) + a.random() * (a.seat ? 37 : 13);
}
export function walk(ctx, a, dt) {
  const p = a.group.position;
  const target = a.route[a.index];
  const d = dist(p, target);
  const last = a.index === a.route.length - 1;
  if (a.stuck > 1.45) {
    stop(a, true);
    return 0;
  }
  if (d < (last ? 0.056 : 0.105)) {
    if (last) stop(a, false);
    else a.index++;
    return 0;
  }
  const pace = a.pace + (a.person.working ? 0.19 : 0) + 0.23 * a.open;
  a.speed = Math.min(pace, a.speed + dt * 2.3, last ? Math.sqrt(d * 3.7) : pace);
  return step(ctx, a, target, dt);
}

// A person who has stopped to greet you can still step out of your way.
// Anticipate a runner, but don't make people back away from a conversation.
export function yieldSpace(ctx, a, dt) {
  const p = a.group.position,
    q = ctx.player;
  const d = dist(p, q);
  if (d > 2.12) return 0;
  const x = p.x - q.x,
    z = p.z - q.z;
  const yaw = ctx.heading ?? 0;
  const sx = cos(yaw),
    sz = -sin(yaw);
  const side = x * sx + z * sz,
    along = x * sz - z * sx;
  const crossing = along > 0 && along < q.speed * 0.38 && abs(side) < 0.69;
  if (!crossing && d > 0.77) return 0;
  return sidestep(ctx, a, dt, { x, z, d, sx, sz, side });
}
function sidestep(ctx, a, dt, { x, z, d, sx, sz, side }) {
  const p = a.group.position,
    q = ctx.player;
  const stride = Math.min(2.45 * dt, 0.82 - abs(side));
  const sign = side < 0 ? -1 : 1;
  const radial = Math.max(0.01, d);
  for (const [dx, dz] of [
    [sx * sign, sz * sign],
    [x / radial, z / radial],
    [-sx * sign, -sz * sign],
  ]) {
    const next = ctx.move(p.x, p.z, dx * stride, dz * stride);
    const moved = dist(p, next);
    if (moved < stride * 0.45 || occupied(ctx, a, p, next)) continue;
    if (dist(next, q) < d) continue;
    p.set(next.x, 0, next.z);
    a.aim = face(p, q);
    return moved;
  }
  return 0;
}
