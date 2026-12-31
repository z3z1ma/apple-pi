import { ground } from "./garden-plan.js";
import * as T from "./graphics.js";
import { avatar, wardrobe, appearance } from "./avatar.js";
import { props, distant, notebook } from "./life-art.js";
import { delta, depart, dist, exposed, face, spawn, walk } from "./life-routes.js";

const { sin, abs, min, max } = Math;
const { lerp, damp, smoothstep } = T.MathUtils;
const limit = 18;

function grip() {
  return {
    elbow: new T.Vector3(),
    wrist: new T.Vector3(),
    rotation: new T.Quaternion(),
    weight: 0,
  };
}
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
  const aim = face(start, { x: random() * 14 - 7, z: random() * 12 - 6 });
  group.position.set(start.x, 0, start.z);
  group.rotation.y = aim;
  const body = new T.Group();
  group.add(body);
  const pose = {
    beat: style.phase,
    look: 0,
    nod: 0,
    right: grip(),
    left: grip(),
  };
  const far = distant(body, style);
  ctx.scene.add(group);
  return {
    seedString,
    person,
    id: person.id,
    group,
    body,
    pose,
    far,
    random,
    aim,
    phase: style.phase,
    tempo: style.tempo,
    greeting: index % 4,
    hello: 0,
    palm: new T.Euler(),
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
  const present = new Set(ctx.actors.map((a) => a.id));
  const rank = (p) =>
    Number(p.working) * 8 + Number(p.state === "waiting") * 4 + Number(!p.held) * 2 + Number(present.has(p.id));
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

function canSee(ctx, p) {
  const q = ctx.player;
  return dist(ctx.move(p.x, p.z, q.x - p.x, q.z - p.z), q) < 0.09;
}
function greet(ctx, a, p) {
  if (!a.seat && a.wait > 0) {
    const partner = ctx.actors.find((b) => (b.id === a.friend || b.friend === a.id) && dist(p, b.group.position) < 2.3);
    if (partner) a.aim = face(p, partner.group.position);
    if (dist(p, ctx.player) < 2.15 && canSee(ctx, p)) a.aim = face(p, ctx.player);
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
  a.elevation = (a.seat.y - 0.46) * sit;
}
function shelter(ctx, a) {
  const p = a.group.position;
  if (ctx.rain <= 0.23 || !exposed(p) || a.sit) return 0;
  if (ctx.actors.some((b) => b !== a && dist(p, b.group.position) < 1.53)) return 0;
  // Fold before arriving at a door, wall or tree. Probe around the canopy
  // only during rain, using the same metre-scale clearance as route finding.
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4;
    if (!ctx.free(p.x + 0.55 * sin(angle), p.z + 0.55 * Math.cos(angle))) return 0;
  }
  return 1;
}
function walkCycle(ctx, a, dt) {
  const moved = a.route ? walk(ctx, a, dt) : 0;
  if (!a.route) rest(ctx, a, dt);
  const yaw = a.group.rotation.y;
  a.group.rotation.y += delta(yaw, a.aim) * (1 - Math.exp(-dt * 7));
  a.stride = damp(a.stride, min(1.33, moved / max(0.001, dt)), 12, dt);
  a.pose.beat += moved * (6.8 + 0.54 * (a.tempo - 1));
  a.open = damp(a.open, shelter(ctx, a), 9, dt);
}
function hello(ctx, a, dt, toPlayer) {
  const p = a.group.position,
    d = dist(p, ctx.player);
  const notice = d < 3.4 && abs(toPlayer) < 1.25 && !a.sit && canSee(ctx, p);
  if (d > 4.6) a.hello = 0;
  if (notice && a.hello === 0 && !ctx.reduced) a.hello = 1.46;
  if (a.hello > 0) a.hello = a.hello <= dt ? -1 : a.hello - dt;
  return notice;
}
function attend(ctx, a, t, dt) {
  const p = a.group.position;
  const yaw = a.group.rotation.y;
  const toPlayer = delta(yaw, face(p, ctx.player));
  const notice = hello(ctx, a, dt, toPlayer);
  const listening = Boolean(a.friend) && !a.route;
  const glance = notice ? toPlayer : delta(yaw, a.aim) * 0.43;
  a.pose.look = damp(a.pose.look, T.MathUtils.clamp(glance, -0.66, 0.66), 5, dt);
  const nod = listening || notice ? 0.089 * sin(4.4 * t) * max(0, sin(1.1 * t)) ** 4 : 0;
  const bow = a.greeting === 0 ? smoothstep(a.hello, 0, 0.68) * smoothstep(1.46 - a.hello, 0, 0.67) : 0;
  a.pose.nod = nod - 0.27 * bow - (a.books ? 0.23 : 0.085) * a.sit;
}
// A brief greeting on approach; don't keep waving at someone standing there.
function gesture(a, t, bob) {
  const { right } = a.pose;
  const wave = smoothstep(a.hello, 0, 0.43) * smoothstep(1.46 - a.hello, 0, 0.49) * (1 - a.sit);
  const lift = a.greeting === 0 ? 0 : wave * (1 - smoothstep(a.open, 0, 0.33));
  const carry = smoothstep(a.open, 0, 0.59);
  const wag = sin(t * 10 * a.tempo);
  right.weight = Math.max(lift, carry);
  if (lift > carry) {
    const high = a.greeting === 1 ? 0.081 : 0;
    const tilt = a.greeting === 2 ? 0.12 : 0.34;
    right.elbow.set(0.299, 1.083 + high, -0.127);
    right.wrist.set(0.32 + wag * 0.032, 1.351 + high, -0.178);
    a.palm.set(3.07, 0.07, tilt * wag, "YXZ");
  } else {
    right.elbow.set(0.279, 1, -0.056);
    right.wrist.set(0.225, 1.111 + bob, -0.287);
    a.palm.set(2.19, 0.31, 0, "YXZ");
  }
  right.rotation.setFromEuler(a.palm);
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
  gesture(a, t, bob);
  umbrella.visible = open > 0.18;
  umbrella.position.set(0.201, 1.142 + bob, -0.337);
  const spread = smoothstep(open, 0.18, 0.82);
  umbrella.scale.set(spread, 1, spread);
  umbrella.rotation.set(0.227 + 0.03 * sin(1.8 * t), 0, 0.134 + 0.038 * sin(1.2 * t));
}
function render(ctx, a, time, dt) {
  const range = dist(ctx.eye, a.group.position);
  if (range < 13 && !a.near && !ctx.built) {
    ctx.built = true;
    a.near = avatar(a.seedString);
    a.body.add(a.near.group);
  }
  const detailed = Boolean(a.near) && range < 14;
  if (a.near) a.near.group.visible = detailed;
  a.far.group.visible = !detailed;
  if (detailed) attend(ctx, a, time + a.phase, dt);
  accessories(a, time + a.phase);
  if (detailed) {
    a.near.group.position.y = a.elevation;
    a.near.update(time, false, 1 - smoothstep(a.sit, 0, 1), a.stride, a.pose);
  } else {
    a.far.group.position.y = a.elevation;
    a.far.update(a.sit, sin(a.pose.beat) * a.stride, a.books, a.open > 0.5);
  }
}
export function life(scene, { path, seats, move, free }) {
  const actors = [];
  const ctx = { scene, path, seats, move, free, actors, extra: [], equip: props(), player: { x: 0, z: 10 } };
  function update(people, seatIds, styles = {}) {
    readRoster(ctx, people, seatIds, styles);
  }
  function tick({ time, dt, rain, eye, data, player, reduced }, desks = []) {
    ctx.extra.length = 0;
    for (const d of desks) if (d.pose) ctx.extra.push(d.chair, d.tag);
    Object.assign(ctx, { rain, eye, data, reduced, player: player ?? eye, routed: false, built: false });
    const elapsed = min(dt, 0.07);
    for (const a of actors) {
      walkCycle(ctx, a, elapsed);
      const p = a.group.position;
      p.y = ground(p.x, p.z);
      render(ctx, a, time, elapsed);
    }
  }
  return { update, tick, actors };
}
