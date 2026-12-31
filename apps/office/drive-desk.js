import * as T from "./graphics.js";
const { clamp, degToRad, lerp, smoothstep } = T.MathUtils;

function front(point, distance) {
  const { center, yaw } = point;
  return new T.Vector3(Math.sin(yaw) * distance, 0, Math.cos(yaw) * distance).add(center);
}
function focus(point, aspect) {
  // Match the final screen to the viewport with a hair of overscan. On a
  // narrow canvas crop the physical monitor, not the interactive desktop.
  const height = Math.min(point.height, point.width / aspect);
  return front(point, Math.min(1.45, (height * 0.495) / Math.tan(degToRad(20))));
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

// Desk collision boxes deliberately include the occupied chair and monitor.
// Trace to a point above the tabletop, then lean down on the screen side
// of the seated person's shoulder, within the desk's reserved footprint.
function shoulder(point) {
  const eye = front(point, 0.83);
  eye.x += 0.39 * Math.cos(point.yaw);
  eye.z -= 0.39 * Math.sin(point.yaw);
  eye.y += 0.51;
  return { eye, pitch: -0.51, yaw: point.yaw + 0.44, fov: 56 };
}

// A local visit is one continuous push in, reversible even halfway through.
// Don't fly through a wall to a remote colleague: cut under a short dip to ink.
export function workstation(camera, { clip, fade, lean, arrived }) {
  let origin, point, approach, cut, reversing, finished, t;
  function go(destination, instant) {
    if (!point) origin = capture(camera);
    point = destination;
    approach = point.index >= 0 ? shoulder(point) : null;
    const eye = approach?.eye ?? focus(point, camera.aspect);
    cut = origin.eye.distanceTo(eye) > 3.5 || blocked(clip, origin.eye, eye);
    t = instant ? 1 : 0;
    reversing = finished = false;
  }
  function back(instant) {
    if (!point) return;
    reversing = true;
    if (instant) t = 0;
  }
  function draw() {
    const target = { eye: focus(point, camera.aspect), yaw: point.yaw, pitch: 0, fov: 40 };
    if (!cut) {
      if (!approach) return blend(camera, origin, target, smoothstep(t, 0, 1));
      if (t < 0.56) return blend(camera, origin, approach, smoothstep(t, 0, 0.56));
      blend(camera, approach, target, smoothstep(t, 0.56, 1));
      return;
    }
    fade(smoothstep(t, 0, 0.22) - smoothstep(t, 0.4, 0.71));
    if (t < 0.31) return blend(camera, origin, origin, 0);
    const start = approach ?? {
      ...target,
      eye: clip(target.eye, front(point, target.eye.distanceTo(point.center) + 0.42)),
      fov: 56,
    };
    blend(camera, start, target, smoothstep(t, 0.31, 1));
  }
  function tick(dt) {
    const duration = approach ? 1.04 : 0.75;
    t = clamp(t + ((reversing ? -1.35 : 1) * dt) / duration, 0, 1);
    draw();
    const active = point;
    if (reversing && !t) point = null;
    lean(active, t);
    if (!reversing && t === 1 && !finished) {
      finished = true;
      arrived();
    }
  }
  return {
    go,
    back,
    tick,
    get busy() {
      return !!point;
    },
  };
}
