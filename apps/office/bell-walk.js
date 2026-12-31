import "./bell-walk.css";
import { touchInput } from "./drive-touch.js";
import { walker } from "./bell-walk-motion.js";

const icon = (path) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
const bell = icon("M5 17q2-3 2-8a5 5 0 0 1 10 0q0 5 2 8ZM10 20q2 3 4 0M12 2V1M2 10q0-4 2-6m18 6q0-4-2-6");
const play = icon("M6 4v16l13-8Z");
const pause = icon("M7 5h3v14H7zm7 0h3v14h-3z");
const stop = icon("M5 5h14v14H5z");
const quill = icon(
  "M9 16V6l11-3v10M9 9l11-3M9 16a3.4 2.7-20 1 0-6.4 2.3A3.4 2.7-20 1 0 9 16m11-3a3.4 2.7-20 1 0-6.4 2.3A3.4 2.7-20 1 0 20 13",
);
const show = icon("M2 12q10-15 20 0-10 15-20 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0");
const photo = icon("M2 7h5l2-3h6l2 3h5v13H2ZM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0");
const title = `<svg class="bw-emblem" aria-hidden="true" viewBox="0 0 42 38"><path d="M21 27V10M21 25Q6 20 6 8m15 19Q36 20 36 8"/>
<path fill="currentColor" stroke="none" d="M21 3c-6 0-5 10-10 11l4 1 2 3 4-2 4 2 2-3 4-1c-5-1-4-11-10-11M7 9 2 8 0 4l5 1 3-5 1 5 4 1-3 3ZM35 9l5-1 2-4-5 1-3-5-1 5-4 1 3 3ZM4 24q10-2 15 7Q9 33 4 24m34 0q-10-2-15 7 10 2 15-7"/>
<path d="M9 34q4-2 8 0t8 0 8 0"/></svg>Bellflower<span> Cay</span>`;
const markup = `<div tabindex="0" class="bw-world" role="group" aria-label="Bellflower Cay. W A S D to walk. Drag or arrows to look. E for the bell tower, M for music. C takes a photo. H hides controls. Escape leaves the island."></div>
<div class="bw-hud"><div class="bw-place bw-enamel">${title}</div>
<div class="bw-tools bw-enamel">
<button title="Take photo · C" aria-label="Take photo">${photo}</button>
<button title="Hide controls · H" aria-label="Hide controls">${show}</button>
<button title="Leave island · Escape" aria-label="Leave island">${icon("M19 12H4m7-7-7 7 7 7")}<span>Leave<span> island</span></span></button>
</div>
<div class="bw-pad">
<div class="bw-hint bw-enamel"><span>WASD to walk · Drag to look · Click a path</span><span>Left thumb to walk · Right to look</span></div>
<div class="bw-hint bw-enamel" hidden>Tap or sweep across the bells</div>
<div class="bw-hint bw-enamel" hidden>Tap the painted stars to play them</div>
<div class="bw-actions bw-enamel">
<button class="bw-guide" title="Bell tower · E"></button>
<button class="bw-listen" title="Play song · M"></button></div>
</div></div>
<button class="bw-show bw-enamel" title="Show controls · H" aria-label="Show controls" hidden>${show}</button>`;

