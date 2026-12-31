import "./voyage-hud.css";
import { dial, gauges } from "./voyage-hud-dial.js";

const icons = {
  pilot: "M12 2 21 20 12 16 3 20Z M12 3v13",
  chart: "M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15m6-12v15",
  view: "M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 0 -6 0a3 3 0 1 0 6 0",
  photo: "M2 7h6l2-3h4l2 3h6v13H2z M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  sky: "M3 16h18M6 20h12M7 13a5 5 0 0 1 10 0M12 2v3M2 5l3 3M19 5l-3 3",
  hide: "M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5",
  dock: "M11 4H4v16h7M9 12h13m-6-6 6 6-6 6",
  port: "M14 5l-7 7 7 7",
  starboard: "M10 5l7 7-7 7",
  stop: "M12 7a2.5 2.5 0 1 0 0-5 2.5 2.5 0 1 0 0 5v14M7 10h10M3 14q1 6 9 7 8-1 9-7M3 17v-3h3m12 0h3v3",
};
const icon = (name) => `<svg class="vp-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[name]}"/></svg>`;
const command = (name, label, title) =>
  `<button class="vp-${name}" title="${title}" aria-label="${title}">${icon(name)}<span>${label}</span></button>`;
const hold = (name, key, label, title) =>
  `<button class="vp-${name}" data-hold="${name}" title="${title} · ${key}" aria-label="${title}">${label}<kbd>${key}</kbd></button>`;
const bridge = `<div class="vp-bridge">
  <div class="vp-log vp-plate">
    <span class="vp-name"><svg viewBox="0 0 40 36" aria-hidden="true"><path d="M0 6Q11 6 19 18Q25 9 40 10Q26 15 19 26Q14 15 0 6M11 29Q16 26 20 28T31 28Q27 33 20 31T11 29M26 0l1.6 4.8L32 6l-4.4 1.2L26 12l-1.6-4.8L20 6l4.4-1.2Z"/></svg>Petrel</span>
    <span class="vp-speed" title="Boat speed in knots"></span><span class="vp-heading" title="Bow heading"></span>
    <button class="vp-pilot" title="Engage pilot to a nearby island">${icon("pilot")}Pilot</button>
  </div>
  <div class="vp-tools vp-plate" role="group" aria-label="Voyage controls">
    ${command("chart", "Chart", "Chart · Plot a course · M")}
    ${command("view", "Chase", "Chase · Change view · V")}
    ${command("photo", "Photo", "Take photo · C")}
    ${command("sky", "Sky", "Sky, rain and sound")}
    <div class="vp-weather vp-plate" hidden>
      <button data-sky="day">Day</button><button data-sky="golden">Golden hour</button><button data-sky="dusk">Night</button>
      <button class="vp-rain">Rain</button><button class="vp-sound" title="Hear the sails fill, whales blow and Bellflower ring">World sound</button>
    </div>
    ${command("hide", "Hide", "Hide controls · H")}
    ${command("dock", "Dock", "Dock · Return to shore · Esc")}
  </div>
  <div class="vp-message">
    <div class="vp-note vp-plate"><span class="vp-status" role="status"></span><span class="vp-distance"></span></div>
    <div class="vp-hint vp-plate">Drag to look · <span>Scroll to zoom · Home to reset</span><span>Pinch to zoom · Tap twice to reset</span></div>
  </div>
  <div class="vp-helm" role="group" aria-label="Hold to steer">
    <span class="vp-wind vp-plate" title="True wind from, in knots"></span>
    <div class="vp-rudder vp-plate">
      ${hold("port", "A", icon("port"), "Steer left")}
      <div class="vp-compass" title="Bow up · Mint arrow points downwind · Avoid the red sector · Gold diamond marks the next waypoint">${dial}</div>
      ${hold("starboard", "D", icon("starboard"), "Steer right")}
    </div>
  </div>
  <div class="vp-lines vp-plate" role="group" aria-label="Hold to trim or stop">
    <div class="vp-sheet" title="Match the brass ring to the mint mark for the best sail trim">
      <span class="vp-reading"></span><span class="vp-cue"></span>
      <div class="vp-slot"><div class="vp-optimal"></div><div class="vp-trim"></div></div>
    </div>
    ${hold("in", "W", "Pull in", "Pull in · Tighten sail")}
    ${hold("out", "S", "Ease", "Ease sail out")}
    ${hold("stop", "Space", `${icon("stop")}Stop`, "Hold to stop · Heave to")}
  </div>
</div>`;

