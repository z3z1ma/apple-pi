import { asset } from "./motion-assets.js";
import "./motion-timeline.css";

const icons = {
  play: "M6 3V21L21 12Z",
  pause: "M6 4H10V20H6ZM15 4H19V20H15Z",
  start: "M5 5V19M19 5L9 12L19 19Z",
  prev: "M17 5L10 12L17 19M6 8V16",
  next: "M7 5L14 12L7 19M18 8V16",
  add: "M8 6L14 12L8 18L2 12ZM19 8V16M15 12H23",
  remove: "M8 6L14 12L8 18L2 12ZM15 12H23",
  linear: "M3 19L21 5",
  smooth: "M3 19C17 19 7 5 21 5",
  hold: "M3 19H20V5",
};
const icon = (name) =>
  `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="${icons[name]}" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" fill="${["play", "pause"].includes(name) ? "currentColor" : "none"}"/></svg>`;
const button = (action, label, copy = "") =>
  `<button type="button" data-mot="${action}" aria-label="${label}" title="${label}">${icon(action)}${copy ? `<span>${copy}</span>` : ""}</button>`;
function markup(duration) {
  const labels = Array.from(
    { length: duration + 1 },
    (_, n) => `<span style="left:${(n * 100) / duration}%">${n}s</span>`,
  ).join("");
  const ticks = Array.from({ length: duration * 5 + 1 }, (_, i) => `M${i * 2} 10V${i % 5 ? 5 : 0}`).join("");
  return `<div class="mot-controls">
    ${button("start", "Go to start")}${button("play", "Play")}
    <span class="mot-readout"><b></b><span> / ${duration}s</span></span>
    <span class="mot-layer"></span>
    <div class="mot-steps">${button("prev", "Previous keyframe")}${button("next", "Next keyframe")}</div>
    ${button("add", "Add a keyframe here", "Add key")}${button("remove", "Remove this keyframe")}
    <label class="mot-ease">${icon("smooth")}<span></span><select aria-label="Motion after this keyframe"><option value="linear">Linear · Steady speed</option><option value="smooth">Smooth · Ease in and out</option><option value="hold">Hold · Stay until next key</option></select></label>
  </div>
  <div class="mot-strip" tabindex="0" role="slider" aria-label="Movie time" title="Arrows scrub · Shift + arrows move a key · Delete removes it" aria-valuemin="0" aria-valuemax="${duration}" aria-describedby="mot-guide">
    <div class="mot-scale" aria-hidden="true">${labels}<svg class="mot-ticks" viewBox="0 0 100 10" preserveAspectRatio="none"><path d="${ticks}" stroke="currentColor" vector-effect="non-scaling-stroke"/></svg><div class="mot-rail"></div><div class="mot-head"></div></div>
  </div>
  <div class="mot-foot"><span class="mot-count"></span><span id="mot-guide"></span></div>`;
}

const snap = (t) => Math.round(t * 10) / 10;
const percent = (t, duration) => `${(t * 100) / duration}%`;
function nearest(keys, time) {
  return keys.reduce((best, k) => (Math.abs(time - k.t) < Math.abs(time - best.t) ? k : best), keys[0]);
}
function jump(times, time, direction) {
  return direction > 0 ? (times.find((t) => t > time) ?? times[0]) : (times.findLast((t) => t < time) ?? times.at(-1));
}
function replaceKeys(api, keys, gesture) {
  const movie = api.movie(),
    id = api.selected().id;
  api.edit({ ...movie, objects: movie.objects.map((o) => (o.id === id ? { ...o, keys } : o)) }, gesture);
}
function moveKey(api, from, to, gesture) {
  const { keys } = api.selected();
  if (to === from) return;
  if (keys.some((k) => k.t === to)) {
    api.seek(from);
    api.notice("That time already has a keyframe.");
    return;
  }
  replaceKeys(
    api,
    keys.map((k) => (k.t === from ? { ...k, t: to } : k)),
    gesture,
  );
  api.seek(to);
}
function removeKey(api) {
  const keys = api.selected()?.keys ?? [];
  const rest = keys.filter((k) => k.t !== snap(api.time()));
  if (rest.length && rest.length < keys.length) replaceKeys(api, rest);
}
function navigate(e, api, gesture) {
  const t = snap(api.time()),
    max = api.movie().duration;
  const delta = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: 1, ArrowDown: -1 }[e.key];
  const target = { Home: 0, End: max, PageUp: t + 1, PageDown: t - 1 }[e.key] ?? t + delta / 10;
  if (!Number.isFinite(target)) return;
  e.preventDefault();
  const to = snap(Math.max(0, Math.min(max, target)));
  if (!e.shiftKey || !delta) api.seek(to);
  else if (!api.playing() && api.selected()?.keys.some((k) => k.t === t)) moveKey(api, t, to, gesture);
}

