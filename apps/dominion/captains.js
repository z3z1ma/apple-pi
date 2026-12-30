// A commission belongs to a captain, not a hull. Losing the ship leaves the
// captain ashore until a matching replacement launches. Their clock keeps ticking.
export const captains = {
  nia: {
    name: "Nia",
    hull: "scout",
    key: "Z",
    call: "Tailwind",
    effect: "Double speed",
    color: "#7bffef",
    duration: 8,
    cooldown: 34,
  },
  sora: {
    name: "Sora",
    hull: "frigate",
    key: "C",
    call: "Broadside",
    effect: "Twice the rate of fire",
    color: "#ffbf73",
    duration: 8,
    cooldown: 45,
  },
  irio: {
    name: "Irio",
    hull: "frigate",
    key: "V",
    call: "Daybreak",
    effect: "Halve incoming damage",
    color: "#b9beff",
    duration: 10,
    cooldown: 52,
  },
};
export const radius = 13;
export function embark(g, ship) {
  if (!ship.ship || ship.owner !== 1) return;
  const id = Object.keys(captains).find(
    (k) => captains[k].hull === ship.kind && !g.entities.some((e) => e.captain === k && e.hp > 0),
  );
  if (id) ship.captain = id;
}
export function ordersLeft(g, id) {
  return Math.max(0, Math.ceil((g.ready?.[id] ?? 0) - g.time));
}
export function rally(api, id) {
  const g = api.game,
    lead = g.entities.find((e) => e.captain === id);
  if (!lead || ordersLeft(g, id)) return;
  const c = captains[id];
  g.ready ??= {};
  g.ready[id] = g.time + c.cooldown;
  let count = 0;
  for (const e of g.entities) {
    if (e.owner !== 1 || !e.ship || Math.hypot(e.x - lead.x, e.z - lead.z) > radius) continue;
    e.boons ??= {};
    e.boons[id] = g.time + c.duration;
    count++;
  }
  api.emit({ type: "research", x: lead.x, z: lead.z, y: lead.y, r: lead.r, owner: 1 });
  api.toast(`${c.name} · ${c.call} · ${c.effect} for ${count} ${count === 1 ? "ship" : "ships"} · ${c.duration}s`);
}
