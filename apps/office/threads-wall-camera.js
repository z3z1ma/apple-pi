function reach(value, whole, frame) {
  const limit = Math.max(0, (whole - frame) / 2) + frame / 4;
  return Math.max(-limit, Math.min(limit, value));
}
function gesture(points) {
  const [a, b = a] = points.values();
  return {
    x: (a.clientX + b.clientX) / 2,
    y: (a.clientY + b.clientY) / 2,
    d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
  };
}
function grips(stage, move) {
  const points = new Map();
  let dragging = false;
  stage.onpointerdown = (e) => {
    if (e.button !== 0) return;
    // A resize can detach a captured card before its pointer-up.
    if (e.isPrimary) points.clear();
    dragging = points.size > 0;
    points.set(e.pointerId, e);
    e.target.setPointerCapture(e.pointerId);
  };
  stage.onpointermove = (e) => {
    if (!points.has(e.pointerId)) return;
    const old = gesture(points);
    if (!dragging && points.size === 1 && Math.hypot(e.clientX - old.x, e.clientY - old.y) < 4) return;
    dragging = true;
    stage.classList.add("thw-drag");
    points.set(e.pointerId, e);
    const now = gesture(points);
    move(now.x - old.x, now.y - old.y, old.d > 8 ? now.d / old.d : 1, old);
  };
  stage.onpointerup =
    stage.onpointercancel =
    stage.onlostpointercapture =
      (e) => {
        points.delete(e.pointerId);
        if (!points.size) stage.classList.remove("thw-drag");
      };
  stage.addEventListener(
    "click",
    (e) => {
      if (dragging && e.detail) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );
}
export function camera(stage, scene, indicator) {
  let x = 0,
    y = 0,
    z = 1,
    manual = false,
    plan;
  function draw() {
    x = reach(x, plan.width * z, stage.clientWidth);
    y = reach(y, plan.height * z, stage.clientHeight);
    scene.style.transform = `translate(${x}px,${y}px) scale(${z})`;
    stage.style.backgroundPosition = `${x}px ${y}px`;
    stage.style.backgroundSize = `${20 * z}px ${20 * z}px`;
    indicator.textContent = `${Math.round(z * 100)}%`;
  }
  function move(dx, dy, factor = 1, point) {
    if (!plan) return;
    manual = true;
    const rect = stage.getBoundingClientRect(),
      px = point ? point.x - rect.left - rect.width / 2 : 0,
      py = point ? point.y - rect.top - rect.height / 2 : 0,
      scale = Math.max(Math.min(plan.fit, 0.45), Math.min(2.5, z * factor));
    x += dx + (px - x) * (1 - scale / z);
    y += dy + (py - y) * (1 - scale / z);
    z = scale;
    draw();
  }
  function fit() {
    manual = false;
    if (!plan) return;
    z = plan.fit;
    x = y = 0;
    draw();
  }
  function zoom(delta) {
    move(0, 0, delta === 0 ? 1 / z : 1.22 ** Math.sign(delta));
  }
  stage.onwheel = (e) => {
    e.preventDefault();
    move(0, 0, Math.exp(-e.deltaY * (e.deltaMode ? 0.06 : 0.002)), { x: e.clientX, y: e.clientY });
  };
  stage.onfocusin = (e) => {
    if (!plan || !e.target.closest(".thw-slot")) return;
    const r = e.target.getBoundingClientRect(),
      s = stage.getBoundingClientRect(),
      dx = Math.min(0, s.right - r.right - 4) + Math.max(0, s.left - r.left + 4),
      dy = Math.min(0, s.bottom - r.bottom - 4) + Math.max(0, s.top - r.top + 4);
    if (dx || dy) move(dx, dy);
  };
  grips(stage, move);
  return {
    fit,
    zoom,
    move,
    show(layout, reset) {
      plan = { width: layout.width, height: layout.height, fit: layout.fit };
      if (reset || !manual) fit();
      else draw();
    },
  };
}
