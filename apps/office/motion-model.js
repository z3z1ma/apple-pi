import { validateSong } from "./bell-score.js";
import { asset, scene } from "./motion-assets.js";

const length = 10;
const historyLimit = 100;
const idPattern = /^[a-zA-Z0-9_-]{1,64}$/;
function check(ok, reason) {
  if (!ok) throw new Error(reason);
}
function bounded(value, min, max) {
  check(Number.isFinite(value) && value >= min && value <= max, "Transform outside the stage limits.");
  return value;
}
function copy(value, max) {
  check(
    typeof value === "string" &&
      value.length <= max &&
      value.isWellFormed() &&
      !/[\p{Cc}\p{Bidi_Control}]/u.test(value),
    `Use plain text up to ${max} characters.`,
  );
  return value;
}
function key({ t, x, y, s, r, opacity, ease }) {
  const time = Math.round(bounded(t, 0, length) * 10) / 10;
  check(Math.abs(time - t) < 1e-9, "Place keyframes on tenths of a second.");
  check(["linear", "smooth", "hold"].includes(ease), "Unknown easing.");
  return {
    t: time,
    x: bounded(x, -1920, 2880),
    y: bounded(y, -1080, 1620),
    s: bounded(s, 0.05, 8),
    r: bounded(r, -3600, 3600),
    opacity: bounded(opacity, 0, 1),
    ease,
  };
}
function layer({ id, asset: name, text = "", color = "#fff3d6", keys }) {
  check(typeof id === "string" && idPattern.test(id), "Invalid layer ID.");
  check(typeof name === "string" && asset(name)?.id === name, "Unknown cut-out.");
  check(typeof color === "string" && /^#[\da-f]{6}$/i.test(color), "Unknown ink color.");
  check(
    Array.isArray(keys) && keys.length >= 1 && keys.length <= length * 10 + 1,
    "Each layer needs at least one keyframe.",
  );
  const frames = Array.from(keys, key).sort((a, b) => a.t - b.t);
  check(new Set(frames.map((k) => k.t)).size === frames.length, "Two keyframes at the same time.");
  return { id, asset: name, text: copy(text, 120), color, keys: frames };
}
function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
// Always rebuild the full graph, including any attached score. Never freeze a
// caller's draft or give an editor a handle into a previous undo checkpoint.
export function validateMovie({ title, bg, duration, objects, music }) {
  check(duration === length, "Only ten-second reels are supported.");
  check(typeof bg === "string" && scene(bg)?.id === bg, "Unknown backdrop.");
  check(Array.isArray(objects) && objects.length <= 32, "Use up to 32 layers.");
  const layers = Array.from(objects, layer);
  check(new Set(layers.map((o) => o.id)).size === layers.length, "Duplicate layer ID.");
  const score = music === null ? null : validateSong(music);
  if (score) copy(score.title, 60);
  return freeze({ title: copy(title, 60), bg, duration, objects: layers, music: score });
}

function loop(t, duration) {
  return t >= 0 && t <= duration ? t : ((t % duration) + duration) % duration;
}

// Ease belongs to the outgoing span. Unwrapped angles let an animator author
// full turns. Separate keys at 0 and duration deliberately make a jump cut.
export function pose({ keys }, t, duration = length) {
  const time = loop(t, duration);
  const index = keys.findIndex((k) => k.t > time);
  const from = index > 0 ? keys[index - 1] : keys.at(-1);
  const to = index < 0 ? keys[0] : keys[index];
  const start = from.t - (index === 0 ? duration : 0);
  const end = to.t + (index < 0 ? duration : 0);
  if (start === time) return { ...from, t: time };
  if (end === time) return { ...to, t: time };
  if (from.ease === "hold") return { ...from, t: time };
  const u = (time - start) / (end - start);
  const f = from.ease === "smooth" ? u * u * (3 - 2 * u) : u;
  const mix = (field) => from[field] + (to[field] - from[field]) * f;
  return { t: time, x: mix("x"), y: mix("y"), s: mix("s"), r: mix("r"), opacity: mix("opacity"), ease: from.ease };
}

export function history(initial) {
  const past = [],
    future = [];
  let current = validateMovie(initial),
    lastGesture;
  function edit(movie, gesture) {
    const next = validateMovie(movie);
    if (JSON.stringify(next) === JSON.stringify(current)) return current;
    if (!gesture || gesture !== lastGesture) {
      past.push(current);
      if (past.length > historyLimit) past.shift();
    }
    future.length = 0;
    lastGesture = gesture;
    current = next;
    return current;
  }
  function step(source, destination) {
    lastGesture = undefined;
    if (source.length) {
      destination.push(current);
      current = source.pop();
    }
    return current;
  }
  return {
    movie: () => current,
    edit,
    canUndo: () => !!past.length,
    canRedo: () => !!future.length,
    undo: () => step(past, future),
    redo: () => step(future, past),
  };
}
