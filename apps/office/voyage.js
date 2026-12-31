import "./voyage.css";
import { voyageCamera } from "./voyage-camera.js";
import { voyageHud } from "./voyage-hud.js";
import { voyageChart } from "./voyage-chart.js";
import { islands } from "./voyage-plan.js";
import { helm } from "./voyage-helm.js";

const markup = `<div class="vg-horizon" tabindex="0" role="group" aria-label="Sailing. A and D to steer, W and S for sail trim, Space to brake. Drag to look, V changes view, Home resets it. M opens the chart, C takes a photo, H hides controls, Escape returns to shore."></div>
<div class="vg-instruments"></div>
<div class="vg-map" hidden></div>
<button class="vg-restore" hidden title="Show controls · H" aria-label="Show controls">
<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v8m0 4v8M2 12h8m4 0h8M5 5l5.6 5.6m2.8 2.8L19 19M5 19l5.6-5.6m2.8-2.8L19 5"/></svg></button>
<button class="vg-land" hidden></button>`;

const focus = (el) => el.focus({ preventScroll: true });
const distance = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
function look(surface, camera) {
  const points = new Map();
  let tap, last;
  surface.onpointerdown = (e) => {
    if (e.button || points.size >= 2) return;
    focus(surface);
    surface.setPointerCapture(e.pointerId);
    points.set(e.pointerId, e);
    tap = points.size === 1 ? e : null;
  };
  surface.onpointermove = (e) => {
    const prev = points.get(e.pointerId);
    if (!prev) return;
    points.set(e.pointerId, e);
    if (tap && distance(tap, e) > 5) tap = null;
    if (points.size === 1) return camera.look(e.clientX - prev.clientX, e.clientY - prev.clientY);
    for (const other of points.values()) {
      if (other !== e) camera.zoom(Math.max(8, distance(prev, other)) / Math.max(8, distance(e, other)));
    }
  };
  surface.onpointerup =
    surface.onpointercancel =
    surface.onlostpointercapture =
      (e) => {
        if (!points.delete(e.pointerId)) return;
        if (!tap || e.type !== "pointerup") return;
        if (last && e.timeStamp - last.timeStamp < 350 && distance(last, e) < 24) camera.reset();
        last = tap;
        tap = null;
      };
  surface.onwheel = (e) => {
    if (e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    camera.zoom(Math.exp(e.deltaY * (e.deltaMode ? 0.045 : 0.0016)));
  };
  return () => {
    for (const id of points.keys()) if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
    points.clear();
    last = tap = null;
  };
}

const driving = new Set(["a", "d", "w", "s", "arrowleft", "arrowright", "arrowup", "arrowdown", " "]);
function reserved(e) {
  return (
    e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || document.querySelector("dialog[open]")
  );
}
function input(actions, signal) {
  const shortcuts = { h: actions.hide, m: actions.chart, c: actions.photo, v: actions.view, home: actions.reset };
  const held = new Set(),
    taps = new Set();
  function down(e) {
    if (reserved(e)) return;
    const k = e.key.toLowerCase();
    if (!driving.has(k) && !Object.hasOwn(shortcuts, k)) return;
    e.preventDefault();
    if (e.repeat) return;
    if (!driving.has(k)) return shortcuts[k]();
    held.add(k);
    taps.add(k);
  }
  window.addEventListener("keydown", down, { signal });
  window.addEventListener("keyup", (e) => held.delete(e.key.toLowerCase()), { signal });
  // Don't lose a short tap between two slow renders.
  const pressed = (k) => held.has(k) || taps.has(k);
  const side = (key, arrow) => Number(pressed(key) || pressed(arrow));
  let touch = {},
    pending = {};
  function steer(value) {
    touch = value;
    for (const axis of ["steer", "trim", "brake"]) if (value[axis]) pending[axis] = value[axis];
  }
  function read() {
    const steer = side("d", "arrowright") - side("a", "arrowleft") || touch.steer || pending.steer || 0;
    const trim = side("s", "arrowdown") - side("w", "arrowup") || touch.trim || pending.trim || 0;
    const brake = !!(pressed(" ") || touch.brake || pending.brake);
    taps.clear();
    pending = {};
    return { steer, trim, brake };
  }
  function release() {
    held.clear();
    taps.clear();
    touch = pending = {};
  }
  return { steer, read, release };
}

function embark(root, api, saved) {
  root.innerHTML = markup;
  const [surface, panel, map, restore, land] = root.children;
  const ship = saved?.ship ?? helm(),
    camera = saved?.camera ?? voyageCamera(ship.boat);
  const stops = islands.filter(({ id }) => id === "bell" || id === "glass");
  const near = () => stops.find((cay) => Math.hypot(ship.boat.x - cay.x, ship.boat.z - cay.z) < cay.r + 30);
  function landing() {
    const stop = near();
    land.hidden = panel.hidden || !stop;
    if (!stop || land.dataset.island === stop.id) return;
    land.dataset.island = stop.id;
    land.textContent = `${stop.id === "glass" ? "Dive" : "Go ashore"} · ${stop.name}`;
  }
  land.onclick = () => {
    const stop = near();
    if (stop) api.ashore({ ship, camera }, stop.id);
  };
  const frame = {
    voyage: ship.boat,
    time: performance.now() / 1000,
    view: camera.view,
    controls: { steer: 0, trim: 0, brake: false },
  };
  const controller = new AbortController();
  const { signal } = controller;
  const releaseLook = look(surface, camera);
  function release() {
    releaseLook();
    hud.release();
    controls.release();
  }
  function hide() {
    release();
    panel.hidden = !panel.hidden;
    restore.hidden = !panel.hidden;
    landing();
    focus(surface);
  }
  function openChart() {
    release();
    land.hidden = true;
    map.hidden = false;
    chart.open(frame);
  }
  function closeChart() {
    map.hidden = true;
    if (!signal.aborted && !panel.contains(document.activeElement)) focus(surface);
  }
  function plot({ x, z }) {
    ship.course(x, z);
    closeChart();
  }
  const actions = {
    api,
    hide,
    chart: openChart,
    closeChart,
    plot,
    auto: (on) => {
      release();
      ship.auto(on);
    },
    cancel: () => ship.auto(false),
    view: () => camera.next(),
    reset: camera.reset,
    photo: api.snap,
    dock: api.close,
  };
  const controls = input(actions, signal);
  const hud = voyageHud(panel, { ...actions, steer: controls.steer });
  const chart = voyageChart(map, actions);
  restore.onclick = hide;
  window.addEventListener("blur", release, { signal });
  document.addEventListener("visibilitychange", release, { signal });
  document.addEventListener(
    "focusin",
    (e) => {
      if (!root.contains(e.target)) release();
    },
    { signal },
  );
  focus(surface);
  function tick(time, dt) {
    if (!map.hidden || document.querySelector("dialog[open]")) dt = 0;
    const command = controls.read();
    ship.tick(dt, command, time);
    frame.time = time;
    frame.view = camera.view;
    frame.controls = command;
    const pose = camera.pose(dt, innerWidth / Math.max(1, innerHeight), api.getReduced());
    if (!panel.hidden && map.hidden) {
      landing();
      hud.tick(frame);
    }
    return pose;
  }
  function destroy() {
    controller.abort();
    release();
    chart.destroy();
    hud.destroy();
    root.replaceChildren();
  }
  return { boat: ship.boat, tick, destroy };
}

export function voyage(root, api) {
  let trip;
  function show(on, saved) {
    trip?.destroy();
    root.hidden = !on;
    trip = on ? embark(root, api, saved) : null;
    show.boat = trip?.boat ?? null;
  }
  show.tick = (time, dt) => trip.tick(time, dt);
  return show;
}