// Each finger owns its own hold. Releasing the sheet must not drop the rudder.
function handles(root, steer) {
  const buttons = root.querySelectorAll("[data-hold]"),
    held = new Map();
  function sync() {
    const on = new Set();
    for (const button of held.values()) on.add(button.dataset.hold);
    steer({
      steer: Number(on.has("starboard")) - Number(on.has("port")),
      trim: Number(on.has("out")) - Number(on.has("in")),
      brake: on.has("stop"),
    });
  }
  function drop(id) {
    if (held.delete(id)) sync();
  }
  for (const button of buttons) {
    button.onpointerdown = (e) => {
      if (e.button !== 0) return;
      button.setPointerCapture(e.pointerId);
      held.set(e.pointerId, button);
      sync();
    };
    button.onlostpointercapture = button.onpointerup = button.onpointercancel = (e) => drop(e.pointerId);
    button.oncontextmenu = (e) => e.preventDefault();
    // Enter and assistive click activation produce a short, bounded nudge.
    button.onclick = (e) => {
      if (e.detail) return;
      held.set(e, button);
      sync();
      setTimeout(() => drop(e), 160);
    };
  }
  return () => {
    if (!held.size) return;
    for (const [id, button] of held)
      if (typeof id === "number" && button.hasPointerCapture(id)) button.releasePointerCapture(id);
    held.clear();
    sync();
  };
}
function weather(q, api, signal) {
  const sky = q("sky"),
    panel = q("weather"),
    presets = panel.querySelectorAll("[data-sky]"),
    rain = q("rain"),
    sound = q("sound");
  function sync() {
    const state = api.getSky();
    for (const el of presets) el.setAttribute("aria-pressed", String(el.dataset.sky === state.sky));
    rain.setAttribute("aria-pressed", String(state.rain));
    sound.setAttribute("aria-pressed", String(state.sound));
  }
  function open(on) {
    panel.hidden = !on;
    sky.setAttribute("aria-expanded", String(on));
    if (on) sync();
  }
  sky.onclick = () => open(panel.hidden);
  for (const el of presets)
    el.onclick = () => {
      api.sky(el.dataset.sky);
      sync();
    };
  rain.onclick = () => {
    api.rain(!api.getSky().rain);
    sync();
  };
  sound.onclick = () => {
    api.worldSound(!api.getSky().sound);
    sync();
  };
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!panel.hidden && !sky.contains(e.target) && !panel.contains(e.target)) open(false);
    },
    { signal, capture: true },
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (panel.hidden || e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      open(false);
      sky.focus();
    },
    { signal, capture: true },
  );
  open(false);
  return () => open(false);
}
export function voyageHud(root, actions) {
  root.innerHTML = bridge;
  const q = (cls) => root.querySelector(`.vp-${cls}`),
    life = new AbortController(),
    { signal } = life;
  const releaseControls = handles(root, actions.steer),
    closeWeather = weather(q, actions.api, signal);
  function release() {
    releaseControls();
    closeWeather();
  }
  for (const name of ["chart", "photo", "view", "dock", "hide"]) q(name).onclick = () => actions[name]();
  const pilot = q("pilot"),
    update = gauges(q);
  let boat;
  pilot.onclick = () => actions.auto(!boat?.auto);
  return {
    tick(frame) {
      boat = frame.voyage;
      update(frame);
    },
    release,
    destroy() {
      life.abort();
      release();
      root.replaceChildren();
    },
  };
}
