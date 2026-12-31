import { ground } from "./garden-plan.js";
import * as T from "./graphics.js";
import { capture, blend, blocked, workstation } from "./drive-desk.js";
import { locomotion } from "./drive-motion.js";
import { touchInput } from "./drive-touch.js";

const { clamp, damp, lerp, smoothstep } = T.MathUtils;
const { sin, cos } = Math;

// Trace from the eyes, never from the previous frame. A wall must retract
// the boom immediately, but we ease it back out when the obstruction clears.
function shoulder(camera, clip) {
  const anchor = new T.Vector3(),
    end = new T.Vector3();
  let reach = 0;
  function follow(player, radius, pitch, dt) {
    const { yaw } = player;
    anchor.copy(camera.position);
    const slope = Math.max(-1.51, pitch - 0.19);
    const back = cos(slope) * radius;
    const right = Math.min(0.57, camera.aspect * radius * 0.33);
    const drop = player.seated ? 0.24 : 0.38;
    end.set(sin(yaw) * back + cos(yaw) * right, -sin(slope) * radius - drop, cos(yaw) * back - sin(yaw) * right);
    // Stay under the transoms and slatted shade even when jumping.
    if (end.y > 0) end.multiplyScalar(clamp((2.68 + ground(player.x, player.z) - anchor.y) / end.y, 0, 1));
    end.add(anchor);
    const clear = clip(anchor, end).distanceTo(anchor);
    reach = Math.min(clear, damp(reach, clear, 10, dt));
    const scale = reach / Math.max(0.001, anchor.distanceTo(end));
    camera.position.lerp(end, scale);
    camera.rotation.x = lerp(pitch, slope, scale);
    // Hide the avatar before its head obscures the centre reticle. Separate
    // entry / exit thresholds suppress flicker when grazing a door frame.
    return reach > (player.third ? 0.82 : 1.01);
  }
  return {
    follow,
    reset() {
      reach = 0;
    },
  };
}
function overhead(camera, zoom) {
  camera.fov = 48;
  const height = Math.max(13, 18 / camera.aspect) * zoom;
  camera.position.set(0, 0.74 + height / (2 * Math.tan(T.MathUtils.degToRad(24))), -17);
  camera.rotation.set(-Math.PI / 2, 0, 0);
}
export function navigation(canvas, hooks) {
  const camera = new T.PerspectiveCamera(66, 1, 0.018, 300);
  camera.rotation.order = "YXZ";
  const desk = workstation(camera, hooks);
  const boom = shoulder(camera, hooks.clip);
  let planning = false,
    third = false,
    pitch = 0,
    lens = 1,
    radius = 2.86,
    planScale = 1;
  let transition, tour;
  function release() {
    if (!tour) return;
    tour = null;
    resetInput();
    hooks.onWalk(null);
  }
  function stroll(path) {
    const { x, z, yaw } = path.start;
    third = false;
    teleport(x, z, yaw);
    pitch = path.start.pitch;
    tour = path;
    hooks.onWalk(0);
  }
  function guide(dt) {
    if (!dt) return;
    const p = tour.advance(dt);
    motion.follow(dt, p);
    const d = p.yaw - player.yaw;
    player.yaw += damp(0, Math.atan2(sin(d), cos(d)), 7, dt);
    pitch = damp(pitch, p.pitch, 7, dt);
    hooks.onWalk(p.progress);
    if (p.done || Math.hypot(p.x - player.x, p.z - player.z) > 0.24) release();
  }
  const touch = touchInput(canvas, () => !planning && !desk.busy, hooks.tap);
  const motion = locomotion(hooks.move, touch, hooks.onFoot);
  const { player, keys, resetInput } = motion;
  window.addEventListener("blur", resetInput);

  function look(x, y) {
    if (desk.busy || planning) return;
    const rate = nav.sensitivity * (third ? 1 : lens);
    const angle = player.yaw - x * rate;
    if (x) player.yaw = Math.atan2(sin(angle), cos(angle));
    pitch = clamp(pitch - y * rate, -1.46, 1.42);
  }
  function drag(x, y) {
    if (desk.inspecting) return desk.drag(x, y);
    look(x * 0.0082, y * 0.0069);
  }
  function zoom(amount) {
    const delta = Math.exp(amount * 0.00165);
    if (desk.inspecting) return desk.zoom(delta);
    if (planning) planScale = clamp(planScale * delta, 0.55, 1.2);
    else if (third) radius = clamp(radius * delta, 1.25, 4.45);
    else lens = clamp(lens * delta, 0.47, 1.19);
  }
  function teleport(x, z, yaw = 0, tilt = 0) {
    release();
    motion.place(x, z, yaw);
    boom.reset();
    planning = false;
    transition = null;
    pitch = tilt;
    lens = 1;
    player.third = false;
  }
  function home() {
    third = false;
    radius = 2.86;
    teleport(0, 8);
  }
  function plan() {
    home();
    planning = true;
    planScale = 1;
  }
  function easePose(seconds) {
    transition = nav.reduced ? null : { start: capture(camera), seconds, time: 0 };
  }
  function walking() {
    if (planning || desk.busy) return;
    third = !third;
    if (third) {
      transition = null;
      boom.reset();
    } else easePose(0.23);
  }
  function sit(seat) {
    easePose(0.42);
    motion.place(seat.x, seat.z, seat.yaw, seat);
    pitch = -0.075;
  }
  function stand() {
    if (!player.seated) return;
    easePose(0.34);
    motion.stand();
  }
  function jump() {
    if (player.seated) stand();
    else motion.jump();
  }
  function go(point, instant) {
    resetInput();
    transition = null;
    desk.go(point, instant);
    player.third = false;
  }
  function advance(dt) {
    motion.turn(dt, look);
    const seated = player.seated;
    if (tour) guide(dt);
    else motion.step(dt);
    if (seated && !player.seated) easePose(0.34);
    if (!third && !player.seated) player.bodyYaw = player.yaw;
  }
  function frame(dt) {
    advance(dt);
    const height = player.seated ? 1.2 : 1.63;
    const bob = nav.reduced || third ? 0 : motion.bob;
    camera.position.set(player.x, height + player.y + bob, player.z);
    camera.rotation.set(pitch, player.yaw, 0);
    player.third = third && boom.follow(player, radius, pitch, nav.reduced ? 1 : dt);
    lensEffect(dt);
  }
  function lensEffect(dt) {
    const extra = clamp((1 - camera.aspect) * 28, 0, 17);
    const fov = (third ? 61 : 66 * lens) + extra + (nav.reduced ? 0 : 5 * motion.rush);
    camera.fov = nav.reduced ? fov : damp(camera.fov, fov, 14, dt);
  }
  function interpolate(dt) {
    if (!transition) return;
    const { start, seconds } = transition;
    transition.time += dt;
    const end = capture(camera);
    if (transition.time >= seconds || blocked(hooks.clip, start.eye, end.eye)) {
      transition = null;
      return;
    }
    blend(camera, start, end, smoothstep(transition.time, 0, seconds));
  }
  function tick(dt) {
    dt = clamp(dt, 0, 0.1);
    camera.aspect = Math.max(1, canvas.clientWidth) / Math.max(1, canvas.clientHeight);
    if (desk.busy) desk.tick(dt);
    else if (planning) overhead(camera, planScale);
    else {
      frame(dt);
      interpolate(dt);
    }
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
  const nav = {
    camera,
    keys,
    player,
    tick,
    go,
    back: desk.back,
    inspect: (on) => desk.inspect(on, nav.reduced),
    get inspecting() {
      return desk.inspecting;
    },
    get station() {
      return desk.station;
    },
    home,
    plan,
    walking,
    zoom,
    drag,
    teleport,
    sit,
    stand,
    jump,
    resetInput,
    release,
    stroll,
    get strolling() {
      return !!tour;
    },
    sensitivity: 1,
    reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
    get busy() {
      return desk.busy;
    },
    get onFoot() {
      return !third && !planning;
    },
  };
  home();
  tick(0);
  return nav;
}
