import { companionActor } from "./companion-actor.js";
import { ground } from "./garden-plan.js";
import { inLens } from "./life-attention.js";
import { delta, dist, face } from "./life-routes.js";

const { sin, cos, min, max, abs } = Math;

function offset(p, yaw, ahead, side = 0) {
  return { x: p.x - ahead * sin(yaw) + side * cos(yaw), z: p.z - ahead * cos(yaw) - side * sin(yaw) };
}
// Test the whole step with the player's swept footprint. The end point
// alone could put us on the far side of a railing or across a switchback.
function clear(ctx, a, b) {
  return ctx.free(b.x, b.z) && dist(b, ctx.move(a.x, a.z, b.x - a.x, b.z - a.z)) < 0.0001;
}
function neighbours(ctx, p) {
  let d = Infinity;
  for (const a of ctx.actors) {
    d = min(d, dist(p, a.group.position) - 0.47 * a.open);
    if (a.sit) d = min(d, dist(p, a.anchor));
  }
  for (const q of ctx.extra) d = min(d, dist(p, q));
  return d;
}
// Prefer the shoulder already within reach. In first person take a longer
// lead so a glance suffices; in a narrow passage fall in behind instead.
function alongside(ctx, heading, p) {
  const q = ctx.player;
  const lead = q.third ? 0.74 : 1.78;
  const along = p ? (q.x - p.x) * sin(heading) + (q.z - p.z) * cos(heading) : lead;
  const ahead = min(lead, max(-0.91, along + max(0.73, q.speed * 0.2)));
  const slots = [
    [ahead, q.third ? 1.12 : 0.97, 0],
    [0.24, 0.91, 0.43],
    [-0.68, 0.85, 0.66],
    [-1.16, 0.33, 0.92],
    [1.32, 0.43, 1.16],
    [-1.12, 0, 1.4],
  ];
  let best,
    cost = Infinity;
  for (const [depth, width, penalty] of slots) {
    for (const sign of [1, -1]) {
      const b = offset(q, heading, depth, sign * width);
      const score = penalty + (p ? 0.34 * dist(b, p) : 0);
      if (score >= cost || !clear(ctx, q, b) || neighbours(ctx, b) < 0.83) continue;
      cost = score;
      best = b;
    }
  }
  return best;
}
// The full map search is only needed after losing sight around a corner.
// Finish each bend exactly (no braking as for a stop), but discard the
// entire detour the moment a direct path opens up.
function destination(ctx, walk, p) {
  const q = ctx.player;
  const spot = dist(p, q) < 2.65 && alongside(ctx, walk.heading, p);
  if (spot && clear(ctx, p, spot)) {
    walk.route = null;
    return spot;
  }
  if (clear(ctx, p, q)) {
    walk.route = null;
    return dist(p, q) > 1.15 ? q : null;
  }
  return detour(ctx, walk, p);
}
function detour(ctx, walk, p) {
  if (walk.route?.length && dist(p, walk.route[0]) < 0.001) walk.route.shift();
  if (walk.route?.length && clear(ctx, p, walk.route[0])) return walk.route[0];
  if (ctx.frame.time < walk.retry) return;
  walk.route = ctx.path(p, ctx.player);
  if (!walk.route.length) walk.retry = ctx.frame.time + 0.25;
  return walk.route[0];
}
// Look ahead along several arcs, then take only the first footstep. An
// abrupt change of mind by the walker can require a sideways escape.
function steer(ctx, p, goal, stride) {
  const q = ctx.player;
  const future = offset(q, ctx.heading, min(q.speed * 0.22, 0.95));
  const yaw = face(p, goal);
  const probe = min(dist(p, goal), max(0.49, stride));
  let best = p,
    cost = Infinity;
  const space = min(0.65, neighbours(ctx, p));
  for (const turn of [0, 0.51, -0.51, 1.06, -1.06, 1.62, -1.62, 2.23, -2.23]) {
    const test = offset(p, yaw + turn, probe);
    if (!clear(ctx, p, test)) continue;
    const gap = min(dist(q, test), dist(future, test), neighbours(ctx, test));
    const score = abs(turn) + 8 * max(0, 0.95 - gap);
    if (score >= cost) continue;
    const next = offset(p, yaw + turn, stride);
    if (dist(next, q) < min(0.73, dist(p, q)) || neighbours(ctx, next) < space) continue;
    best = next;
    cost = score;
    if (!score) break;
  }
  return best;
}
function settled(ctx, walk, p) {
  const dt = ctx.frame.dt;
  // Settle without orbiting when the visitor turns to look around.
  const gap = dist(p, ctx.player);
  walk.idle = ctx.player.speed < 0.04 ? walk.idle + dt : 0;
  return walk.idle > 0.62 && gap > 0.77 && gap < 2.2 && clear(ctx, p, ctx.player);
}
function step(ctx, walk, p) {
  const dt = ctx.frame.dt;
  if (!dt || settled(ctx, walk, p)) return 0;
  const goal = destination(ctx, walk, p);
  if (!goal || (!walk.route && dist(p, goal) < 0.025)) return 0;
  const d = dist(p, goal);
  const speed = min(
    7.4,
    max(2.6, ctx.player.speed + 1.35),
    max(ctx.player.speed, walk.speed) + dt * 19,
    walk.route ? 7.4 : d * 8.6,
  );
  const next = steer(ctx, p, goal, min(d, dt * speed));
  const moved = dist(p, next);
  if (moved) walk.aim = face(p, next);
  p.x = next.x;
  p.z = next.z;
  return moved / dt;
}
function pointAt(ctx, p) {
  const { paused, target } = ctx.frame.companion;
  if (paused || !target || dist(p, target) < 0.61) return;
  const yaw = face(p, target);
  const hand = offset(p, yaw, 0.58);
  if (clear(ctx, p, hand) && dist(hand, ctx.player) > 0.56 && neighbours(ctx, hand) > 0.58) return yaw;
}
function gesture(ctx, walk, joined) {
  const { dt, time, reduced, companion } = ctx.frame;
  const { group, speed } = walk;
  const p = group.position;
  p.y = ground(p.x, p.z);
  const look = face(p, ctx.player);
  const point = pointAt(ctx, p);
  if (speed < 0.16) walk.aim = point == null ? look : point + delta(point, look) * 0.47;
  const turn = delta(group.rotation.y, walk.aim);
  group.rotation.y += turn * (joined ? 1 : 1 - Math.exp(-dt * 11));
  const gap = dist(p, ctx.player);
  group.visible = gap > 0.56 && !inLens(ctx.eye, p, group.visible);
  walk.update(time, {
    speed,
    dt,
    still: reduced,
    paused: companion.paused,
    seated: ctx.player.seated,
    watch: gap < 4 ? delta(group.rotation.y, look) : undefined,
    point: point == null ? undefined : delta(group.rotation.y, point),
  });
}
function join(ctx, walk) {
  const q = ctx.player;
  walk.heading = q.yaw;
  walk.idle = 0;
  walk.route = null;
  const spot = q.seated ? besideSeat(ctx, q) : alongside(ctx, q.yaw);
  walk.placed = !!spot;
  if (spot) walk.group.position.set(spot.x, 0, spot.z);
  else walk.group.visible = false;
  return walk.placed;
}
// A seated visitor isn't on walkable ground. Start the clearance sweep
// just in front of the chair rather than asking traffic to move the seat.
function besideSeat(ctx, q) {
  const front = offset(q, q.yaw, 0.73);
  if (!ctx.free(front.x, front.z)) return;
  for (const side of [0.94, -0.94, 0.52, -0.52]) {
    const spot = offset(front, q.yaw, 0.46, side);
    if (clear(ctx, front, spot) && neighbours(ctx, spot) > 0.84) return spot;
  }
}
export function companion(scene, { id, seed }) {
  const actor = companionActor(seed);
  const { group } = actor;
  group.visible = false;
  scene.add(group);
  const walk = { ...actor, id, seed, placed: false, speed: 0, retry: 0, tick };
  function tick(ctx, moved) {
    const { player: q, frame } = ctx;
    const p = group.position;
    // A nearby jump (from the garden into the Forum, for example) can
    // change sides of a wall even though the two positions are close.
    const jumped = moved > 0.8 && !q.seated;
    const joined = jumped || !walk.placed || dist(p, q) > 7 || !ctx.free(p.x, p.z);
    if (joined && !join(ctx, walk)) return;
    if (q.speed > 0.18) walk.heading = ctx.heading;
    walk.speed = joined || frame.companion.paused ? 0 : step(ctx, walk, p);
    gesture(ctx, walk, joined);
  }
  return walk;
}
