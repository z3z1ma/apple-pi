import { companion } from "./companion-motion.js";
import { ground } from "./garden-plan.js";
import * as T from "./graphics.js";
import { avatar, wardrobe, appearance } from "./avatar.js";
import { props, distant, notebook } from "./life-art.js";
import { greeting, grip, inLens, notice, regard, response } from "./life-attention.js";
import { delta, depart, dist, exposed, face, spawn, walk, yieldSpace } from "./life-routes.js";

const { sin, abs, min, max } = Math;
const { lerp, damp, smoothstep } = T.MathUtils;
const limit = 18;

function character(ctx, person, seedString) {
  const style = wardrobe(seedString);
  let seed = Math.floor(style.phase * 1e7);
  const index = seed;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const start = spawn(ctx, { random });
  if (!start) return null;
  const group = new T.Group();
  const aim = start.yaw ?? face(start, { x: random() * 14 - 7, z: random() * 12 - 6 });
  group.position.set(start.x, ground(start.x, start.z), start.z);
  group.rotation.y = aim;
  const body = new T.Group();
  group.add(body);
  const reaction = response(style);
  reaction.pose.left = grip();
  reaction.pose.beat = style.phase;
  const far = distant(body, style);
  ctx.scene.add(group);
  return {
    seedString,
    person,
    id: person.id,
    group,
    body,
    reaction,
    pose: reaction.pose,
    far,
    random,
    aim,
    phase: style.phase,
    tempo: style.tempo,
    pace: 1.06 + random() * 0.34,
    favorite: Math.floor(random() * 6),
    wait: random() ** 3 * 5,
    speed: 0,
    stride: 0,
    sit: 0,
    elevation: 0,
    open: 0,
    books: index % 3 !== 0,
    ...ctx.equip(group, index),
  };
}
function dispose(a) {
  a.group.removeFromParent();
  // Props are shared. Skin meshes and both expressions belong to this person.
  a.body.traverse((m) => {
    if (!m.isMesh) return;
    m.geometry.dispose();
    m.material.map?.dispose();
    m.material.dispose();
  });
}
function readRoster(ctx, people, seatIds, styles) {
  const seed = (id) => appearance(id, styles[id]);
  const excluded = new Set(seatIds);
  if (ctx.partner) excluded.add(ctx.partner.id);
  const present = new Set(ctx.actors.map((a) => a.id));
  // A refresh may bring many new active people while the panel is open.
  // Keep a visitor in view, but only while they're still on the roster.
  const visiting = new Set(ctx.actors.filter((a) => a.reaction.held).map((a) => a.id));
  const rank = (p) =>
    Number(visiting.has(p.id)) * 16 +
    Number(p.working) * 8 +
    Number(p.state === "waiting") * 4 +
    Number(!p.held) * 2 +
    Number(present.has(p.id));
  const selected = [...people.values()]
    .filter((p) => !excluded.has(p.id))
    .sort((a, b) => rank(b) - rank(a))
    .slice(0, limit);
  const roster = new Map(selected.map((p) => [p.id, p]));
  for (let i = ctx.actors.length - 1; i >= 0; i--) {
    const actor = ctx.actors[i];
    const person = roster.get(actor.id);
    if (!person || seed(actor.id) !== actor.seedString) {
      present.delete(actor.id);
      dispose(actor);
      ctx.actors.splice(i, 1);
      continue;
    }
    if (person.working && !actor.person.working) actor.wait = min(actor.wait, 1.2);
    actor.person = person;
  }
  for (const p of selected) {
    if (present.has(p.id)) continue;
    const actor = character(ctx, p, seed(p.id));
    if (actor) ctx.actors.push(actor);
  }
}

