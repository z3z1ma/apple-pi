import "./cruise.css";
import { ticket, compass, strip } from "./cruise-print.js";
import { ferryPeriod, ferryPose } from "./ferry.js";

const seats = [
  ["bow", "Bow", "Foredeck"],
  ["cabin", "Cabin", "Wheelhouse"],
  ["side", "Port", "Side window"],
  ["stern", "Stern", "Looking aft"],
];
const stops = ["South bridge", "Old town", "North bridge", "Moon Gate"];
const icons = {
  photo: "M3 7h5l2-3h4l2 3h5v13H3z M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  sky: "M3 16h18M6 20h12M7 13a5 5 0 0 1 10 0M12 2v3M2 5l3 3M22 5l-3 3",
  clean: "M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5",
  chart: "M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15m6-12v15",
  exit: "M10 4H4v16h6m-1-8h12m-6-6 6 6-6 6",
};
const icon = (id) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[id]}"/></svg>`;
const choices = (detail = false) =>
  seats
    .map(
      ([key, name, caption], i) =>
        `<button data-seat="${key}" title="${caption} · ${i + 1}">${name}${detail ? `<small>${caption}</small>` : ""}</button>`,
    )
    .join("");
const boarding = `<div class="sl-quay">
  <section class="sl-ticket" aria-label="Seto River Line ticket">
    <div class="sl-print">
      <header><h1>Seto</h1><div>River Line<br><span>瀬 戸 号</span></div>
      <svg viewBox="0 0 80 40" aria-hidden="true"><circle cx="40" cy="20" r="19"/><path d="M1 23q10-6 20 0t20 0t20 0t18 0m-78 7q10-6 20 0t20 0t20 0t18 0m-78 7q10-6 20 0t20 0t20 0t18 0"/></svg></header>
      <canvas role="img" aria-label="Seto river ferry illustration"></canvas>
      <footer><span>West Market</span><i></i>Old town</footer>
    </div>
    <div class="sl-stub">
      <div class="sl-line"><b>Passage for one</b><button class="sl-cancel" aria-label="Stay on shore" title="Stay on shore · Esc">×</button></div>
      <h2>Choose your seat</h2>
      <div class="sl-choices" role="group" aria-label="Starting seat">${choices(true)}</div>
      <p class="sl-motion" id="sl-motion"></p>
      <button class="sl-board" aria-describedby="sl-motion">Board the ferry <span>→</span></button>
    </div>
  </section>
</div>`;
const ride = `<div class="sl-ride" hidden>
  <div class="sl-view" tabindex="0" role="group" aria-label="River view. Drag or press arrow keys to look, 1 through 4 to change seats, C for a photo, H for controls, Escape to leave."></div>
  <div class="sl-hud">
    <button class="sl-compass" title="Reset view · Home" aria-label="Reset view"><canvas></canvas></button>
    <div class="sl-top sl-rail">
      <button class="sl-sky" title="Light, rain and world sound" aria-controls="sl-sky" aria-expanded="false">${icon("sky")}Sky</button>
      <button class="sl-photo" title="Take a photo · C">${icon("photo")}Photo</button>
      <button class="sl-clean" title="Hide controls · H · Tap to restore">${icon("clean")}Hide</button>
      <button class="sl-exit" title="Leave ferry · Esc">${icon("exit")}Leave</button>
    </div>
    <section class="sl-weather" id="sl-sky" aria-label="Campus atmosphere" hidden>
      <button data-sky="day">Day</button><button data-sky="golden">Golden hour</button><button data-sky="dusk">Night</button><button class="sl-rain">Rain</button><button class="sl-sound">World sound</button>
    </section>
    <div class="sl-foot">
      <div class="sl-hint">Drag or use arrows to look · Compass to reset</div>
      <div class="sl-route" id="sl-chart" hidden>
        <div class="sl-line"><b>Seto River Line</b><span class="sl-eta"></span></div>
        <canvas role="img" aria-label="Circuit via South bridge, Old town, North bridge and Moon Gate"></canvas>
      </div>
      <div class="sl-rail sl-deck" role="group" aria-label="Seat and route">${choices()}<button class="sl-chart" aria-controls="sl-chart" aria-expanded="false">${icon("chart")}Route</button></div>
    </div>
  </div>
</div>`;
const pressed = (el, on) => el.setAttribute("aria-pressed", String(on));
const focus = (el) => el.focus({ preventScroll: true });
function atmosphere(q, api) {
  const sky = q("weather").querySelectorAll("[data-sky]"),
    rain = q("rain"),
    sound = q("sound");
  function sync() {
    const state = api.getSky();
    for (const b of sky) pressed(b, b.dataset.sky === state.sky);
    pressed(rain, state.rain);
    pressed(sound, state.sound);
  }
  for (const b of sky)
    b.onclick = () => {
      api.sky(b.dataset.sky);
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
  return sync;
}
function panels(q, api) {
  const sync = atmosphere(q, api);
  const toggles = [
    [q("sky"), q("weather")],
    [q("chart"), q("route")],
  ];
  function reveal(active) {
    for (const [button, panel] of toggles) {
      panel.hidden = panel !== active;
      button.setAttribute("aria-expanded", String(!panel.hidden));
    }
    q("hint").hidden = true;
    if (active === q("weather")) sync();
  }
  for (const [button, panel] of toggles) button.onclick = () => reveal(panel.hidden ? panel : null);
  function clear(on) {
    reveal();
    q("hud").hidden = on;
    focus(q("view"));
  }
  q("clean").onclick = () => clear(true);
  q("exit").onclick = q("cancel").onclick = api.close;
  q("photo").onclick = () => api.snap();
  return clear;
}
// Time and headings come from the same route as the moving vessel. The next
// landmark is a pass-by, not an invitation to click a fictitious stop.
function instruments(q) {
  const dial = q("compass canvas"),
    route = q("route"),
    map = q("route canvas"),
    eta = q("eta");
  let last = -Infinity;
  return (time, seat, pan) => {
    if (time - last < 1 / 24) return;
    last = time;
    compass(dial, ferryPose(time, seat).yaw + pan);
    if (route.hidden) return;
    strip(map, time);
    const quarter = (time / ferryPeriod - 0.07) * 4;
    const next = Math.ceil(quarter);
    const seconds = Math.ceil(((next - quarter) * ferryPeriod) / 4);
    const caption = `${stops[next % 4]} · ${seconds}s`;
    if (eta.textContent !== caption) eta.textContent = caption;
  };
}
function point(view, turn, clear) {
  let drag;
  function release() {
    if (drag && view.hasPointerCapture(drag.id)) view.releasePointerCapture(drag.id);
    drag = null;
  }
  view.onpointerdown = (e) => {
    if (drag || e.button !== 0) return;
    focus(view);
    view.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, d: 0 };
  };
  view.onpointermove = (e) => {
    if (drag?.id !== e.pointerId) return;
    const x = e.clientX - drag.x,
      y = e.clientY - drag.y;
    drag.x = e.clientX;
    drag.y = e.clientY;
    drag.d += Math.hypot(x, y);
    if (drag.d > 4) turn(-x * 0.007, -y * 0.006);
  };
  view.onpointerup =
    view.onpointercancel =
    view.onlostpointercapture =
      (e) => {
        if (drag?.id !== e.pointerId) return;
        if (e.type === "pointerup" && drag.d <= 4) clear(false);
        release();
      };
  return release;
}
const modified = (e) => e.metaKey || e.ctrlKey || e.altKey || e.isComposing;
const arrows = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowRight: [-1, 0], ArrowLeft: [1, 0] };
function keys(root, q, turn, select, clear, api) {
  const held = new Set();
  const reset = () => held.clear();
  const choose = Object.fromEntries(seats.map(([id], i) => [i + 1, () => select(id)]));
  const shortcuts = {
    h: () => clear(!q("hud").hidden),
    home: () => select(),
    c: () => api.snap(),
    ...choose,
  };
  q("quay").onkeydown = (e) => {
    if (!modified(e) && !e.repeat) choose[e.key]?.();
  };
  q("ride").onkeydown = (e) => {
    if (modified(e)) return;
    if (e.key === "Tab" && q("hud").hidden) clear(false);
    const dir = arrows[e.key],
      action = shortcuts[e.key.toLowerCase()];
    if (!dir && !action) return;
    e.preventDefault();
    if (e.repeat) return;
    if (dir) {
      held.add(dir);
      turn(dir[0] * 0.045, dir[1] * 0.045);
    } else action();
  };
  root.onkeyup = (e) => held.delete(arrows[e.key]);
  root.onfocusout = reset;
  return {
    reset,
    tick(dt) {
      for (const [x, y] of held) turn(x * dt * 1.8, y * dt * 1.35);
    },
  };
}
function passage(root, api) {
  root.innerHTML = boarding + ride;
  const q = (cls) => root.querySelector(`.sl-${cls}`);
  ticket(q("print canvas"));
  const seatButtons = root.querySelectorAll("[data-seat]");
  const draw = instruments(q),
    clear = panels(q, api);
  let seat = "bow",
    pan = 0,
    tilt = 0,
    frame,
    previous,
    hint;
  function turn(x, y) {
    pan += x;
    tilt = Math.max(-1.2, Math.min(1.2, tilt + y));
    api.ride(seat, pan, tilt);
  }
  function select(id = seat) {
    seat = id;
    pan = tilt = 0;
    for (const b of seatButtons) pressed(b, b.dataset.seat === seat);
    if (!q("ride").hidden) turn(0, 0);
  }
  for (const b of seatButtons) b.onclick = () => select(b.dataset.seat);
  q("compass").onclick = () => select();
  const release = point(q("view"), turn, clear),
    keyboard = keys(root, q, turn, select, clear, api);
  function tick(now) {
    const dt = Math.min(0.06, (now - previous) / 1000);
    previous = now;
    keyboard.tick(dt);
    if (!q("hud").hidden) draw(now / 1000, seat, pan);
    frame = requestAnimationFrame(tick);
  }
  q("board").onclick = () => {
    if (q("quay").hidden || root.hidden) return;
    q("quay").hidden = true;
    q("ride").hidden = false;
    clear(false);
    select();
    previous = performance.now();
    tick(previous);
    q("hint").hidden = false;
    hint = setTimeout(() => (q("hint").hidden = true), 5200);
  };
  return (on) => {
    cancelAnimationFrame(frame);
    clearTimeout(hint);
    release();
    keyboard.reset();
    if (on) window.addEventListener("blur", keyboard.reset);
    else window.removeEventListener("blur", keyboard.reset);
    root.hidden = !on;
    q("ride").hidden = true;
    if (!on) return;
    q("quay").hidden = false;
    q("quay").scrollTop = 0;
    const reduced = api.getReduced() || matchMedia("(prefers-reduced-motion: reduce)").matches;
    q("motion").textContent =
      `${reduced ? "Motion warning: " : ""}The camera moves with the ferry. ${ferryPeriod}s loop. Esc or Leave to step ashore.`;
    select();
    focus(q("cancel"));
  };
}
export function cruise(root, api) {
  let show;
  return (on) => {
    if (on) show ??= passage(root, api);
    show?.(on);
  };
}
