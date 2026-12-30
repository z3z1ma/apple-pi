import { captains, embark, rally } from "./captains.js";
import { defs as D, sight } from "./charter.js";
import { opposition } from "./admiral.js";
import { engage, resolve, formation } from "./fleet-orders.js";

const chart = [
  ["Solenne", 0, 0, 16],
  ["Apricot Quay", -31, 14, 10],
  ["Glassgarden", 23, 27, 11],
  ["Oriel", -45, -24, 12],
  ["Stormglass", -12, -39, 9],
  ["Mallow Bay", -13, 57, 12],
  ["Eastwind", 51, 2, 11],
  ["Saffron Steps", -52, 48, 9],
  ["The Narrows", 26, -33, 13],
  ["Vesper", 57, -59, 16],
];
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const standing = (e) => e.progress >= 1 && e.hp > 0;
function island([name, x, z, r], id, peace) {
  const owner = id === 0 ? 1 : !peace && id >= 8 ? 2 : 0;
  return {
    id,
    name,
    x,
    z,
    r,
    owner,
    seen: id === 0,
    capture: owner === 1 ? 100 : owner === 2 ? -100 : 0,
    resource: id % 2 ? "ore" : "aether",
  };
}
function create(g, kind, owner, x, z, islandId, complete = true) {
  const d = D[kind],
    ship = !!d.speed;
  const max = d.hp * (ship && owner === 1 && g.tech.includes("plating") ? 1.25 : 1);
  const e = {
    id: ++g.serial,
    kind,
    owner,
    x,
    z,
    y: ship ? 3.65 + (g.serial % 4) * 0.32 : 0,
    angle: ship ? Math.PI * 0.68 : 0,
    hp: complete ? max : max * 0.18,
    max,
    r: d.r,
    ship,
    visible: owner === 1,
    progress: complete ? 1 : 0,
    queue: [],
    orders: [],
    hold: false,
    island: islandId,
    cool: 0,
  };
  embark(g, e);
  g.entities.push(e);
  return e;
}
export function campaign(difficulty = "normal") {
  const peace = difficulty === "peace";
  const g = {
    version: 1,
    serial: 0,
    time: 0,
    ore: 370,
    aether: 155,
    tech: [],
    entities: [],
    shots: [],
    islands: chart.map((p, i) => island(p, i, peace)),
    result: "",
    difficulty,
    raid: { easy: 300, normal: 180, hard: 90, peace: null }[difficulty],
  };
  for (const i of g.islands)
    create(g, i.id === 0 || (!peace && i.id === 9) ? "citadel" : "beacon", i.owner, i.x, i.z, i.id);
  create(g, "mill", 1, -6, -3, 0);
  create(g, "spire", 1, 4, -5, 0);
  create(g, "shipyard", 1, 6.6, 1, 0);
  create(g, "tower", 1, -5, 4, 0);
  create(g, "scout", 1, -7, 10);
  create(g, "frigate", 1, -1, 12);
  create(g, "frigate", 1, 5, 13);
  if (!peace) {
    create(g, "shipyard", 2, 63, -62, 9);
    create(g, "tower", 2, 52, -54, 9);
    create(g, "tower", 2, 30, -36, 8);
    create(g, "frigate", 2, 53, -51);
    create(g, "frigate", 2, 60, -51);
  }
  survey(g);
  return g;
}
const visible = (g, x, z) => g.entities.some((e) => e.owner === 1 && dist(e, { x, z }) < sight(e));
function produce(g, e) {
  if (e.ship) g.supply++;
  if (e.kind === "shipyard") g.supply += e.queue.length;
  if (!standing(e)) return;
  const resource = g.islands[e.island]?.resource;
  if (e.kind === "shipyard") g.cap += 5;
  if (e.kind === "mill") g.income.ore += resource === "ore" ? 2 : 1;
  if (e.kind === "spire") g.income.aether += resource === "aether" ? 1.2 : 0.6;
}
function survey(g) {
  g.income = { ore: 0.8, aether: 0.32 };
  g.cap = 6;
  g.supply = 0;
  for (const e of g.entities) {
    e.visible = e.owner === 1 || visible(g, e.x, e.z);
    if (e.owner === 1) produce(g, e);
  }
  for (const i of g.islands) if (!i.seen) i.seen = visible(g, i.x, i.z);
  goals(g);
}
function goals(g) {
  const n = g.islands.filter((i) => i.owner === 1).length;
  const enemy = g.entities.some((e) => e.kind === "citadel" && e.owner === 2);
  g.objective =
    n < 6 ? `Hold six isles · ${n}/6` : enemy ? "Break the Vesper citadel · Northeast" : "The Sunward Sea is yours";
  if (!enemy && n >= 6 && !g.endless) g.result = "win";
  if (!g.entities.some((e) => e.kind === "citadel" && e.owner === 1)) g.result = "lose";
}
function requirements(g, e, k) {
  const d = D[k];
  if (d.speed && g.supply >= g.cap) return "Build a shipyard for more berths";
  if (k === "dreadnought" && !g.entities.some((b) => b.kind === "academy" && b.owner === 1 && standing(b)))
    return "Build an academy first";
  if (d.hp && !d.speed) return "";
  return producer(e, d.speed ? "shipyard" : "academy");
}
function producer(e, kind) {
  if (e?.kind !== kind || e.owner !== 1) return `Select an allied ${D[kind].name.toLowerCase()}`;
  if (!standing(e)) return "Under construction";
  if (e.queue.length >= 5) return "Production line full";
  return "";
}
function reason(g, e, k) {
  const d = D[k];
  if (g.tech.includes(k)) return "Already researched";
  if (!d.hp && g.entities.some((b) => b.owner === 1 && b.queue.some((job) => job.kind === k))) return "Research queued";
  if (g.ore < d.ore) return `Need ${Math.ceil(d.ore - g.ore)} more ore`;
  if (g.aether < d.aether) return `Need ${Math.ceil(d.aether - g.aether)} more aether`;
  return requirements(g, e, k);
}
function site(g, k, x, z) {
  return g.islands.find((i) => dist(i, { x, z }) + D[k].r <= 0.78 * i.r);
}
function placement(g, k, x, z) {
  const i = site(g, k, x, z);
  if (i?.owner !== 1) return "Build on open land inside a claimed island";
  const structures = g.entities.filter((e) => e.island === i.id);
  if (structures.some((e) => dist(e, { x, z }) < e.r + D[k].r + 0.45)) return "Leave space between structures";
  const limit = { tower: 2, spire: 1, mill: 1 }[k] ?? Infinity;
  if (structures.filter((e) => e.kind === k).length >= limit) return `${D[k].name} limit reached on ${i.name}`;
  return reason(g, null, k);
}
function spend(g, k, factor = 1) {
  g.ore -= D[k].ore * factor;
  g.aether -= D[k].aether * factor;
}
function event(e, type) {
  return { type, x: e.x, y: e.y, z: e.z, r: e.r, owner: e.owner };
}
function research(g, k) {
  g.tech.push(k);
  if (k === "plating")
    for (const e of g.entities.filter((o) => o.ship && o.owner === 1)) {
      e.max *= 1.25;
      e.hp *= 1.25;
    }
}
function launch(g, e, k) {
  const a = g.serial * 2.4;
  const ship = create(g, k, 1, e.x + Math.cos(a) * 4, e.z + Math.sin(a) * 4);
  ship.orders = e.orders.map((o) => ({ ...o }));
}
function progress(g, e, dt, emit, notify) {
  if (!standing(e)) {
    const advance = Math.min(1 - e.progress, dt / D[e.kind].time);
    e.progress += advance;
    e.hp += advance * 0.82 * e.max;
    if (e.progress >= 1) emit(event(e, "complete"));
    return;
  }
  const job = e.queue[0];
  if (!job) return;
  job.progress += dt / D[job.kind].time;
  if (job.progress < 1) return;
  e.queue.shift();
  if (e.kind === "academy") research(g, job.kind);
  else launch(g, e, job.kind);
  emit(event(e, e.kind === "academy" ? "research" : "train"));
  notify(`${D[job.kind].name} ready · ${g.islands[e.island].name}`);
}
function claimant(g, i) {
  const nearby = g.entities.filter((e) => dist(e, i) <= i.r * 0.7 && e.ship);
  const owner = nearby[0]?.owner;
  if (!owner || nearby.some((e) => e.owner !== owner)) return 0;
  const defended = g.entities.some(
    (e) => e.island === i.id && e.owner !== owner && ["tower", "citadel"].includes(e.kind),
  );
  return defended ? 0 : owner;
}
function transfer(g, i, owner, emit, notify) {
  const lost = i.owner === 1;
  i.owner = owner;
  for (const e of g.entities.filter((b) => b.island === i.id)) {
    e.owner = owner;
    e.queue = [];
    e.orders = [];
  }
  if (owner === 1 || lost) {
    emit(event(i, "capture"));
    notify(`${i.name} · ${lost ? "lost to Vesper" : "claimed · construction available"}`);
  }
}
function influence(g, i, dt, emit, notify) {
  const side = claimant(g, i);
  const target = side || i.owner;
  const goal = target === 1 ? 100 : target === 2 ? -100 : 0;
  const step = (side ? 10 : 4) * dt;
  i.capture += Math.min(step, Math.max(-step, goal - i.capture));
  if (side && side !== i.owner && i.capture === goal) transfer(g, i, side, emit, notify);
}
function casualties(g, emit, notify) {
  for (const e of g.entities.filter((o) => o.hp <= 0)) {
    emit(event(e, "boom"));
    if (e.captain) notify(`${captains[e.captain].name} rescued · Commission a ${D[e.kind].name} to return to duty`);
    if (e.owner === 1 && !e.ship) notify(`${D[e.kind].name} lost · ${g.islands[e.island].name}`);
    if (e.kind === "citadel") create(g, "beacon", e.owner, e.x, e.z, e.island);
  }
  g.entities = g.entities.filter((e) => e.hp > 0);
}
function update(g, dt, emit, notify) {
  g.time += dt;
  g.ore += dt * g.income.ore;
  g.aether += dt * g.income.aether;
  if (g.difficulty !== "peace")
    opposition(g, dt, {
      spawn: (k, x, z, i) => create(g, k, 2, x, z, i, !!D[k].speed),
      send: fleetSend,
      warn: (text) => {
        emit({ type: "alert" });
        notify(text);
      },
    });
  resolve(g, dt, emit);
  casualties(g, emit, notify);
  for (const e of g.entities) {
    if (!e.ship) progress(g, e, dt, emit, notify);
    if (standing(e)) engage(g, e, dt, emit);
  }
  for (const i of g.islands) influence(g, i, dt, emit, notify);
  survey(g);
  if (g.result) emit({ type: g.result });
}
function fleetSend(fleet, x, z) {
  formation(fleet, x, z, "attack", null, false);
}
function issue(api, x, z, target, shift) {
  const { game: g, selection: s, mode: m } = api;
  const own = s.filter((e) => e.owner === 1);
  const ships = own.filter((e) => e.ship);
  if (m && D[m]) {
    const error = placement(g, m, x, z);
    if (error) return error;
    spend(g, m);
    const e = create(g, m, 1, x, z, site(g, m, x, z).id, false);
    api.emit(event(e, "build"));
    if (!shift) api.select([e]);
    return "";
  }
  const fleet = ships.length ? ships : own.filter((e) => e.kind === "shipyard");
  if (!fleet.length) return "Select a fleet or shipyard";
  formation(fleet, x, z, m || "attack", target, shift);

  api.emit({ type: "order", x, y: 0, z, owner: 1, r: 1 });
  return "";
}
function enqueue(api, k) {
  const e = api.selection[0],
    g = api.game;
  const error = reason(g, e, k);
  if (error) return error;
  spend(g, k);
  e.queue.push({ kind: k, progress: 0 });
  survey(g);
  api.play("order");
  return "";
}
export function simulation(api, save = () => {}) {
  const fail = (error) => {
    if (error) {
      api.toast(error);
      api.play("error");
    }
    return !!error;
  };
  api.defs = D;
  api.visible = (x, z) => visible(api.game, x, z);
  api.reason = (k) => reason(api.game, api.selection[0], k);
  api.placement = (k, x, z) => placement(api.game, k, x, z);
  api.order = (x, z, target, shift) => {
    if (fail(issue(api, x, z, target, shift))) return;
    if (!shift) api.setMode("");
    if (api.paused) save();
  };
  const queue = (k) => fail(enqueue(api, k));
  return {
    tick: (dt) => update(api.game, dt, api.emit, api.toast),
    rally: (id) => rally(api, id),
    train: queue,
    research: queue,
    cancel: (index) => {
      const e = api.selection[0];
      if (e?.owner !== 1) return;
      const [job] = e.queue.splice(index, 1);
      if (job) spend(api.game, job.kind, -1);
      survey(api.game);
    },
    stop: () => {
      for (const e of api.selection.filter((o) => o.owner === 1)) {
        e.orders = [];
        e.hold = false;
      }
    },
    hold: () => {
      const ships = api.selection.filter((o) => o.owner === 1 && o.ship);
      const hold = ships.some((e) => !e.hold);
      for (const e of ships) {
        e.orders = [];
        e.hold = hold;
      }
    },
    fleet: () => api.select(api.game.entities.filter((e) => e.ship && e.owner === 1)),
  };
}