function greet(ctx, a, p) {
  if (!a.seat && a.wait > 0) {
    const partner = ctx.actors.find((b) => (b.id === a.friend || b.friend === a.id) && dist(p, b.group.position) < 2.3);
    if (partner) a.aim = face(p, partner.group.position);
  }
}
function rest(ctx, a, dt) {
  const p = a.group.position;
  a.wait -= dt;
  if (a.seat && dist(a.seat, ctx.player) < 0.61) a.wait = -1;
  if (exposed(p) && ctx.rain > 0.23) a.wait = min(a.wait, 0.41);
  greet(ctx, a, p);
  if (a.seat) settle(a, dt);
  if (a.wait > 0 || a.sit > 0 || ctx.routed) return;
  a.seat = null;
  a.goal = null;
  a.friend = null;
  a.wait = 0.5 + a.random();
  ctx.routed = true;
  depart(ctx, a);
}
function settle(a, dt) {
  const p = a.group.position;
  if (!a.sit) {
    if (abs(delta(a.group.rotation.y, a.seat.yaw)) > 0.14) return;
    a.anchor = p.clone();
  }
  a.sit = T.MathUtils.clamp(a.sit + (a.wait > 0 ? dt : -dt) * 1.34, 0, 1);
  const sit = smoothstep(a.sit, 0, 1);
  // Leave room behind the hips for the cushion, in front for the shins.
  const x = a.seat.x - 0.061 * sin(a.seat.yaw),
    z = a.seat.z - 0.061 * Math.cos(a.seat.yaw);
  p.set(lerp(a.anchor.x, x, sit), 0, lerp(a.anchor.z, z, sit));
  a.elevation = (a.seat.y - ground(a.seat.x, a.seat.z) - 0.46) * sit;
}
function shelter(ctx, a) {
  const p = a.group.position;
  if (ctx.rain <= 0.23 || !exposed(p, 0.55) || a.sit) return 0;
  if (dist(ctx.player, p) < 1.48 || dist(ctx.eye, p) < 1.23) return 0;
  if (ctx.extra.some((q) => dist(p, q) < 1.53)) return 0;
  if (ctx.actors.some((b) => b !== a && dist(p, b.group.position) < 1.53)) return 0;
  // Fold before arriving at a door, wall or tree. Probe around the canopy
  // only during rain, using the same metre-scale clearance as route finding.
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4;
    if (!ctx.free(p.x + 0.55 * sin(angle), p.z + 0.55 * Math.cos(angle))) return 0;
  }
  return 1;
}
function travel(ctx, a, dt) {
  const p = a.group.position;
  if (a.route || !a.seat) {
    const moved = yieldSpace(ctx, a, dt);
    if (moved > 0) return moved;
  }
  if (a.reaction.held) {
    a.speed = 0;
    if (a.seat && !a.route) settle(a, dt);
    else a.aim = face(p, ctx.player);
    return 0;
  }
  const moved = a.route ? walk(ctx, a, dt) : 0;
  if (!a.route) rest(ctx, a, dt);
  return moved;
}
function walkCycle(ctx, a, dt) {
  notice(a.reaction, a.id, a.group.position, ctx.frame);
  const moved = travel(ctx, a, dt);
  const yaw = a.group.rotation.y;
  a.group.rotation.y += delta(yaw, a.aim) * (1 - Math.exp(-dt * 7));
  a.stride = damp(a.stride, min(1.33, moved / max(0.001, dt)), 12, dt);
  a.pose.beat += moved * (6.8 + 0.54 * (a.tempo - 1));
  a.open = damp(a.open, shelter(ctx, a), 9, dt);
}
function attend(ctx, a, t) {
  const p = a.group.position;
  const yaw = a.group.rotation.y;
  const glance = delta(yaw, a.aim) * 0.43;
  const nod = a.friend && !a.route ? 0.089 * sin(4.4 * t) * max(0, sin(1.1 * t)) ** 4 : 0;
  regard(a.reaction, ctx.frame, p, yaw, a.sit, glance, nod - (a.books ? 0.23 : 0.085) * a.sit);
  // Keep the greeting inside the aisle and clear of armrests.
  const right = ctx.free(p.x + 0.22 * Math.cos(yaw), p.z - 0.22 * sin(yaw));
  const spread = right ? 1 - a.sit : 0;
  a.room = damp(a.room ?? 0, spread, 12, ctx.frame.dt);
}
// Anchor the hand in the book's frame. The forearm follows as the same
// grip swings from under the arm to supporting the book above the lap.
const support = new T.Quaternion().setFromEuler(new T.Euler(1.62, -Math.PI / 2, 0, "YXZ"));
function holdBook(book, left, weight, sit, bob, t) {
  left.weight = weight;
  book.visible = !!weight;
  if (!weight) return;
  const lap = smoothstep(sit, 0.03, 0.85),
    swing = lap * (1 - lap);
  book.position.set(
    -0.207 + 0.16 * lap - 0.18 * swing,
    0.937 - 0.051 * lap + bob + 0.088 * swing,
    -0.047 - 0.252 * lap - 0.309 * swing,
  );
  book.rotation.set(-0.13 + 0.023 * sin(1.5 * t) - 0.63 * lap, -Math.PI * 0.5 * lap, 0);
  left.elbow.set(-0.277, 0.99 - 0.201 * lap, 0.048 - 0.088 * lap);
  left.wrist
    .set(-0.071, -0.148, -0.066 + 0.17 * lap)
    .applyQuaternion(book.quaternion)
    .add(book.position);
  left.rotation.multiplyQuaternions(book.quaternion, support);
}
export function satchel() {
  const book = notebook("#d56338"),
    left = grip();
  return {
    book,
    pose(count, player, time) {
      holdBook(book, left, Number(count > 0), Number(player.seated), 0.011 * sin(2 * player.beat), time);
      return left;
    },
  };
}
function accessories(a, t) {
  const { umbrella, book, pose, open, sit } = a;
  const bob = 0.013 * sin(2 * pose.beat) * a.stride + 0.005 * sin(t * 1.44);
  holdBook(book, pose.left, Number(a.books), sit, bob, t);
  if (a.books) book.position.y += a.elevation;
  greeting(a.reaction, sit, a.room ?? 0, smoothstep(open, 0, 0.59), bob);
  umbrella.visible = open > 0.18;
  umbrella.position.set(0.201, 1.142 + bob, -0.337);
  const spread = smoothstep(open, 0.18, 0.82);
  umbrella.scale.set(spread, 1, spread);
  umbrella.rotation.set(0.227 + 0.03 * sin(1.8 * t), 0, 0.134 + 0.038 * sin(1.2 * t));
}
function render(ctx, a, time) {
  a.group.visible = !inLens(ctx.eye, a.group.position, a.group.visible);
  const range = dist(ctx.eye, a.group.position);
  if (range < 13 && !a.near && !ctx.built) {
    ctx.built = true;
    a.near = avatar(a.seedString);
    a.body.add(a.near.group);
  }
  const detailed = Boolean(a.near) && range < 14;
  if (a.near) a.near.group.visible = detailed;
  a.far.group.visible = !detailed;
  if (detailed) attend(ctx, a, time + a.phase);
  accessories(a, time + a.phase);
  if (detailed) {
    a.pose.elevation = a.near.group.position.y = a.elevation;
    a.near.update(time, false, 1 - smoothstep(a.sit, 0, 1), a.stride, a.pose);
  } else {
    a.far.group.position.y = a.elevation;
    a.far.update(a.sit, sin(a.pose.beat) * a.stride, a.books, a.open > 0.5);
  }
}
export function life(scene, { path, seats, move, free }) {
  const actors = [];
  const ctx = { scene, path, seats, move, free, actors, extra: [], equip: props(), player: { x: 0, z: 10 } };
  let roster;
  function update(people, seatIds, styles = {}) {
    roster = { people, seatIds, styles };
    readRoster(ctx, people, seatIds, styles);
  }
  function prepare(walk) {
    const old = ctx.partner;
    if (old?.id === walk?.id && old?.seed === walk?.seed) return;
    old?.dispose();
    ctx.partner = walk ? companion(scene, walk) : null;
    if (roster) readRoster(ctx, roster.people, roster.seatIds, roster.styles);
  }
  function obstacles(desks) {
    ctx.extra.length = 0;
    for (const d of desks) {
      if (!d.pose && abs(d.turn) <= 0.12) continue;
      ctx.extra.push(d.chair);
      if (!d.walking) ctx.extra.push(d.tag);
    }
  }
  const last = new T.Vector3();
  function tick(frame, desks = []) {
    const { time, dt, rain, eye, data, player } = frame;
    obstacles(desks);
    Object.assign(ctx, { rain, eye, data, frame, player: player ?? eye, routed: false, built: false });
    // First-person strafing decouples the camera and body from travel.
    // Predict crossings from actual displacement; ignore teleports.
    const moved = dist(last, ctx.player);
    ctx.heading = moved > 0.001 && moved <= dt * 6.1 ? face(last, ctx.player) : ctx.player.yaw;
    last.set(ctx.player.x, 0, ctx.player.z);
    ctx.partner?.tick(ctx, moved);
    if (ctx.partner?.placed) ctx.extra.push(ctx.partner.group.position);
    const elapsed = min(dt, 0.07);
    for (const a of actors) {
      walkCycle(ctx, a, elapsed);
      const p = a.group.position;
      p.y = ground(p.x, p.z);
      render(ctx, a, time);
    }
  }
  return {
    update,
    prepare,
    tick,
    get actors() {
      return ctx.partner?.placed ? [...actors, ctx.partner] : actors;
    },
  };
}
