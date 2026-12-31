import { ground } from "./garden-plan.js";
import * as T from "./graphics.js";
import { avatar, wardrobe } from "./avatar.js";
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
function character(ctx, person) {
  const style = wardrobe(person.id);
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
  pose.left.rotation.setFromEuler(new T.Euler(0.98, -1.57, 0, "YXZ"));
  const far = distant(body, style);
  ctx.scene.add(group);
  return {
    person,
    id: person.id,
    group,
    body,
    pose,
    far,
    random,
    aim,
    phase: style.phase,
    hello: 0,
    palm: new T.Euler(),
    pace: 1.06 + random() * 0.34,
    favorite: Math.floor(random() * 6),
    wait: random() ** 3 * 5,
    speed: 0,
    stride: 0,
    sit: 0,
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
function readRoster(ctx, people, seatIds) {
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
    if (!person) {
      dispose(actor);
      ctx.actors.splice(i, 1);
      continue;
    }
    if (person.working && !actor.person.working) actor.wait = min(actor.wait, 1.2);
    actor.person = person;
  }
  for (const p of selected) {
    if (present.has(p.id)) continue;
    const actor = character(ctx, p);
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
  if (!a.sit) a.anchor = p.clone();
  a.sit = T.MathUtils.clamp(a.sit + (a.wait > 0 ? dt : -dt) * 1.34, 0, 1);
  const sit = smoothstep(a.sit, 0, 1);
  p.set(lerp(a.anchor.x, a.seat.x, sit), 0, lerp(a.anchor.z, a.seat.z, sit));
  a.body.position.y = (a.seat.y - 0.46) * sit;
}
function walkCycle(ctx, a, dt) {
  const moved = a.route ? walk(ctx, a, dt) : 0;
  if (!a.route) rest(ctx, a, dt);
  const yaw = a.group.rotation.y;
  a.group.rotation.y += delta(yaw, a.aim) * (1 - Math.exp(-dt * 7));
  a.stride = damp(a.stride, min(1.33, moved / max(0.001, dt)), 12, dt);
  a.pose.beat += moved * 6.8;
  const target = exposed(a.group.position) && ctx.rain > 0.23 ? 1 : 0;
  a.open = damp(a.open, target, 6, dt);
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
  a.pose.nod = nod + 0.15 * a.sit * Number(a.person.working);
}
// A brief greeting on approach; don't keep waving at someone standing there.
function gesture(a, t, bob) {
  const { right } = a.pose;
  const wave = smoothstep(a.hello, 0, 0.43) * smoothstep(1.46 - a.hello, 0, 0.49) * (1 - a.sit);
  const lift = wave * (1 - smoothstep(a.open, 0, 0.33));
  const carry = smoothstep(a.open, 0, 0.59);
  const wag = sin(t * 10);
  right.weight = Math.max(lift, carry);
  if (lift > carry) {
    right.elbow.set(0.352, 1.083, -0.114);
    right.wrist.set(0.386 + wag * 0.047, 1.365, -0.167);
    a.palm.set(3.07, 0.07, 0.32 * wag, "YXZ");
  } else {
    right.elbow.set(0.279, 1, -0.056);
    right.wrist.set(0.225, 1.111 + bob, -0.287);
    a.palm.set(2.19, 0.31, 0, "YXZ");
  }
  right.rotation.setFromEuler(a.palm);
}
function holdBook(book, left, weight, sit, bob, t) {
  left.weight = weight;
  left.elbow.set(-0.251, 0.99 - 0.315 * sit, 0.094);
  left.wrist.set(-0.26, 0.833 - 0.27 * sit + bob, -0.142);
  book.visible = !!weight;
  book.position.set(-0.198, 0.893 - 0.27 * sit + bob, -0.023);
  book.rotation.x = -0.18 + 0.042 * sin(1.5 * t);
}
export function satchel() {
  const book = notebook("#d56338"),
    left = grip();
  left.rotation.setFromEuler(new T.Euler(0.98, -1.57, 0, "YXZ"));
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
  gesture(a, t, bob);
  umbrella.visible = open > 0.18;
  umbrella.position.set(0.201, 1.142 + bob, -0.337);
  umbrella.scale.setScalar(smoothstep(open, 0.18, 0.82));
  umbrella.rotation.set(0.227 + 0.03 * sin(1.8 * t), 0, 0.134 + 0.038 * sin(1.2 * t));
}
function render(ctx, a, time, dt) {
  const range = dist(ctx.eye, a.group.position);
  if (range < 13 && !a.near && !ctx.built) {
    ctx.built = true;
    a.near = avatar(a.id);
    a.body.add(a.near.group);
  }
  const detailed = Boolean(a.near) && range < 14;
  if (a.near) a.near.group.visible = detailed;
  a.far.group.visible = !detailed;
  if (detailed) attend(ctx, a, time + a.phase, dt);
  accessories(a, time + a.phase);
  if (detailed) {
    a.near.update(time, false, 1 - smoothstep(a.sit, 0, 1), a.stride, a.pose);
  } else a.far.update(a.sit, sin(a.pose.beat) * a.stride, a.books, a.open > 0.5);
}
export function life(scene, { path, seats, move, free }) {
  const actors = [];
  const ctx = { scene, path, seats, move, free, actors, equip: props(), player: { x: 0, z: 10 } };
  function update(people, seatIds) {
    readRoster(ctx, people, seatIds);
  }
  function tick({ time, dt, rain, eye, data, player, reduced }) {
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