// The ruler always scrubs. In the lower lane grab the closest diamond;
// preview its destination locally, so cancellation never costs an undo.
function gestures(strip, api, render, previewTime) {
  const scale = strip.querySelector(".mot-scale"),
    rail = strip.querySelector(".mot-rail");
  let drag, repeat;
  function time(e) {
    const r = scale.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * api.movie().duration;
  }
  function hit(e) {
    const keys = api.selected()?.keys;
    if (!keys || e.clientY < rail.getBoundingClientRect().top) return;
    const t = time(e),
      key = nearest(keys, t);
    if ((Math.abs(t - key.t) * scale.clientWidth) / api.movie().duration <= 11) return key.t;
  }
  function start(e) {
    if (drag || e.button !== 0 || !e.isPrimary) return;
    e.preventDefault();
    strip.focus({ preventScroll: true });
    strip.setPointerCapture(e.pointerId);
    const from = hit(e);
    drag = { id: e.pointerId, layer: api.selected(), from, x: e.clientX, to: from };
    api.seek(from ?? snap(time(e)));
  }
  function preview(e) {
    if (!drag) {
      strip.classList.toggle("mot-grab", hit(e) !== undefined);
      return;
    }
    if (e.pointerId !== drag.id) return;
    if (drag.from === undefined) {
      const to = snap(time(e));
      if (to !== api.time()) api.seek(to);
      return;
    }
    const dx = e.clientX - drag.x;
    const duration = api.movie().duration;
    const t = drag.from + (dx * duration) / scale.getBoundingClientRect().width;
    drag.to = Math.abs(dx) < 3 ? drag.from : snap(Math.max(0, Math.min(duration, t)));
    previewTime(drag.to);
    const key = rail.children[drag.layer.keys.findIndex((k) => k.t === drag.from)];
    key.style.left = percent(drag.to, duration);
    key.classList.add("mot-moving");
  }
  function finish(commit) {
    if (!drag) return;
    const { id, from, to, layer } = drag;
    drag = null;
    if (strip.hasPointerCapture(id)) strip.releasePointerCapture(id);
    if (from === undefined || api.selected() !== layer) return;
    if (commit && api.time() === from && strip.checkVisibility()) moveKey(api, from, to);
    render();
  }
  strip.onpointerdown = start;
  strip.onpointermove = preview;
  strip.onpointerup = (e) => {
    if (e.pointerId === drag?.id) finish(true);
  };
  strip.onlostpointercapture = (e) => {
    if (e.pointerId === drag?.id) finish(false);
  };
  strip.onkeydown = (e) => {
    if (drag) {
      e.preventDefault();
      if (e.key === "Escape") finish(false);
      return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      if (!e.repeat && !api.playing()) removeKey(api);
      return;
    }
    if (!e.repeat) repeat = Symbol();
    navigate(e, api, repeat);
  };
  return () => {
    if (drag && (drag.layer !== api.selected() || api.playing() || api.projecting())) finish(false);
  };
}