function display(root, actions) {
  const scene = document.createElement("div");
  scene.className = "bw-scene";
  scene.innerHTML = markup;
  root.append(scene);
  const [surface, hud, restore] = scene.children;
  const [hint, notes, stars] = hud.querySelectorAll(".bw-hint");
  const [camera, hide, leave, guide, sound] = hud.querySelectorAll("button");
  function toggle() {
    hud.hidden = !hud.hidden;
    restore.hidden = !hud.hidden;
    surface.focus({ preventScroll: true });
  }
  hide.onclick = restore.onclick = toggle;
  camera.onclick = actions.snap;
  leave.onclick = actions.close;
  guide.onclick = actions.bells;
  sound.onclick = actions.song;
  let label, playing;
  function directions(person) {
    const ready = person.near && !person.walking;
    const text = person.walking ? "Stop walking" : ready ? "Compose" : "Walk to bells";
    if (label === text) return;
    label = text;
    const glyph = person.walking ? stop : ready ? quill : bell;
    guide.title = `${text} · E`;
    guide.innerHTML = `${glyph}${text}<kbd>E</kbd>`;
    notes.hidden = !ready;
    if (ready) hint.hidden = true;
  }
  function update(person, on) {
    if (stars.hidden === person.behind) stars.hidden = !person.behind;
    directions(person);
    if (playing !== on) {
      playing = on;
      sound.innerHTML = `${on ? pause : play}${on ? "Pause" : "Listen"}`;
      sound.title = `${on ? "Pause" : "Play"} song · M`;
    }
  }
  surface.focus({ preventScroll: true });
  return { scene, surface, toggle, update };
}

const reserved = (e) =>
  e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.isComposing || document.querySelector("dialog[open]");
const heldKeys = new Set(["a", "d", "w", "s", "shift", "arrowleft", "arrowright", "arrowup", "arrowdown"]);
function keyboard(person, touch, actions, signal) {
  const pressed = new Set(),
    pending = new Set();
  const shortcuts = {
    e: actions.bells,
    m: actions.song,
    h: actions.toggle,
    c: actions.snap,
    home: person.aim,
    "-": () => person.zoom(0.16),
    "=": () => person.zoom(-0.16),
    "+": () => person.zoom(-0.16),
  };
  function down(e) {
    if (reserved(e)) return;
    const k = e.key.toLowerCase();
    if (!heldKeys.has(k) && !Object.hasOwn(shortcuts, k)) return;
    if (k !== "shift") e.preventDefault();
    if (e.repeat) return;
    if (!heldKeys.has(k)) return shortcuts[k]();
    pressed.add(k);
    pending.add(k);
  }
  window.addEventListener("keydown", down, { signal });
  window.addEventListener("keyup", (e) => pressed.delete(e.key.toLowerCase()), { signal });
  const key = (k) => Number(pressed.has(k) || pending.has(k));
  function tick(dt) {
    const { left, right } = touch;
    const gain = Math.hypot(right.x, right.y);
    const yaw = (key("arrowright") - key("arrowleft")) * 2.4 + right.x * gain * 3.4;
    const pitch = (key("arrowdown") - key("arrowup")) * 1.54 + right.y * gain * 2.1;
    person.look(yaw * dt, pitch * dt);
    person.tick(
      dt,
      key("d") - key("a") + left.x,
      key("s") - key("w") + left.y,
      key("shift") || Math.hypot(left.x, left.y) > 0.9,
    );
    pending.clear();
  }
  function release() {
    pressed.clear();
    pending.clear();
    touch.reset();
    person.cancel();
  }
  return { tick, release };
}

// A gesture that starts on a bell belongs to the instrument, not camera
// look. Each finger has its own last pitch for chords and glissandos.
function playing(surface, person, note) {
  const hands = new Map();
  function begin(e) {
    if (e.button) return;
    const { pitch } = person.pick(e.clientX, e.clientY);
    if (!pitch) return;
    e.stopImmediatePropagation();
    surface.focus({ preventScroll: true });
    surface.setPointerCapture(e.pointerId);
    // First touch after idle may not grant audio activation until release.
    const wait = e.pointerType === "touch" && navigator.userActivation?.isActive === false;
    hands.set(e.pointerId, { pitch, wait });
    if (!wait) note(pitch);
  }
  function move(e) {
    const hand = hands.get(e.pointerId);
    if (!hand) return;
    e.stopImmediatePropagation();
    const { pitch } = person.pick(e.clientX, e.clientY);
    if (!pitch || pitch === hand.pitch) return;
    hand.pitch = pitch;
    if (!hand.wait) note(pitch);
  }
  function end(e) {
    const hand = hands.get(e.pointerId);
    if (!hand) return;
    e.stopImmediatePropagation();
    hands.delete(e.pointerId);
    if (e.type === "pointerup" && hand.wait) note(hand.pitch);
  }
  surface.addEventListener("pointerdown", begin, true);
  surface.addEventListener("pointermove", move, true);
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) surface.addEventListener(name, end, true);
  return () => hands.clear();
}

