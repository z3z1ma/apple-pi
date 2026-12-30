import { defs as D, sight } from "./charter.js";
const bound = (x) => Math.max(-87, Math.min(87, x));
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const hostile = (e, o) => o.owner && e.owner !== o.owner && o.kind !== "beacon";
function offset(i, n) {
  const cols = Math.ceil(Math.sqrt(n));
  const width = Math.min(cols, n - Math.floor(i / cols) * cols);
  return [((i % cols) - (width - 1) / 2) * 3.25, (Math.floor(i / cols) - (Math.ceil(n / cols) - 1) / 2) * 3.25];
}
export function formation(fleet, x, z, type, target, shift) {
  const mark = target && hostile(fleet[0], target) && target.visible ? target.id : null;
  const aim = mark ? "attack" : type;
  const slots = fleet.map((_, i) => offset(i, fleet.length));
  for (const e of fleet) {
    e.hold = false;
    if (!shift) e.orders = [];
    const start = e.orders.at(-1) ?? e;
    const nearest = slots.reduce((a, b) =>
      Math.hypot(start.x - x - a[0], start.z - z - a[1]) < Math.hypot(start.x - x - b[0], start.z - z - b[1]) ? a : b,
    );
    slots.splice(slots.indexOf(nearest), 1);
    e.orders.push({
      type: aim,
      x: bound(x + nearest[0]),
      z: bound(z + nearest[1]),
      target: mark,
      fromX: start.x,
      fromZ: start.z,
    });
  }
}
function face(e, dest, dt) {
  const delta = Math.atan2(dest.x - e.x, dest.z - e.z) - e.angle;
  const rot = Math.atan2(Math.sin(delta), Math.cos(delta));
  e.angle += Math.sign(rot) * Math.min(Math.abs(rot), dt * 4.6);
}
function steer(g, e, dest, dt) {
  const d = dist(e, dest);
  if (d < 0.2) return;
  face(e, dest, dt);
  const boost = e.owner === 1 && g.tech.includes("turbines") ? 1.35 : 1;
  const t = Math.min(1, (dt * D[e.kind].speed * boost * (e.boons?.nia > g.time ? 2 : 1)) / d);
  e.x += t * (dest.x - e.x);
  e.z += t * (dest.z - e.z);
}
function separate(g, e, dt) {
  for (const o of g.entities) {
    if (!o.ship || o === e) continue;
    const d = dist(e, o),
      gap = e.r + o.r + 0.24 - d;
    if (gap <= 0) continue;
    const angle = d === 0 ? e.id : Math.atan2(e.z - o.z, e.x - o.x);
    e.x = bound(e.x + Math.cos(angle) * gap * dt * 3);
    e.z = bound(e.z + Math.sin(angle) * gap * dt * 3);
  }
}
function sail(g, e, dt) {
  const order = e.orders[0];
  if (!order) return;
  if (dist(e, order) > 0.5) {
    steer(g, e, order, dt);
    return;
  }
  e.orders.shift();
  if (order.type === "patrol")
    e.orders.push({ ...order, x: order.fromX, z: order.fromZ, fromX: order.x, fromZ: order.z });
}
function weakest(g, e, r) {
  const candidates = g.entities.filter(
    (o) => o !== e && o.owner === e.owner && o.ship && o.hp < o.max && dist(e, o) < r,
  );
  return candidates.sort((a, b) => a.hp / a.max - b.hp / b.max)[0];
}
function repair(g, e, dt, emit) {
  const ally = weakest(g, e, 9);
  if (!ally) return;
  ally.hp = Math.min(ally.max, ally.hp + dt * (e.ship ? 14 : 6));
  if (e.healAt > g.time) return;
  e.healAt = g.time + 1;
  emit({ type: "heal", x: e.x, y: e.y || 3, z: e.z, owner: e.owner, to: ally, duration: 0.5, r: e.r });
}
function priority(e, o) {
  return dist(e, o) + (o.ship || D[o.kind].damage ? 0 : 6);
}
function targeted(g, e, order) {
  const t = order?.target && g.entities.find((o) => o.id === order.target);
  if (t && hostile(e, t) && dist(e, t) <= sight(e)) return t;
}
function seek(g, e) {
  const order = e.orders[0];
  const canChase = e.ship && !e.hold && order?.type !== "move";
  const radius = D[e.kind].range;
  const aggro = radius + (canChase ? 4 : 0);
  const explicit = targeted(g, e, order);
  if (explicit) return explicit;
  let best,
    score = Infinity;
  for (const o of g.entities) {
    if (!hostile(e, o) || dist(e, o) > aggro + o.r) continue;
    const p = priority(e, o);
    if (p < score) {
      best = o;
      score = p;
    }
  }
  return best;
}
function fire(g, e, target, emit) {
  const heavy = e.kind === "dreadnought";
  const duration = dist(e, target) / (heavy ? 15 : 29) + 0.06;
  const type = heavy ? "heavy" : "shot";
  emit({ type, x: e.x, y: e.y || 3, z: e.z, r: e.r, owner: e.owner, to: target, duration });
  e.cool = D[e.kind].reload;
  const damage = salvo(g, e, target, heavy);
  g.shots.push({ wait: duration, damage, owner: e.owner, target: target.id, heavy });
}
function salvo(g, e, target, heavy) {
  let damage = D[e.kind].damage;
  if (e.owner === 1 && g.tech.includes("gunnery")) damage *= 1.3;
  if (e.kind === "scout" && target.kind === "tender") damage *= 2;
  if (e.kind === "frigate" && target.kind === "scout") damage *= 2;
  if (heavy && !target.ship) damage *= 2;
  return damage;
}
function aim(g, e, t, dt, emit) {
  const close = dist(e, t) <= D[e.kind].range + t.r;
  if (close && e.cool <= 0) fire(g, e, t, emit);
  if (!e.ship || e.hold || e.orders[0]?.type === "move") return false;
  if (close) face(e, t, dt);
  else steer(g, e, t, dt);
  return true;
}
// Tenders stay off the firing line on an attack route, following damaged allies.
function escort(g, e, dt) {
  if (e.kind !== "tender" || e.orders[0]?.type !== "attack") return false;
  const patient = weakest(g, e, 15);
  if (!patient) return false;
  if (dist(e, patient) > 7) steer(g, e, patient, dt);
  return true;
}
function target(g, e, dt, emit) {
  if (e.kind === "tender" || e.kind === "citadel") repair(g, e, dt, emit);
  e.cool -= dt * (e.boons?.sora > g.time ? 2 : 1);
  const t = D[e.kind].damage && seek(g, e);
  if (e.kind === "tower") e.turretAngle = t ? Math.atan2(t.x - e.x, t.z - e.z) : null;
  return t && aim(g, e, t, dt, emit);
}
export function engage(g, e, dt, emit) {
  const busy = target(g, e, dt, emit) || escort(g, e, dt);
  if (e.ship) {
    if (!busy) sail(g, e, dt);
    separate(g, e, dt);
  }
}
function hurt(g, e, damage) {
  e.hp -= damage * (e.boons?.irio > g.time ? 0.5 : 1);
}
function impact(g, s, emit) {
  const e = g.entities.find((o) => o.id === s.target);
  if (!e || !hostile(s, e)) return;
  emit({ type: "hit", heavy: s.heavy, x: e.x, y: e.y || 1, z: e.z, r: e.r, owner: e.owner });
  hurt(g, e, s.damage);
  if (!s.heavy) return;
  for (const o of g.entities) if (o !== e && hostile(s, o) && dist(e, o) < 3) hurt(g, o, s.damage * 0.5);
}
export function resolve(g, dt, emit) {
  for (const s of g.shots) {
    s.wait -= dt;
    if (s.wait <= 0) impact(g, s, emit);
  }
  g.shots = g.shots.filter((s) => s.wait > 0);
}