export function timeline(root, api) {
  const duration = api.movie().duration;
  const panel = document.createElement("div");
  panel.className = "mot-timeline";
  panel.innerHTML = markup(duration);
  root.append(panel);
  const find = (s) => panel.querySelector(s),
    strip = find(".mot-strip"),
    rail = find(".mot-rail"),
    head = find(".mot-head"),
    ease = find("select");
  const buttons = Object.fromEntries([...panel.querySelectorAll("button")].map((el) => [el.dataset.mot, el]));
  const check = gestures(strip, api, refresh, showTime);
  const at = () => api.selected()?.keys.find((k) => k.t === snap(api.time()));
  function step(direction) {
    if (markers.length) api.seek(jump(markers, snap(api.time()), direction));
  }
  buttons.start.onclick = () => api.seek(0);
  buttons.play.onclick = () => (api.playing() ? api.pause() : api.play());
  buttons.prev.onclick = () => step(-1);
  buttons.next.onclick = () => step(1);
  buttons.add.onclick = () => {
    if (!at()) api.patch({});
    strip.focus({ preventScroll: true });
  };
  buttons.remove.onclick = () => {
    removeKey(api);
    strip.focus({ preventScroll: true });
  };
  ease.onchange = () => {
    if (at()) api.patch({ ease: ease.value });
  };

  let playing, previous, markers;
  function transport() {
    if (playing === api.playing()) return;
    playing = api.playing();
    previous = undefined;
    buttons.play.innerHTML = icon(playing ? "pause" : "play");
    buttons.play.title = playing ? "Pause" : "Play";
    buttons.play.setAttribute("aria-label", buttons.play.title);
  }
  function showTime(t) {
    head.style.left = percent(t, duration);
    find(".mot-readout b").textContent = `${snap(t).toFixed(1)}s`;
  }
  function showEase(key) {
    ease.disabled = !key;
    ease.parentElement.title = key ? "Motion after this keyframe" : "Select a keyframe to change motion";
    ease.value = key?.ease ?? "";
    find(".mot-ease path").setAttribute("d", icons[key?.ease ?? "smooth"]);
    find(".mot-ease span").textContent = key ? ease.selectedOptions[0].text.split(" · ")[0] : "Easing";
  }
  function tick() {
    transport();
    const t = snap(api.time());
    if (previous === t) {
      head.style.left = percent(api.time(), duration);
      return;
    }
    previous = t;
    showTime(api.time());
    strip.setAttribute("aria-valuenow", String(t));
    strip.setAttribute("aria-valuetext", `${t.toFixed(1)} seconds${at() ? ", keyframe" : ""}`);
    const key = playing ? null : at();
    for (const marker of rail.children) marker.classList.toggle("mot-current", Number(marker.dataset.t) === t);
    buttons.add.disabled = playing || !api.selected() || !!key;
    buttons.remove.disabled = !key || markers.length === 1;
    buttons.remove.title = key && markers.length === 1 ? "Keep at least one keyframe" : "Remove this keyframe";
    showEase(key);
  }
  function refresh() {
    check();
    const selected = api.selected(),
      keys = selected?.keys ?? [];
    find(".mot-layer").textContent = selected ? selected.text || asset(selected.asset).label : "Timeline";

    rail.classList.toggle("mot-overview", !selected);
    markers = selected
      ? keys.map((k) => k.t)
      : [...new Set(api.movie().objects.flatMap((o) => o.keys.map((k) => k.t)))].sort((a, b) => a - b);
    buttons.prev.disabled = buttons.next.disabled = !markers.length;
    rail.innerHTML = markers.map((t) => `<i data-t="${t}" style="left:${percent(t, duration)}"></i>`).join("");
    find(".mot-count").textContent = selected
      ? `${keys.length} keyframe${keys.length === 1 ? "" : "s"}`
      : "10-second loop";
    find("#mot-guide").textContent = selected
      ? "Choose a diamond to set easing · Drag to retime"
      : "Select a layer to animate it";
    previous = undefined;
    tick();
  }
  refresh();
  return { refresh, tick, destroy: () => panel.remove() };
}
