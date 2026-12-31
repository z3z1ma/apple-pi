import { wardrobe } from "./avatar.js";
import { studio } from "./encounter-portrait-studio.js";
import * as T from "./graphics.js";

const { smoothstep, damp, clamp, lerp } = T.MathUtils;
const { sin, cos, PI } = Math;

// Sweep a constant-length forearm around the moving elbow; the palm
// unfurls later than the wrist so it doesn't cut through the sleeve.
function greeting(height) {
  const elbow = new T.Vector3(),
    wrist = new T.Vector3();
  const rotation = new T.Quaternion(),
    angles = new T.Euler();
  return (time) => {
    const lift = smoothstep(time, 0, 0.52) * (1 - smoothstep(time, 1.17, 1.74));
    if (!lift) return;
    const wave = sin((time - 0.46) * 14.5) * smoothstep(lift, 0.75, 1);
    const arc = lerp(0.318, 2.91, lift);
    elbow.set(0.24 + 0.022 * lift, 1.003 + lift * (0.092 + (height - 1) * 0.48), 0.005 - 0.17 * lift);
    wrist.copy(elbow);
    wrist.x -= lift * (0.062 + 0.017 * wave);
    wrist.y -= cos(arc) * 0.277;
    wrist.z -= sin(arc) * 0.277;
    rotation.setFromEuler(angles.set(arc - 0.13 + 0.28 * lift ** 3, 1.25 - 1.14 * lift, wave * 0.32, "ZXY"));
    return { weight: 1, wrist, elbow, rotation };
  };
}

function sitting(style, stage) {
  const wave = greeting(style.height);
  const gaze = new T.Vector2();
  let yaw = 0;
  return (t, dt, view, tapped, still) => {
    // Eyes lead the head; shoulders follow through on a smaller arc.
    const x = still ? 0 : view.point.x,
      y = still ? 0 : view.point.y;
    gaze.x = damp(gaze.x, x, 7, dt);
    gaze.y = damp(gaze.y, y, 7, dt);
    yaw = still ? view.turn : damp(yaw, view.turn, 13, dt);
    const entrance = 1 - smoothstep(t, 0, 0.77);
    const hello = smoothstep(tapped, 0, 0.38) * (1 - smoothstep(tapped, 1.31, 1.78));
    const nod = Math.max(sin(PI * smoothstep(tapped, 0, 0.61)), sin(PI * smoothstep(t, 0.36, 0.94)));
    const twist = style.part * (0.23 + 0.21 * entrance) + gaze.x * 0.09;
    // Keep a raised hand clear of the eyes if a drag starts mid-wave.
    stage.paint(t, yaw * (1 - 0.68 * hello), -0.059 * hello, {
      attention: 1,
      twist,
      look: gaze.x * 0.23 - twist + style.part * 0.42 * entrance,
      tilt: style.part * (0.043 + 0.087 * hello) + gaze.x * 0.058,
      nod: 0.016 - gaze.y * 0.153 - 0.143 * nod,
      gazeX: x,
      gazeY: y,
      eyesOpen: still,
      smile: Math.max(hello, 0.82 * sin(PI * smoothstep(t, 0.32, 1.83))),
      right: wave(tapped),
    });
  };
}

