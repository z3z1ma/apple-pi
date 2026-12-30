import { defs, sight } from "./charter.js";

// The Crown pays its crews and fortifies its ports from one treasury. A captured
// windrose cuts both the reach of the next sortie and the rate of replacements.
const doctrine = {
  easy: { income: 2, islands: 3, explore: 160, academy: 650, interval: 245, min: 190, max: 5 },
  normal: { income: 3, islands: 4, explore: 80, academy: 355, interval: 170, min: 125, max: 7 },
  hard: { income: 4.7, islands: 5, explore: 50, academy: 215, interval: 115, min: 90, max: 9 },
};
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const near = (p) => (a, b) => distance(a, p) - distance(b, p);
const price = (kind) => defs[kind].ore + defs[kind].aether;
const living = (e) => e.hp > 0;

function observe(g, own) {
  const { ai, time } = g;
  const seen = (point) => own.some((e) => distance(e, point) <= sight(e));
  for (const port of g.islands) {
    if (port.owner === 2 || ai.chart[port.id] === 2 || seen(port)) ai.chart[port.id] = port.owner;
  }
  const contacts = g.entities.filter((e) => e.owner === 1 && living(e) && seen(e));
  // Retain types, not positions. A vanished ship may still be afloat.
  for (const e of contacts) ai.reports[e.id] = { kind: e.kind, time };
  for (const [id, report] of Object.entries(ai.reports)) {
    if (time - report.time > 150) delete ai.reports[id];
  }
  return contacts.filter((e) => e.ship);
}

function needSiege(own, observed, siege, line) {
  if (!own.some((e) => e.kind === "academy" && e.progress >= 1)) return false;
  const massed = observed("tower") >= 2 || observed("frigate") >= 4;
  return !siege || (massed && siege < 2 && line >= 3);
}

function planHull({ ai, fleet, own }) {
  const count = (kind) => fleet.filter((e) => e.kind === kind).length;
  const observed = (kind) => Object.values(ai.reports).filter((r) => r.kind === kind).length;
  const line = count("frigate");
  if (line < 2) return "frigate";
  if (observed("tender") && !count("scout")) return "scout";
  const siege = count("dreadnought");
  if (needSiege(own, observed, siege, line)) return "dreadnought";
  if (observed("scout") >= 2 && line < 4) return "frigate";
  if (line + siege >= 3 && !count("tender")) return "tender";
  return "frigate";
}

function shipwright({ ai, own, time, fleet, cmd, policy }, saving) {
  const yard = own.find((e) => e.kind === "shipyard" && e.island === 9);
  if (!yard) {
    ai.order = null;
    return;
  }
  if (yard.progress < 1) return;
  if (ai.order) {
    if (time >= ai.order.ready) {
      cmd.spawn(ai.order.kind, yard.x, yard.z + 3);
      ai.order = null;
    }
    return;
  }
  const berths = Math.min(11, policy.islands + 1 + Math.floor(time / 165));
  if (fleet.length >= berths) return;
  const kind = planHull({ ai, fleet, own });
  if (ai.gold < price(kind) || (saving && fleet.length >= 3)) return;
  ai.gold -= price(kind);
  ai.order = { kind, ready: time + defs[kind].time };
}

// Look for a free site on the inner ring, starting on the side facing the Sun Court.
// Return true only when we need to bank the next few shipments for a building.
function works({ ai, cmd, own }, port, kind) {
  if (ai.gold < price(kind)) return true;
  const offset = Math.atan2(-port.z, -port.x);
  for (let i = 0; i < 12; i++) {
    const angle = offset + (i * Math.PI) / 6;
    const x = port.x + Math.cos(angle) * port.r * 0.5;
    const z = port.z + Math.sin(angle) * port.r * 0.5;
    if (own.some((e) => !e.ship && distance(e, { x, z }) < e.r + defs[kind].r + 0.7)) continue;
    cmd.spawn(kind, x, z, port.id);
    ai.gold -= price(kind);
    return;
  }
}

function construction(ctx) {
  const { own, capital, policy, contacts, time } = ctx;
  const safe = (p) => !contacts.some((e) => distance(e, p) < p.r + 7);
  const has = (p, kind) => own.some((e) => e.island === p.id && e.kind === kind);
  if (safe(capital)) {
    if (!has(capital, "shipyard")) return works(ctx, capital, "shipyard");
    if (time >= policy.academy && !has(capital, "academy")) return works(ctx, capital, "academy");
  }
  return fortify(ctx, safe);
}
function fortify({ ports, capital, policy, time, own, ai, cmd }, safe) {
  for (const p of ports) {
    const bastion = p === capital && policy === doctrine.hard && time >= 145;
    if (own.filter((e) => e.island === p.id && e.kind === "tower").length >= (bastion ? 2 : 1)) {
      delete ai.unfortified[p.id];
      continue;
    }
    if (!safe(p)) continue;
    ai.unfortified[p.id] ??= time;
    if (time - ai.unfortified[p.id] < 30) continue;
    return works({ ai, own, cmd }, p, "tower");
  }
}

