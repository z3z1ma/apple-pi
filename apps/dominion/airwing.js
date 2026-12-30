import { captains, ordersLeft } from "./captains.js";
import { nia } from "./nia.js";
import { sora } from "./sora.js";
import { irio } from "./irio.js";
import "./airwing.css";
const portraits = { nia, sora, irio };
function station(api, root, id) {
  const c = captains[id];
  const row = document.createElement("div");
  row.style.setProperty("--tint", c.color);
  row.innerHTML = `<button class="medal" data-officer="${id}">${portraits[id]}<span>${c.name}</span></button>
  <button class="maneuver" data-call="${id}"><strong></strong><small></small></button>`;
  root.append(row);
  const [medal, maneuver] = row.querySelectorAll("button");
  const counter = maneuver.querySelector("strong"),
    detail = maneuver.querySelector("small");
  const hull = api.defs[c.hull].name;
  const find = () => api.game.entities.find((e) => e.captain === id);
  const rescue = `Commission a ${hull} to bring ${c.name} back aboard`;
  const legend = `${c.name} · ${hull} [${c.key}]`;
  function choose(shift) {
    if (api.locked()) return;
    const e = find();
    if (!e) return api.toast(rescue);
    if (shift) {
      const fleet = api.selection.filter((s) => s.ship && s.owner === 1);
      api.select(fleet.includes(e) ? fleet.filter((s) => s !== e) : [...fleet, e]);
    } else {
      api.select([e]);
      api.focus(e.x, e.z);
    }
  }
  medal.onclick = (e) => choose(e.shiftKey);
  maneuver.onclick = () => {
    if (api.locked()) return;
    const wait = ordersLeft(api.game, id);
    if (wait) return api.toast(`${c.call} ready in ${wait}s`);
    api.action("rally", id);
  };
  maneuver.title = `${c.effect} for nearby airships for ${c.duration}s · Recharges in ${c.cooldown}s`;
  row.onpointerenter = () => {
    api.rangeOf = id;
  };
  row.onpointerleave = () => {
    api.rangeOf = null;
  };
  function update() {
    const e = find(),
      selected = !!e && api.selection.includes(e);
    medal.title = e ? `${legend} · ${Math.ceil(e.hp)}/${e.max} HP · ${c.call}` : rescue;
    medal.ariaLabel = medal.title;
    medal.ariaPressed = String(selected);
    medal.classList.toggle("ashore", !e);
    medal.style.setProperty("--hp", `${e ? (e.hp / e.max) * 100 : 0}%`);
    maneuver.hidden = !selected || !!api.mode;
    if (maneuver.hidden) return;
    updateAbility(e);
  }
  function updateAbility(e) {
    const wait = ordersLeft(api.game, id);
    const active = Math.ceil((e?.boons?.[id] ?? 0) - api.game.time);
    const charging = wait > 0 && active <= 0;
    maneuver.classList.toggle("recharging", charging);
    const label = active > 0 ? `${c.call} · ${active}s` : wait ? `Ready in ${wait}s` : c.call;
    if (counter.textContent !== label) counter.textContent = label;
    const text = charging ? c.call : `${c.effect} · ${c.duration}s`;
    if (detail.textContent !== text) detail.textContent = text;
  }
  return { choose, update };
}
export function airwing(api) {
  const root = document.createElement("aside");
  root.className = "airwing";
  root.ariaLabel = "Captains";
  document.querySelector("#hud").append(root);
  const members = new Map(Object.entries(captains).map(([id, c]) => [c.key, station(api, root, id)]));
  window.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || api.locked() || e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
    members.get(e.key.toUpperCase())?.choose(e.shiftKey);
  });
  return () => {
    for (const slot of members.values()) slot.update();
  };
}
