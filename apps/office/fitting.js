import * as T from "./graphics.js";
import { stage } from "./fitting-stage.js";

const { PI, sin, cos, atan2 } = Math;
const { clamp, damp } = T.MathUtils;
const wrap = (angle) => atan2(sin(angle), cos(angle));

function handles(canvas, aim, change) {
  let drag;
  canvas.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    drag = { id: e.pointerId, origin: e.clientX, yaw: aim.yaw };
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = "grabbing";
    aim.point.set(0, 0);
  };
  canvas.onlostpointercapture = () => {
    drag = null;
    canvas.style.cursor = "grab";
    aim.point.set(0, 0);
  };
  canvas.onpointermove = (e) => {
    const r = canvas.getBoundingClientRect();
    if (drag) {
      if (e.pointerId === drag.id) change(drag.yaw + (PI * 1.57 * (e.clientX - drag.origin)) / r.width, aim.zoom);
    } else if (e.pointerType !== "touch") {
      aim.point.set((2 * (e.clientX - r.left)) / r.width - 1, (2 * (e.clientY - r.top)) / r.height - 1);
    }
  };
  canvas.onpointerleave = () => aim.point.set(0, 0);
  canvas.ondblclick = () => change(aim.yaw, aim.zoom > 1.5 ? 1 : 2.4);
  canvas.onwheel = (e) => {
    if (e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const delta = e.deltaY * (e.deltaMode ? 16 : 1);
    change(aim.yaw, aim.zoom * Math.exp(-0.0027 * delta));
  };
}
function view() {
  return { yaw: 0, zoom: 1, point: new T.Vector2() };
}
function follow(current, aim, dt, still) {
  current.yaw = still ? aim.yaw : wrap(current.yaw + damp(0, wrap(aim.yaw - current.yaw), 18, dt));
  current.zoom = still ? aim.zoom : damp(current.zoom, aim.zoom, 10, dt);
  if (still) current.point.set(0, 0);
  else current.point.lerp(aim.point, 1 - Math.exp(-9 * dt));
}
export function fitting(root, look, getReduced, onView) {
  const studio = stage(root);
  const { canvas, motion } = studio;
  const aim = view(),
    current = view();
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const still = () => reduced.matches || Boolean(getReduced?.());
  let frame,
    disposed = false,
    then = performance.now();
  function draw(now) {
    if (disposed) return;
    const dt = clamp((now - then) / 1000, 0, 0.08);
    then = now;
    const freeze = still();
    follow(current, aim, dt, freeze);
    motion.advance(dt, freeze);
    studio.paint(current, freeze);
    if (!freeze) frame = requestAnimationFrame(draw);
  }
  function refresh() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  }
  function change(yaw, zoom) {
    aim.yaw = wrap(yaw);
    aim.zoom = clamp(zoom, 1, 2.5);
    onView?.(aim.yaw, aim.zoom);
    refresh();
  }
  function dress(next) {
    studio.dress(next);
    refresh();
  }
  function pose(name) {
    motion.change(name);
    refresh();
  }
  function capture() {
    const freeze = still();
    // A still fitting has no continuous frame loop. Flush input that may
    // have arrived in the same frame as the shutter.
    if (freeze) {
      follow(current, aim, 0, true);
      motion.advance(0, true);
    }
    return studio.capture(current, freeze);
  }
  function resize() {
    studio.resize();
    refresh();
  }
  const observer = new ResizeObserver(resize);
  function dispose() {
    if (disposed) return;
    disposed = true;
    observer.disconnect();
    reduced.removeEventListener("change", refresh);
    cancelAnimationFrame(frame);
    studio.dispose();
  }
  studio.dress(look);
  handles(canvas, aim, change);
  reduced.addEventListener("change", refresh);
  observer.observe(root);
  resize();
  return {
    canvas,
    dress,
    pose,
    turn: (yaw) => change(yaw, aim.zoom),
    zoom: (level) => change(aim.yaw, level),
    reset: () => change(0, 1),
    capture,
    dispose,
  };
}
