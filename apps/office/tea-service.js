import { brush, maple, valley } from "./tea-valley.js";
import { kettlePlate, cup, teas } from "./tea-porcelain.js";

const unit = (f) => Math.max(0, Math.min(1, f));
function ease(n) {
  const f = unit(n);
  return f * f * (3 - 2 * f);
}
const far = { x: 555, y: 474 },
  near = { x: 696, y: 540 };
function steam({ line }, x, y, t) {
  for (let i = 0; i < 3; i++) {
    const dx = 18 * Math.sin(t * 1.23 + i * 2);
    line(`M${x + i * 15 - 21} ${y}c${dx} -31 ${-dx * 2} -37 0 -67s${dx * 2} -55 ${dx} -72`, "#fff7e959", 4 + i);
  }
}
function chime(b, t) {
  const { c, oval, line, bar, gradient } = b;
  c.save();
  c.translate(755, 105);
  c.rotate(0.04 * Math.cos(0.95 * t));
  bar(-1, 0, 2, 59, "#3d2832");
  oval(0, 41, 5, 5, "#b83619");
  line("M-22 75Q-20 46 0 46Q20 46 22 75Z", gradient(-21, 51, 17, 73, "#121e2c", "#296767", "#17354a"));
  oval(0, 74, 22, 5, "#d4913b");
  oval(0, 75, 21, 4, "#191526");
  oval(0, 77, 6, 6, "#eeba65");
  line("M-18 64Q0 68 18 64", "#e8b656", 2);
  c.translate(0, 77);
  c.rotate(0.13 + 0.2 * Math.sin(t * 0.86));
  bar(-0.8, 2, 1.6, 36, "#a3361c");
  line("M-9 29H9L10 108L-9 104Z", "#ffedbb");
  maple(b, 0, 55, 8, 0.3, "#b83f1d");
  line("M0 68V93", "#ab3419", 1);
  c.restore();
}
function outside(b, t, rain) {
  chime(b, t);
  if (rain)
    for (let i = 0; i < 155; i++) {
      const y = (t * 529 + i * 87) % 436,
        x = 130 + ((i * 347) % 717) - y * 0.16;
      b.line(`M${x} ${y}l-4 24`, "#e5fdff80", 1.2);
    }
  for (let i = 0; i < 5; i++) {
    const y = (t * 31 + i * 183) % 411;
    const x = 148 + ((i * 83) % 520) + 94 * Math.sin(i * 7 + t * 0.6);
    maple(b, x, y, (5 + i) * unit((411 - y) / 62), t * 0.47 + i, i % 2 ? "#be4023" : "#ef8b23");
  }
}
function pot(b, plate, p, t) {
  const height = ease(p / 0.65) - ease((p - 3.35) / 0.75),
    move = ease((p - 1.65) / 0.78);
  const angle = 0.55 * height - 0.25 * Math.sin(Math.PI * move);
  const x = 284 + (far.x - 545 + move * (near.x - far.x)) * height;
  const y = 448 - (176 - 46 * move) * height;
  const tx = x + 215 * Math.cos(angle) + 78 * Math.sin(angle),
    ty = y + 215 * Math.sin(angle) - 78 * Math.cos(angle);
  const flow = (p > 0.65 && p < 1.65) || (p > 2.43 && p < 3.35);
  if (flow) {
    const end = (p < 2 ? far.y : near.y) - 35;
    const path = `M${tx} ${ty}Q${tx + 12} ${ty + 12} ${tx + 36} ${end}`;
    b.line(path, "#ebf7ef8f", 9);
    b.line(path, "#fff7cf", 2);
    for (let i = 0; i < 4; i++) b.oval(tx + 28 + i * 6, end - ((i * 9 + 20 * t) % 15), 1.6, 3, "#fbfff0");
  }
  b.c.save();
  b.c.translate(x, y);
  b.c.rotate(angle);
  b.c.drawImage(plate, -170, -270, 410, 400);
  b.c.restore();
  if (!flow) steam(b, tx - 14, ty - 3, t);
}
function drink(b, s, point, front) {
  const { c, oval } = b;
  const filled = unit((s.p - (front ? 2.43 : 0.65)) / (front ? 0.92 : 1));
  const up = front ? Math.sin(Math.PI * s.sip) : 0;
  c.save();
  c.translate(point.x, point.y);
  oval(8, 61, 89, 22, "#27101aaa");
  oval(0, 53, 92, 25, "#231e27");
  oval(0, 51, 90, 24, "#bd843c");
  oval(0, 49, 86, 22, "#301d24");
  c.translate(-55 * up, -132 * up);
  c.scale(1 + 0.43 * up, 1 + 0.43 * up);
  const sip = front ? s.sips * 0.25 : 0;
  cup(
    b,
    s.tea,
    filled - sip,
    front,
    ease((s.p - (front ? 2.43 : 0.65)) / 2.8),
    filled < 1 && filled > 0 ? (s.t * 4) % 1 : 0,
  );
  if (filled > sip) steam(b, 6, -42, s.t + point.x);
  c.restore();
}
function view(canvas, api) {
  const base = document.createElement("canvas"),
    plate = kettlePlate();
  let scale, ox, oy, sky;
  const b = brush(canvas.getContext("2d"));
  function resize() {
    const d = Math.min(devicePixelRatio, 2, 1620 / canvas.clientWidth, 1470 / canvas.clientHeight);
    base.width = canvas.width = Math.ceil(canvas.clientWidth * d);
    base.height = canvas.height = Math.ceil(canvas.clientHeight * d);
    scale = Math.min(canvas.width / 842, canvas.height / 708);
    ox = canvas.width / 2 - scale * 441;
    oy = canvas.height / 2 - scale * 348;
    const ctx = base.getContext("2d");
    ctx.setTransform(scale, 0, 0, scale, ox, oy);
    sky = api.getSky();
    valley(brush(ctx), sky);
  }
  function draw(s) {
    if (!sky) return;
    b.c.resetTransform();
    b.c.drawImage(base, 0, 0);
    b.c.setTransform(scale, 0, 0, scale, ox, oy);
    outside(b, s.t, sky.rain);
    b.oval(289, 542, 172, 40, "#25131997");
    b.oval(283, 533, 164, 36, "#231f23");
    b.oval(283, 529, 153, 31, "#815340");
    b.oval(283, 526, 144, 30, "#361d24");
    drink(b, s, far, false);
    drink(b, s, near, true);
    pot(b, plate, s.p, s.t);
  }
  function point(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (((e.clientX - rect.left) * canvas.width) / rect.width - ox) / scale,
      y: (((e.clientY - rect.top) * canvas.height) / rect.height - oy) / scale,
    };
  }
  return { draw, resize, point };
}
function advance(s, dt, sound, notify) {
  const before = s.p;
  s.p += dt * s.rate;
  if (before < 0.65 && s.p >= 0.65) sound("pour");
  if (before < 2.43 && s.p >= 2.43) sound("pour");
  if (before < 4.1 && s.p >= 4.1) {
    sound("set-tea");
    notify("steeping");
  }
  if (s.p >= 5.5) {
    s.served = true;
    sound("steep");
    notify("ready");
  }
}
function taste(s, dt, sound, notify) {
  const last = s.sip;
  s.sip = Math.min(1, s.sip + dt * 0.72);
  if (last < 0.5 && s.sip >= 0.5) {
    s.sips++;
    sound("sip");
  }
  if (s.sip === 1) {
    s.sip = 0;
    sound("set-tea");
    notify(s.sips === 4 ? "empty" : "ready");
  }
}
export function service(canvas, api, notify) {
  const scene = view(canvas, api),
    motion = matchMedia("(prefers-reduced-motion: reduce)");
  const s = { t: 0, tea: teas[0] };
  let running = false,
    frame,
    then,
    touch;
  const reduced = () => api.getReduced() || motion.matches;
  function release() {
    if (touch && canvas.hasPointerCapture(touch.id)) canvas.releasePointerCapture(touch.id);
    touch = null;
    s.rate = 1;
  }
  function prepare(tea) {
    release();
    Object.assign(s, { tea, p: 0, sip: 0, sips: 0, brewing: false, served: false });
    if (running) scene.draw(s);
  }
  function pour() {
    if (s.brewing) return;
    s.brewing = true;
    notify("pouring");
    if (reduced()) {
      s.p = 6;
      s.served = true;
      api.sound("pour");
      notify("ready");
      scene.draw(s);
    }
  }
  function sip() {
    if (!s.served || s.sip || s.sips >= 4) return;
    s.sip = 0.001;
    if (reduced()) {
      taste(s, 2, api.sound, notify);
      scene.draw(s);
    }
  }
  function paint(now) {
    frame = requestAnimationFrame(paint);
    const quiet = reduced();
    if (quiet && (!s.brewing || s.served) && !s.sip) return;
    if (now - then < 31) return;
    const dt = quiet ? 7 : Math.min(0.068, (now - then) / 1000);
    then = now;
    s.t += dt;
    if (s.brewing && !s.served) advance(s, dt, api.sound, notify);
    if (s.sip) taste(s, dt, api.sound, notify);
    scene.draw(s);
  }
  function resize() {
    if (running && canvas.clientWidth && canvas.clientHeight) {
      scene.resize();
      scene.draw(s);
    }
  }
  const observer = new ResizeObserver(resize);
  function show(on) {
    running = on;
    cancelAnimationFrame(frame);
    observer.disconnect();
    release();
    if (!on) return;
    then = performance.now();
    observer.observe(canvas);
    frame = requestAnimationFrame(paint);
  }
  const kettle = (x, y) => x > 105 && x < 504 && y > 165 && y < 570;
  canvas.onpointerdown = (e) => {
    if (touch || e.button !== 0) return;
    const { x, y } = scene.point(e);
    if (s.served && Math.hypot(x - near.x, y - near.y) < 110) return sip();
    if (s.brewing || !kettle(x, y)) return;
    canvas.setPointerCapture(e.pointerId);
    touch = { id: e.pointerId, y };
    pour();
  };
  canvas.onpointermove = (e) => {
    const { x, y } = scene.point(e);
    if (touch?.id === e.pointerId) s.rate = 0.4 + 1.45 * unit((touch.y - y + 85) / 200);
    else if (!s.brewing && kettle(x, y)) canvas.style.cursor = "grab";
    else
      canvas.style.cursor = s.served && s.sips < 4 && Math.hypot(x - near.x, y - near.y) < 110 ? "pointer" : "default";
  };
  canvas.onpointerup =
    canvas.onpointercancel =
    canvas.onlostpointercapture =
      (e) => {
        if (e.pointerId === touch?.id) release();
      };
  return { show, prepare, pour, sip, reduced };
}
