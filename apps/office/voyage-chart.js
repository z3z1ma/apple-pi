import "./voyage-chart.css";
import { bounds } from "./voyage-plan.js";
import { passage } from "./voyage-helm.js";
import { chartSea, chartMark } from "./voyage-chart-print.js";
import { knots, cardinal, bearing, range, marks, findMark } from "./voyage-hud-dial.js";

const sightings = {
  berth: "Return to the sailing pier",
  bell: "Brass bell above the village",
  cedar: "Five-tier pagoda",
  ember: "Vermilion gate & lanterns",
  glass: "Turquoise sails of the windmill",
  twin: "Twin peaks & cedar groves",
  mist: "Waterfall over the cliffs",
  star: "Copper observatory",
  moon: "Moonlit colonnade",
};
const arrow = `<path d="M0 -11L8 9L0 5L-8 9Z" fill="#cc462b" stroke="#fff7d6" stroke-width="2" stroke-linejoin="round"/>`;
function sheet() {
  return `<header><h2>Sea chart</h2><span class="vc-wind"></span><button class="vc-close" title="Return to helm · Esc" aria-label="Close chart">×</button></header>
 <svg class="vc-map" viewBox="-257 55 514 478" role="group" aria-label="Choose an island or use the arrow keys to plot a waypoint">
 ${chartSea()}
 <g aria-hidden="true" pointer-events="none">
 <g class="vc-course"><polyline fill="none" stroke="#493425" stroke-width="4.5" stroke-linejoin="round"/>
 <polyline fill="none" stroke="#ffcb63" stroke-width="2.7" stroke-dasharray="5 5" stroke-linecap="round"/>
 </g></g>
 ${marks.map(chartMark).join("")}
 <g aria-hidden="true" pointer-events="none">
 <g class="vc-finish"><circle r="7" fill="#ffcb63" stroke="#493425" stroke-width="1.8"/><circle r="2.75" fill="#493425"/></g>
 <g class="vc-boat"><circle r="14" fill="#0b3039" stroke="#fff7d6" stroke-width="1.4"/>${arrow}</g>
 </g></svg>
 <footer><div aria-live="polite"><strong></strong><span class="vc-detail"></span></div><button class="vc-set"></button></footer>`;
}
function sighting(land) {
  if (land.bank) return land.calf ? "Humpback mother & calf" : "Humpback feeding ground";
  return sightings[land.id];
}
function readout(boat, target, route) {
  if (!target) return ["Plot a course", "Choose an island or open water"];
  const land = findMark(target),
    next = route[0];
  const to = Math.atan2(boat.x - next.x, boat.z - next.z);
  return [
    `${land?.name ?? "Waypoint"} · ${range({ ...boat, route })}`,
    land ? sighting(land) : `First heading ${bearing(to)}° ${cardinal(to)}`,
  ];
}
function position(node, { x, z }, angle = 0) {
  node.setAttribute("transform", `translate(${x} ${z}) rotate(${angle})`);
}
function preview(dialog, boat, target, active) {
  const q = (s) => dialog.querySelector(s);
  const route = target ? (active ? boat.route : passage(boat, target)) : [];
  const [title, detail] = readout(boat, target, route);
  q("strong").textContent = title;
  q(".vc-detail").textContent = detail;
  const set = q(".vc-set");
  set.disabled = !target;
  set.textContent = active ? "Resume" : "Engage pilot";
  const chosen = target && findMark(target)?.id;
  for (const node of dialog.querySelectorAll("[data-land]"))
    node.setAttribute("aria-pressed", String(node.dataset.land === chosen));
  track(dialog, boat, route);
}
function track(dialog, boat, route) {
  const finish = dialog.querySelector(".vc-finish");
  dialog.querySelector(".vc-course").style.display = finish.style.display = route.length ? "" : "none";
  if (!route.length) return;
  const points = [boat, ...route].map((p) => `${p.x},${p.z}`).join(" ");
  for (const line of dialog.querySelectorAll("polyline")) line.setAttribute("points", points);
  position(finish, route.at(-1));
}
function limit({ x, z }) {
  return { x: Math.max(bounds.minX, Math.min(bounds.maxX, x)), z: Math.max(bounds.minZ, Math.min(bounds.maxZ, z)) };
}
function landmark(event) {
  const id = event.target.closest("[data-land]")?.dataset.land;
  return marks.find((p) => p.id === id);
}
const nudges = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowRight: [1, 0], ArrowLeft: [-1, 0] };
export function voyageChart(root, actions) {
  const dialog = document.createElement("dialog");
  dialog.className = "voyage-chart";
  dialog.setAttribute("aria-label", "Sea chart");
  dialog.innerHTML = sheet();
  root.append(dialog);
  const map = dialog.querySelector(".vc-map");
  const set = dialog.querySelector(".vc-set");
  let boat, target, cursor, active;
  function choose(point) {
    cursor = point;
    target = marks.find((p) => Math.hypot(p.x - point.x, p.z - point.z) <= p.r) ?? point;
    active = false;
    preview(dialog, boat, target, active);
  }
  function cancel() {
    if (!dialog.open) return;
    dialog.close();
    actions.closeChart();
  }
  dialog.querySelector(".vc-close").onclick = cancel;
  dialog.oncancel = (e) => {
    e.preventDefault();
    cancel();
  };
  dialog.onclick = (e) => {
    if (e.target === dialog) cancel();
  };
  // Holding Enter on a landmark previews it, but must not also engage the pilot.
  set.onkeydown = (e) => {
    if (e.repeat) e.preventDefault();
  };
  set.onclick = () => {
    if (active) return cancel();
    dialog.close();
    actions.plot({ x: target.x, z: target.z });
  };
  map.onclick = (e) => {
    const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(map.getScreenCTM().inverse());
    choose(landmark(e) ?? limit({ x: point.x, z: point.y }));
  };
  dialog.onkeydown = (e) => {
    if (!dialog.open || e.metaKey || e.ctrlKey || e.altKey) return;
    e.stopPropagation();
    if (e.key.toLowerCase() === "m" && !e.repeat) return cancel();
    const step = nudges[e.key];
    if (step) {
      e.preventDefault();
      const d = e.shiftKey ? 3 : 20;
      choose(limit({ x: cursor.x + step[0] * d, z: cursor.z + step[1] * d }));
      set.focus();
    }
  };
  map.onkeydown = (e) => {
    if (!dialog.open || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    choose(landmark(e));
    set.focus();
  };
  function open(frame) {
    boat = frame.voyage;
    active = boat.auto;
    target = active ? boat.target : null;
    cursor = target ?? boat;
    dialog.querySelector(".vc-wind").textContent =
      `Wind from ${cardinal(boat.wind)} · ${Math.round(knots(boat.windSpeed))} kn`;
    position(dialog.querySelector(".vc-boat"), boat, bearing(boat.yaw));
    preview(dialog, boat, target, active);
    dialog.showModal();
  }
  return {
    open,
    destroy() {
      dialog.close();
      dialog.remove();
    },
  };
}
