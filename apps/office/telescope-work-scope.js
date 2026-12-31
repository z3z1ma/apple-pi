import { other } from "./telescope-work-graph.js";
import { dial, surface, paint, hit } from "./telescope-work-plate.js";

function bounds(stars) {
  const values = (key) => stars.map((n) => n[key]);
  const l = Math.min(...values("x")),
    r = Math.max(...values("x")),
    t = Math.min(...values("y")),
    b = Math.max(...values("y"));
  return { x: (r + l) / 2, y: (t + b) / 2, w: Math.max(0.1, r - l), h: Math.max(0.1, b - t) };
}
function pan(canvas, select, move, hover) {
  let drag;
  canvas.onpointerdown = (e) => {
    if (e.button || !e.isPrimary) return;
    canvas.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, slid: false };
  };
  canvas.onpointermove = (e) => {
    if (!drag) return hover(e.offsetX, e.offsetY);
    if (e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    if (!drag.slid && Math.hypot(dx, dy) < 5) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, slid: true };
    move(dx, dy);
  };
  canvas.onpointerup = (e) => {
    if (e.pointerId !== drag?.id) return;
    if (!drag.slid) select(e.offsetX, e.offsetY);
    drag = null;
  };
  canvas.onlostpointercapture = canvas.onpointercancel = () => {
    drag = null;
  };
  canvas.onpointerleave = () => hover(-50, -50);
}
export function scope(q, graph, choose) {
  const canvas = q("map"),
    status = q("target"),
    box = bounds(graph.stars);
  let w,
    h,
    c,
    sx = 1,
    sy = 1,
    dx = 0,
    dy = 0,
    zoom = 1,
    stars = [],
    sources = [],
    expanded = graph.stars.length <= 2,
    active,
    hot,
    path = [],
    frame;
  function project(n) {
    return { x: w / 2 + (n.x - box.x) * sx, y: h / 2 + (n.y - box.y) * sy };
  }
  function magnifyPoint(p) {
    p.x = w / 2 + dx + (p.x - w / 2) * zoom;
    p.y = h / 2 + dy + (p.y - h / 2) * zoom;
  }
  function draw() {
    if (!c || !active) return;
    const extras = expanded ? sources.slice(0, 16) : [];
    stars = paint(c, { w, h, project, magnifyPoint, close: zoom >= 1.6, extras }, graph, active, hot, path);
    q("out").disabled = zoom <= 1;
    q("in").disabled = zoom >= 12;
  }
  function update() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  }
  function hover(x, y) {
    const n = x < 0 || y < 0 ? null : hit(stars, x, y);
    if (hot === n) return;
    hot = n;
    canvas.style.cursor = n ? "pointer" : "";
    status.textContent = n ? `${n.title}${n.card ? " · @" + n.card.revision : ""}` : "";
    update();
  }
  function reset() {
    zoom = 1;
    dx = dy = 0;
    hover(-50, -50);
    draw();
  }
  function size() {
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    const unit = Math.min((w * 0.8) / box.w, (h * 0.75) / box.h);
    sx = Math.min((w * 0.8) / box.w, unit * 2.1);
    sy = Math.min((h * 0.75) / box.h, unit * 2.1);
    dial(q("dial"), w, h);
    c = surface(canvas, w, h);
    reset();
  }
  function move(x, y) {
    hover(-50, -50);
    const limit = (v, d) => Math.max(-d, Math.min(d, v));
    dx = limit(dx + x, (w * zoom) / 2);
    dy = limit(dy + y, (h * zoom) / 2);
    update();
  }
  function magnify(ratio, x = w / 2, y = h / 2) {
    const next = Math.min(12, Math.max(1, zoom * ratio)),
      k = next / zoom - 1;
    if (next === 1) return reset();
    zoom = next;
    move((dx + w / 2 - x) * k, (dy + h / 2 - y) * k);
  }
  canvas.onwheel = (e) => {
    e.preventDefault();
    magnify(Math.exp(-e.deltaY * (e.deltaMode ? 0.07 : 0.002)), e.offsetX, e.offsetY);
  };
  q("in").onclick = () => magnify(1.45);
  q("out").onclick = () => magnify(1 / 1.45);
  q("fit").onclick = reset;
  pan(
    canvas,
    (x, y) => {
      const node = hit(stars, x, y);
      if (node) choose(node);
    },
    move,
    hover,
  );
  canvas.onkeydown = (e) => {
    const actions = {
      ArrowLeft: () => move(40, 0),
      ArrowRight: () => move(-40, 0),
      ArrowUp: () => move(0, 40),
      ArrowDown: () => move(0, -40),
      "+": () => magnify(1.45),
      "-": () => magnify(1 / 1.45),
      Home: reset,
    };
    if (!Object.hasOwn(actions, e.key)) return;
    e.preventDefault();
    actions[e.key]();
  };
  const observer = new ResizeObserver(size);
  observer.observe(canvas);
  return {
    get sources() {
      return sources;
    },
    get expanded() {
      return expanded;
    },
    toggle() {
      expanded = !expanded;
      reset();
    },
    show(n, trail) {
      if (n.card || !sources.includes(n))
        sources = n.edges
          .map((e) => other(e, n))
          .filter((s) => !s.card)
          .sort((a, b) => b.edges.length - a.edges.length);
      active = n;
      path = trail;
      hover(-50, -50);
      draw();
      const p = stars.find((s) => s.node === active);
      if (!p) return;
      if (p.x < 20 || p.y < 20 || p.x > w - 20 || p.y > h - 20) move(w / 2 - p.x, h / 2 - p.y);
    },
    stop() {
      observer.disconnect();
      cancelAnimationFrame(frame);
    },
  };
}
