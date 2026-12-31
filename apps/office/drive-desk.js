import * as T from "./graphics.js";
const { clamp, degToRad, lerp, smoothstep } = T.MathUtils;

function front(point, distance) {
  const { center, yaw } = point;
  return new T.Vector3(Math.sin(yaw) * distance, 0, Math.cos(yaw) * distance).add(center);
}
function focalDistance(point, aspect) {
  // Match the final screen to the viewport with a hair of overscan. On a
  // narrow canvas crop the physical monitor, not the interactive desktop.
  const height = Math.min(point.height, point.width / aspect);
  return Math.min(1.45, (height * 0.495) / Math.tan(degToRad(20)));
}
function studyView(point, aspect, t) {
  const approach = smoothstep(t, 0.31, 1);
  const pitch = lerp(-0.79, -1.32, approach);
  const range = focalDistance(point, aspect) + 0.56 * (1 - approach);
  const eye = new T.Vector3().setFromSphericalCoords(range, Math.PI / 2 + pitch, point.yaw).add(point.center);
  return { eye, yaw: point.yaw, pitch, fov: lerp(54, 40, approach) };
}
function focus(point, aspect) {
  if (point.index === -2) return studyView(point, aspect, 0).eye;
  return front(point, focalDistance(point, aspect));
}
export function capture(camera) {
  return { eye: camera.position.clone(), pitch: camera.rotation.x, yaw: camera.rotation.y, fov: camera.fov };
}
export function blend(camera, from, to, t) {
  const delta = to.yaw - from.yaw;
  camera.position.lerpVectors(from.eye, to.eye, t);
  camera.rotation.set(lerp(from.pitch, to.pitch, t), from.yaw + Math.atan2(Math.sin(delta), Math.cos(delta)) * t, 0);
  camera.fov = lerp(from.fov, to.fov, t);
}
export function blocked(clip, a, b) {
  return clip(a, b).distanceToSquared(b) > 0.0001;
}

// The walking sweep treats the whole desk as solid. Cross its rim above
// the lamp, then orbit inside the reserved footprint, always facing the glass.
const perch = 0.56;
function shoulder(point, origin) {
  const offset = origin.eye.clone().sub(point.center);
  const side = offset.x * Math.cos(point.yaw) - offset.z * Math.sin(point.yaw);
  return { turn: side < 0 ? -0.37 : 0.37, rise: 0.49, distance: 1.1, fov: 56 };
}
function orbit(point, view, aspect, progress) {
  // Ease the angle away before the HTML takes over. Interpolating eye
  // coordinates separately from yaw/pitch would let the monitor drift.
  const straight = smoothstep(progress, 0, 0.56);
  const zoom = smoothstep(progress, 0, 1);
  const yaw = point.yaw + view.turn * (1 - straight);
  const pitch = -view.rise * (1 - straight);
  const radius = lerp(view.distance, focalDistance(point, point.width / point.height), zoom);
  const eye = new T.Vector3().setFromSphericalCoords(radius, Math.PI / 2 + pitch, yaw).add(point.center);
  // The snapshot fills the glass at any viewport size. Ease the visible
  // width and height independently to match the live HTML without first
  // overshooting and then shrinking back on narrow canvases.
  const slope = Math.min(Math.tan(degToRad(55)), Math.tan(degToRad(view.fov / 2)) / Math.min(1, aspect / 1.12));
  const frame = 2 * view.distance * slope;
  const match = smoothstep(progress, 0.22, 0.96);
  const height = lerp(frame, point.height * 0.99, match);
  const width = lerp(frame * aspect, point.width * 0.99, match);
  const fov = T.MathUtils.radToDeg(2 * Math.atan(height / (2 * radius)));
  return { eye, pitch, yaw, ratio: width / height, fov };
}
function boardView(point, aspect, clip, t, cut) {
  if (point.index === -2) return studyView(point, aspect, t);
  const eye = focus(point, aspect);
  const target = { eye, yaw: point.yaw, pitch: 0, fov: 40 };
  if (!cut) return target;
  const start = clip(eye, front(point, eye.distanceTo(point.center) + 0.42));
  const progress = smoothstep(t, 0.31, 1);
  return { ...target, eye: start.lerp(eye, progress), fov: lerp(56, 40, progress) };
}

// A single reversible timeline: walking pose → perch → desktop. Inspection
// stops on the perch; returning uses the actual angle the visitor chose.
export function workstation(camera, { clip, fade, lean, arrived }) {
  let origin, point, view, approach, cut, finished, t;
  let goal = 0;
  function entry() {
    return view ? orbit(point, view, camera.aspect, 0).eye : focus(point, camera.aspect);
  }
  function needsCut() {
    const eye = entry();
    return origin.eye.distanceTo(eye) > 3.5 || blocked(clip, origin.eye, eye);
  }
  function go(destination, instant) {
    if (!point) origin = capture(camera);
    point = destination;
    approach = point.index >= 0 ? shoulder(point, origin) : null;
    view = approach;
    cut = needsCut();
    t = instant ? 1 : 0;
    goal = 1;
    finished = false;
  }
  function inspect(on, instant) {
    if (!view || !goal || t < perch) return false;
    if (on && finished && view === approach) view = { turn: 0.14, rise: 0.21, distance: 0.92, fov: 51 };
    goal = on ? perch : 1;
    finished = false;
    if (instant) t = goal;
    return true;
  }
  function drag(x, y) {
    view.turn = clamp(view.turn - x * 0.005, -0.81, 0.81);
    view.rise = clamp(view.rise + y * 0.004, -0.06, 0.86);
  }
  function zoom(delta) {
    const scale = clamp((view.distance / 0.92) * delta, 0.7, 1.36);
    view.distance = 0.92 * scale;
    view.fov = 51 + (scale - 1) * 45;
  }
  function back(instant) {
    if (!point) return;
    // A low orbit may no longer have a clear route back to the player.
    if (finished) view = approach;
    if (t >= perch) cut = needsCut();
    goal = 0;
    if (instant) t = 0;
  }
  function draw() {
    if (cut) {
      fade(smoothstep(t, 0, 0.22) - smoothstep(t, 0.37, 0.55));
      if (t < 0.31) return blend(camera, origin, origin, 0);
    }
    const pose = view
      ? orbit(point, view, camera.aspect, (t - perch) / (1 - perch))
      : boardView(point, camera.aspect, clip, t, cut);
    if (view) camera.aspect = pose.ratio;
    blend(camera, origin, pose, cut ? 1 : smoothstep(t, 0, view ? perch : 1));
  }
  function tick(dt) {
    const duration = view ? 1.04 : 0.75;
    const step = dt / duration;
    t = clamp(goal, t - 1.35 * step, t + step);
    draw();
    const active = point;
    if (!goal && !t) point = null;
    lean(active, t);
    if (goal === 1 && t === 1 && !finished) {
      finished = true;
      arrived();
    }
  }
  return {
    go,
    back,
    tick,
    inspect,
    drag,
    zoom,
    get inspecting() {
      return goal === perch;
    },
    get station() {
      return point?.index ?? null;
    },
    get busy() {
      return !!point;
    },
  };
}