function send(ctx, ships, port, seconds) {
  ctx.cmd.send(ships, port.x, port.z);
  for (const ship of ships) ctx.ai.missions[ship.id] = { until: ctx.time + seconds, port: port.id };
}

function available({ fleet, ai, time, ports }) {
  for (const [id, mission] of Object.entries(ai.missions)) {
    if (time >= mission.until || ports.some((p) => p.id === mission.port)) delete ai.missions[id];
  }
  return fleet.filter((e) => !ai.missions[e.id]);
}

function explore(ctx, ships) {
  const { ports, policy, ai, islands, time, capital } = ctx;
  if (time < ai.explore || ports.length >= policy.islands || ships.length < 2) return;
  const options = islands.filter((p) => !ai.chart[p.id] && distance(p, capital) < 110);
  const cost = (p) => Math.min(...ports.map((base) => distance(p, base))) + (ai.visits[p.id] ?? 0) * 40;
  const target = options.sort((a, b) => cost(a) - cost(b))[0];
  if (!target) return;
  const scout =
    ships.find((e) => e.kind === "scout") ?? ships.filter((e) => e.kind === "frigate").sort(near(target))[0];
  if (!scout) return;
  ai.explore = time + policy.explore * 2;
  ai.visits[target.id] = (ai.visits[target.id] ?? 0) + 1;
  send(ctx, [scout], target, 65);
}

function raidTarget({ ai, islands, capital }) {
  // Strike exposed colonies on alternate raids, but only after finding them.
  if (ai.wave % 2 === 0) return islands[0];
  return (
    islands
      .slice(1)
      .filter((p) => ai.chart[p.id] === 1)
      .sort(near(capital))[0] ?? islands[0]
  );
}

function launch(ctx, ships) {
  const { ai, policy, cmd, g } = ctx;
  const target = raidTarget(ctx);
  const count = Math.min(policy.max, 2 + Math.floor(ai.wave * (policy === doctrine.hard ? 1 : 0.8)));
  const ready = ships.filter((e) => e.hp >= e.max * 0.6).sort(near(target));
  const combat = ready.filter((e) => e.kind !== "tender");
  const force = combat.slice(0, Math.min(count, Math.max(2, combat.length - 1)));
  if (force.length < 2) {
    g.raid = 45;
    return;
  }
  const tender = ready.find((e) => e.kind === "tender");
  if (tender && count >= 4) force.splice(count - 1, 1, tender);
  send(ctx, force, target, 90);
  cmd.warn(`Vesper raid · ${force.length} ships bound for ${target.name}`);
  g.raid = Math.max(policy.min, policy.interval - ai.wave * 8);
  ai.wave++;
}

function patrol(ctx, ships) {
  const { ports, capital, contacts, cmd, g } = ctx;
  const threatened = ports.filter((p) => contacts.some((e) => distance(e, p) < p.r + 7)).sort(near(capital))[0];
  const front = ports.slice().sort(near(raidTarget(ctx)))[0];
  // Muster before the raid so the vanguard is not fighting alone a sea away.
  const muster = g.raid <= 25;
  const guards = ships
    .slice()
    .sort(near(capital))
    .slice(0, Math.floor(ships.length / 3));
  for (const [i, ship] of ships.entries()) {
    const deploy = (muster || i % 2) && ship.hp >= ship.max * 0.8;
    const p = guards.includes(ship) ? capital : (threatened ?? (deploy ? front : capital));
    if (distance(ship, p) < p.r * 0.65 || ship.orders.length) continue;
    cmd.send([ship], p.x, p.z);
  }
  return threatened;
}

export function opposition(g, dt, cmd) {
  if (g.raid == null || g.difficulty === "peace") return;
  const { islands, time } = g;
  const policy = doctrine[g.difficulty];
  const ai = (g.ai ??= {
    gold: 85,
    wave: 0,
    think: 0,
    explore: policy.explore,
    chart: { 0: 1 },
    reports: {},
    missions: {},
    visits: {},
    unfortified: {},
  });
  g.raid -= dt;
  if (time < ai.think && g.raid > 0) return;
  const own = g.entities.filter((e) => e.owner === 2 && living(e));
  if (!own.some((e) => e.kind === "citadel")) {
    g.raid = null;
    return;
  }
  const ports = islands.filter((p) => p.owner === 2);
  const fleet = own.filter((e) => e.ship);
  ai.gold = Math.min(700, ai.gold + (time - (ai.last ?? 0)) * (policy.income + 0.65 * (ports.length - 1)));
  ai.last = time;
  ai.think = time + 2;
  const contacts = observe(g, own);
  const ctx = { g, ai, own, fleet, ports, islands, time, policy, cmd, contacts, capital: islands[9] };
  direct(ctx);
}

function direct(ctx) {
  const { g } = ctx;
  const saving = construction(ctx);
  shipwright(ctx, saving);
  const ships = available(ctx);
  const threatened = patrol(ctx, ships);
  if (threatened === ctx.capital) {
    g.raid = Math.max(g.raid, 30);
    return;
  }
  if (g.raid <= 0) launch(ctx, ships);
  else if (!threatened && g.raid > 40) explore(ctx, ships);
}
