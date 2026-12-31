import { foam, leaf, heart } from "./coffee-foam.js";
const circle = 2 * Math.PI;
const clamp = (n) => Math.max(0, Math.min(1, n));
function contact(canvas, e) {
  const rect = canvas.getBoundingClientRect();
  return { x: (800 * (e.clientX - rect.left)) / rect.width, y: (600 * (e.clientY - rect.top)) / rect.height };
}
function valid(stage, { x, y }) {
  if (stage === "grind") return Math.hypot(x - 160, y - 220) < 165;
  if (stage === "brew") return Math.abs(x - 700) < 98 && y < 325;
  return stage === "milk" && Math.hypot(x - 360, y - 300) < 205;
}
function aim({ x, y }) {
  const d = Math.max(198, Math.hypot(x - 360, y - 300) / 0.965);
  return { x: (x - 360) / d, y: (y - 300) / d };
}
const angle = ({ x, y }) => Math.atan2(y - 220, x - 160);
const clean = { grind: 0, coffee: 0, milk: 0, angle: -0.8, lever: 0, flow: 0, point: { x: 0, y: 0 } };
export function station(canvas, s, sound, render) {
  Object.assign(s, clean);
  const cup = foam(s);
  let dirty = false,
    touch,
    automatic = false,
    all = false,
    nextSound = 0,
    pattern,
    step = 0,
    elapsed = 0;
  function lift() {
    dirty = true;
    if (touch && canvas.hasPointerCapture(touch.id)) canvas.releasePointerCapture(touch.id);
    touch = null;
    cup.lift();
    s.lever = s.flow = 0;
    nextSound = 0;
  }
  function stop() {
    lift();
    automatic = all = false;
    sound("coffee-stop");
  }
  function stage(name) {
    lift();
    s.stage = name;
    automatic = all && name !== "served";
    if (name === "milk" || (name === "served" && s.dairy === "black")) cup.reset();
    if (name === "milk") prepare(leaf);
    if (name === "served") {
      all = false;
      sound("china");
    }
    render();
  }
  function prepare(fn) {
    pattern = fn;
    step = elapsed = 0;
  }
  function order(auto) {
    Object.assign(s, clean);
    all = auto;
    stage(auto ? "grind" : "order");
  }
  function start(mode) {
    stop();
    if (mode === "clear") {
      cup.reset();
      render();
      return;
    }
    if (mode === "all") {
      order(true);
      return;
    }
    if (mode === "order") {
      order(false);
      return;
    }
    if (mode === "manual") {
      stage("grind");
      return;
    }
    if (mode === "serve") {
      stage("served");
      return;
    }
    if (s.stage === "milk" && mode !== "pause") {
      cup.reset();
      prepare(mode === "heart" ? heart : leaf);
    }
    automatic = mode !== "pause";
    render();
  }
  function cue(name, seconds) {
    if (s.time < nextSound) return;
    sound(name);
    nextSound = s.time + seconds;
  }
  function turn(delta) {
    if (!delta) return;
    s.angle += delta;
    s.grind = clamp(s.grind + Math.abs(delta) / (circle * 2.5));
    s.flow = 1;
    cue("grind", 0.35);
    if (s.grind >= 0.994) {
      s.grind = 1;
      stage("brew");
    }
  }
  canvas.onpointerdown = (e) => {
    const p = contact(canvas, e);
    if (touch || e.button !== 0 || !valid(s.stage, p)) return;
    if (automatic) {
      stop();
      render();
    }
    canvas.setPointerCapture(e.pointerId);
    touch = { id: e.pointerId, angle: angle(p), y: p.y };
    if (s.stage === "milk") s.point = aim(p);
    if (s.stage === "brew") s.lever = 0.56;
  };
  canvas.onpointermove = (e) => {
    if (touch?.id !== e.pointerId) return;
    const p = contact(canvas, e);
    if (s.stage === "milk") s.point = aim(p);
    if (s.stage === "brew") s.lever = clamp(0.56 + (p.y - touch.y) / 84);
    if (s.stage === "grind") {
      const delta = angle(p) - touch.angle;
      touch.angle = angle(p);
      turn(Math.atan2(Math.sin(delta), Math.cos(delta)));
    }
  };
  canvas.onpointerup =
    canvas.onpointercancel =
    canvas.onlostpointercapture =
      (e) => {
        if (touch?.id !== e.pointerId) return;
        if (s.stage === "milk" && !s.flow) cup.pour(s.point, 0.035);
        stop();
      };
  function extract(dt) {
    if (automatic) s.lever = clamp(s.lever + dt * 6);
    if (!s.lever) {
      if (s.flow) sound("coffee-stop");
      s.flow = nextSound = 0;
      return;
    }
    if (s.coffee < 0.95) cue("pull", 2);
    s.flow = s.lever;
    s.coffee = clamp(s.coffee + (s.flow * dt) / 1.95);
    if (s.coffee === 1) {
      sound("coffee-stop");
      stage(s.dairy === "black" ? "served" : "milk");
    }
  }
  function steam(dt) {
    s.flow = 1;
    cue("froth", 0.44);
    if (!automatic) {
      cup.pour(s.point, dt);
      return;
    }
    elapsed += dt;
    // Sample the pour at a fixed rate, independent of display refresh.
    while (step < 90 && step / 30 < elapsed) {
      s.point = cup.ribbon(pattern, ++step);
    }
    if (step < 90) return;
    if (all) stage("served");
    else {
      stop();
      render();
    }
  }
  function tick(dt) {
    s.time += dt;
    if (!automatic && !touch) {
      const redraw = dirty;
      dirty = false;
      return redraw;
    }
    if (s.stage === "grind") {
      if (automatic) turn(dt * 9.6);
      else s.flow = Math.max(0, s.flow - 6 * dt);
    } else if (s.stage === "brew") extract(dt);
    else steam(dt);
    return true;
  }
  return { start, tick, stop, auto: () => automatic };
}