function mouse(surface, person, tap) {
  let start, prev;
  surface.onpointerdown = (e) => {
    if (e.button || start) return;
    surface.focus({ preventScroll: true });
    surface.setPointerCapture(e.pointerId);
    start = e;
    surface.style.cursor = "";
  };
  surface.onpointermove = (e) => {
    if (!start) {
      const { pitch, bells } = person.pick(e.clientX, e.clientY);
      surface.style.cursor = pitch || bells ? "pointer" : "";
      return;
    }
    if (start.pointerId !== e.pointerId) return;
    const from = prev ?? start,
      dx = e.clientX - from.clientX,
      dy = e.clientY - from.clientY;
    if (!prev && Math.hypot(dx, dy) < 4) return;
    prev = e;
    person.look(dx * 0.0074, dy * 0.0065);
  };
  function release() {
    if (start && surface.hasPointerCapture(start.pointerId)) surface.releasePointerCapture(start.pointerId);
    start = prev = null;
  }
  surface.onpointerup =
    surface.onlostpointercapture =
    surface.onpointercancel =
      (e) => {
        if (start?.pointerId !== e.pointerId) return;
        const click = !prev && e.type === "pointerup";
        release();
        if (click) tap(e.clientX, e.clientY);
      };
  surface.onwheel = (e) => {
    if (reserved(e)) return;
    e.preventDefault();
    person.zoom(e.deltaY * (e.deltaMode ? 0.036 : 0.0016));
  };
  return release;
}

export function walk(root, api) {
  const controller = new AbortController();
  const { signal } = controller;
  const person = walker(api.getReduced);
  function song() {
    if (api.engine.frame().playing) api.engine.pause();
    else api.engine.play();
  }
  function bells() {
    if (person.walking) return person.cancel();
    if (person.near) return api.compose();
    if (!person.approach()) api.notice("Path blocked · Approach the bells from the garden");
  }
  function note(pitch) {
    const track = api.engine.song().tracks.find((t) => t.id === "bell");
    if (track.mute || !track.volume) return api.notice("Bells are silent · Turn them up in Compose");
    api.engine.note("bell", pitch);
  }
  const actions = { snap: api.snap, close: api.close, bells, song, note };
  const { scene, surface, toggle, update } = display(root, actions);
  const tap = (x, y) => person.tap(x, y, actions);
  surface.addEventListener(
    "touchend",
    (e) => {
      if (e.cancelable) e.preventDefault();
    },
    { passive: false },
  );
  const releaseNotes = playing(surface, person, note);
  const touch = touchInput(surface, () => true, tap);
  const releaseMouse = mouse(surface, person, tap);
  const controls = keyboard(person, touch, { ...actions, toggle }, signal);
  function release() {
    releaseNotes();
    releaseMouse();
    controls.release();
  }
  window.addEventListener("blur", release, { signal });
  document.addEventListener("visibilitychange", release, { signal });
  document.addEventListener(
    "focusin",
    (e) => {
      if (!scene.contains(e.target)) release();
    },
    { signal },
  );
  function tick(time, dt, composing, performing) {
    if (scene.hidden !== composing) {
      scene.hidden = composing;
      if (!composing && document.activeElement === document.body) surface.focus({ preventScroll: true });
    }
    if (composing) return performing ? person.performanceView() : person.closeup();
    if (!document.querySelector("dialog[open]")) controls.tick(dt);
    update(person, api.engine.frame().playing);
    return person.view();
  }
  function destroy() {
    controller.abort();
    release();
    scene.remove();
  }
  update(person, api.engine.frame().playing);
  return { tick, release, destroy };
}