function controls(canvas, view, onTurn, wave) {
  canvas.title = "Wave hello · Drag or use ← → to turn · Home to reset";
  canvas.tabIndex = 0;
  canvas.setAttribute("role", "button");
  canvas.setAttribute("aria-description", "Drag or press the left and right arrows to turn. Press Home to reset.");
  canvas.style.touchAction = "pan-y pinch-zoom";
  function turn(angle) {
    view.turn = clamp(angle, -1.09, 1.09);
    view.point.set(0, 0);
    onTurn();
  }
  let down, dragged;
  canvas.onpointerdown = (e) => {
    if (!e.isPrimary || e.button) return;
    canvas.setPointerCapture(e.pointerId);
    down = { x: e.clientX, turn: view.turn };
    dragged = false;
  };
  canvas.onpointermove = (e) => {
    if (!e.isPrimary) return;
    const r = canvas.getBoundingClientRect();
    if (down) {
      const dx = e.clientX - down.x;
      dragged ||= Math.abs(dx) > 5;
      if (dragged) turn(down.turn + (dx * 2.8) / r.width);
    } else {
      view.activeUntil = performance.now() + 650;
      // Align a level gaze to the eyes, not the center of the frame.
      view.point.set((2 * (e.clientX - r.left)) / r.width - 1, 1.65 * ((e.clientY - r.top) / r.height - 0.395));
    }
  };
  canvas.onlostpointercapture = () => {
    down = null;
  };
  canvas.onpointerleave = () => {
    view.activeUntil = performance.now() + 650;
    view.point.set(0, 0);
  };
  canvas.onclick = (e) => {
    if (dragged && e.detail) return;
    view.turn = 0;
    view.point.set(0, 0);
    wave();
  };
  canvas.onkeydown = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    switch (e.key) {
      case "ArrowLeft":
        turn(view.turn - 0.29);
        break;
      case "ArrowRight":
        turn(view.turn + 0.29);
        break;
      case "Home":
        turn(0);
        break;
      case "Enter":
      case " ":
        if (!e.repeat) canvas.click();
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };
}

// One disposable canvas per sitting. No live context or animation while
// the journal is closed, and no animation loop at all in still mode.
export function portrait(canvas, getReduced) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const isStill = () => reduced.matches || getReduced?.();
  const view = { point: new T.Vector2(), turn: 0, activeUntil: 0 };
  let stage,
    paint,
    frame,
    start,
    previous,
    tap = -Infinity,
    held = false;
  let visible = true;
  function animate(now) {
    // Idle breathing needs fewer frames than a hand or a tracking gaze.
    const active = now < view.activeUntil || now - tap < 1850 || now - start < 1850;
    if (now - previous < (active ? 14 : 31)) frame = requestAnimationFrame(animate);
    else draw(now);
  }
  function draw(now) {
    cancelAnimationFrame(frame);
    if (!stage || !visible) return;
    const dt = Math.max(0, (now - previous) / 1000);
    previous = now;
    if (isStill()) paint(2, Infinity, view, held ? 0.71 : Infinity, true);
    else {
      paint((now - start) / 1000, dt, view, (now - tap) / 1000, false);
      frame = requestAnimationFrame(animate);
    }
  }
  function refresh() {
    draw(performance.now());
  }
  function resize() {
    if (!stage || !canvas.clientWidth || !canvas.clientHeight) return;
    stage.resize(canvas.clientWidth, canvas.clientHeight);
    refresh();
  }
  function onTurn() {
    view.activeUntil = performance.now() + 650;
    if (isStill()) {
      held = false;
      refresh();
    }
  }
  function wave() {
    const now = performance.now();
    if (isStill()) {
      held = !held;
      draw(now);
    } else if (now - tap > 1780) tap = now;
  }
  const observer = new ResizeObserver(resize);
  const visibility = new IntersectionObserver(([entry]) => {
    if (visible === entry.isIntersecting) return;
    visible = entry.isIntersecting;
    refresh();
  });
  function hide() {
    cancelAnimationFrame(frame);
    observer.disconnect();
    visibility.disconnect();
    reduced.removeEventListener("change", refresh);
    stage?.dispose();
    stage = paint = null;
  }
  function show(seed) {
    const style = wardrobe(seed);
    stage = studio(canvas, seed, style);
    paint = sitting(style, stage);
    start = previous = performance.now();
    controls(canvas, view, onTurn, wave);
    observer.observe(canvas);
    visibility.observe(canvas);
    reduced.addEventListener("change", refresh);
  }
  return { show, hide };
}
