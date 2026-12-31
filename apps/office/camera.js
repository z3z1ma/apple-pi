import { PerspectiveCamera, Vector3, MathUtils } from "./graphics.js";
const { clamp, lerp, degToRad } = MathUtils;
const ease = (t) => t * t * (3 - 2 * t);
const up = new Vector3(0, 1, 0);
function pose(eye, target, fov = 49) {
  return { eye, target, fov };
}
function blend(a, b, t) {
  return pose(a.eye.clone().lerp(b.eye, t), a.target.clone().lerp(b.target, t), lerp(a.fov, b.fov, t));
}
function local(point, x, y, z) {
  return new Vector3(x, y, z).applyAxisAngle(up, point.yaw).add(point.center);
}
function shoulder(point) {
  const d = point.width / 0.78;
  return pose(local(point, 0.43 * d, 0.34 * d, 1.37 * d), point.center, 40);
}
function approach(point) {
  return pose(local(point, 0.7, 1.43, 2.27), point.center, 52);
}
function closeup(point, aspect) {
  const h = Math.min(point.height, point.width / aspect);
  return pose(local(point, 0, 0, (h * 0.499) / Math.tan(degToRad(20))), point.center, 40);
}
function path(nodes, t) {
  const i = Math.min(nodes.length - 2, Math.floor(t * (nodes.length - 1)));
  const s = ease(t * (nodes.length - 1) - i);
  const p = blend(nodes[i], nodes[i + 1], s);
  if (i === 2) {
    const side = nodes[2].eye.clone().sub(nodes[2].target);
    side.y = 0;
    const right = up.clone().cross(side).normalize();
    p.eye.addScaledVector(right, 0.14 * Math.sin(s * Math.PI));
  }
  return p;
}
export function navigation(canvas, { arrived, lean }) {
  const camera = new PerspectiveCamera(49, 1, 0.018, 250);
  camera.rotation.order = "YXZ";
  const keys = new Set();
  let yaw, pitch, radius, focus, walk, flight, origin, point;
  function home() {
    walk = false;
    yaw = 0.46;
    pitch = 0.37;
    radius = 8.75;
    focus = new Vector3(0, 0.92, -0.18);
    keys.clear();
  }
  home();
  function current() {
    const v = new Vector3().setFromSphericalCoords(walk ? 1 : radius, Math.PI / 2 - pitch, yaw);
    if (walk) return pose(focus.clone(), focus.clone().sub(v), 68);
    return pose(v.add(focus), focus.clone(), camera.aspect < 1 ? 68 : 49);
  }
  function confine() {
    focus.x = clamp(focus.x, -5.55, 5.55);
    focus.z = clamp(focus.z, -3.65, 4);
  }
  function move(x, z) {
    focus.add(new Vector3(x, 0, z).applyAxisAngle(up, yaw));
    confine();
  }
  function drag(x, y, pan) {
    if (pan) {
      move((-x * radius) / canvas.clientHeight, (-y * radius) / canvas.clientHeight);
      return;
    }
    yaw -= x * 0.006;
    pitch = clamp(pitch + (walk ? -1 : 1) * y * 0.005, walk ? -1.25 : 0.035, 1.48);
  }
  function zoom(amount) {
    if (walk) move(0, amount * 0.003);
    else radius = clamp(radius * Math.exp(amount * 0.0014), 0.66, 16);
  }
  function walking() {
    if (walk) return home();
    focus.copy(camera.position);
    confine();
    focus.y = 1.59;
    pitch = 0.06;
    walk = true;
  }
  function step(dt) {
    const stride = dt * (walk ? 2 : 3);
    const axis = (pos, neg) => stride * (Number(keys.has(pos)) - Number(keys.has(neg)));
    move(axis("d", "a"), axis("s", "w"));
    yaw += axis("arrowleft", "arrowright") * 0.65;
    pitch = clamp(pitch + axis("arrowdown", "arrowup") * 0.4, walk ? -1.25 : 0.035, 1.48);
  }
  function go(destination, instant) {
    if (!flight) origin = current();
    point = destination;
    keys.clear();
    flight = { t: instant ? 1 : 0, back: false };
  }
  function back(instant) {
    if (!flight) return;
    flight.back = true;
    if (instant) flight.t = 0;
  }
  function fly(dt) {
    const { back: reverse } = flight;
    flight.t = clamp(flight.t + (reverse ? -dt / 0.97 : dt / 1.48), 0, 1);
    const t = flight.t;
    const last = closeup(point, camera.aspect);
    const p =
      point.width > 1 ? blend(origin, last, ease(t)) : path([origin, approach(point), shoulder(point), last], t);
    lean(point, t);
    if (reverse && !t) flight = null;
    else if (!reverse && t === 1) arrived();
    return p;
  }
  function tick(dt) {
    camera.aspect = canvas.clientWidth / canvas.clientHeight;
    if (!flight) step(dt);
    const p = flight ? fly(dt) : current();
    camera.position.copy(p.eye);
    camera.lookAt(p.target);
    camera.fov = p.fov;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
  return {
    camera,
    keys,
    tick,
    go,
    back,
    home,
    plan() {
      home();
      pitch = 1.39;
      yaw = 0;
      radius = Math.max(10.6, 12 / camera.aspect);
    },
    walking,
    zoom,
    drag,
    get busy() {
      return !!flight;
    },
    get onFoot() {
      return walk;
    },
  };
}
