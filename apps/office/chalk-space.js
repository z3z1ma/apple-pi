import { node, cardFace, id } from "./chalk-view.js";
import { stroke, link, arc } from "./chalk-ink.js";

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
export const translated = (item, dx, dy) => (item.type === "link" ? item : { ...item, x: item.x + dx, y: item.y + dy });
function extent(points) {
  let x = Infinity,
    y = Infinity,
    r = -Infinity,
    b = -Infinity;
  for (const [px, py] of points) {
    x = Math.min(x, px);
    y = Math.min(y, py);
    r = Math.max(r, px);
    b = Math.max(b, py);
  }
  return { x, y, w: r - x, h: b - y };
}
const strokes = new WeakMap();
function bounds(item) {
  if (item.type === "card") return item;
  if (!strokes.has(item.points)) strokes.set(item.points, extent(item.points));
  return translated(strokes.get(item.points), item.x, item.y);
}
export function frame(items) {
  const points = [];
  let byId;
  for (const item of items) {
    if (item.type === "link") {
      byId ??= new Map(items.map((v) => [v.id, v]));
      const from = byId.get(item.from),
        to = byId.get(item.to);
      if (from && to) {
        const [x, y] = arc(from, to).label;
        points.push([x - 115, y - 18], [x + 115, y + 18]);
      }
      continue;
    }
    const { x, y, w, h } = bounds(item);
    points.push([x, y], [x + w, y + h]);
  }
  return points.length ? extent(points) : null;
}
export function overlaps(a, b) {
  return a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
}
function layer(world) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "ck-vectors");
  world.append(svg);
  return svg;
}
// Retain unchanged DOM while dragging: a move only affects its own elements and incident edges.
export function scene(world) {
  const below = layer(world),
    cards = node("div", "cards");
  world.append(cards);
  const above = layer(world);
  const layers = { link: below, card: cards, stroke: above };
  let cache = new Map();
  function needsFace(entry, item, from, to, active) {
    return !entry || entry.item !== item || entry.from !== from || entry.to !== to || entry.active !== active;
  }
  function draw(items, selected) {
    const next = new Map(),
      byId = new Map(items.map((v) => [v.id, v]));
    const tail = {};
    for (const item of items) {
      const { type, id: key } = item,
        from = byId.get(item.from),
        to = byId.get(item.to),
        active = selected.has(key);
      let entry = cache.get(key);
      if (needsFace(entry, item, from, to, active)) {
        const face = drawItem(item, from, to, active);
        face.dataset.id = key;
        entry?.face.replaceWith(face);
        entry = { face, item, from, to, active };
      }
      const { face } = entry,
        parent = layers[type];
      const previous = tail[type] || null;
      if (face.parentNode !== parent || face.previousSibling !== previous)
        parent.insertBefore(face, previous ? previous.nextSibling : parent.firstChild);
      next.set(key, entry);
      tail[type] = face;
    }
    for (const [key, { face }] of cache) if (!next.has(key)) face.remove();
    cache = next;
  }
  return draw;
}
function drawItem(item, from, to, active) {
  if (item.type === "card") return cardFace(item, active);
  if (item.type === "link") return link(item, from, to, active);
  return stroke(item, active);
}
function navigator(view, center) {
  const map = node("canvas", "map");
  map.width = 320;
  map.height = 192;
  map.title = "Jump to a part of the board";
  view.after(map);
  const ctx = map.getContext("2d");
  let scale, left, top;
  map.onpointerdown = (e) => {
    const r = map.getBoundingClientRect();
    center(
      left + ((e.clientX - r.left) * map.width) / r.width / scale,
      top + ((e.clientY - r.top) * map.height) / r.height / scale,
    );
  };
  return (items, window) => {
    map.hidden = !items.length;
    const full = frame([...items, { ...window, type: "card" }]);
    scale = Math.min(294 / full.w, 166 / full.h);
    left = full.x + (full.w - 320 / scale) / 2;
    top = full.y + (full.h - 192 / scale) / 2;
    ctx.clearRect(0, 0, 320, 192);
    for (const item of items) {
      if (item.type === "link") continue;
      const { x, y, w, h } = bounds(item);
      ctx.fillStyle = item.color;
      ctx.strokeStyle = "#1b342e44";
      const rect = [(x - left) * scale, (y - top) * scale, Math.max(4, w * scale), Math.max(4, h * scale)];
      ctx.fillRect(...rect);
      ctx.strokeRect(...rect);
    }
    const rect = [(window.x - left) * scale, (window.y - top) * scale, window.w * scale, window.h * scale];
    ctx.strokeStyle = "#1367af";
    ctx.lineWidth = 2;
    ctx.fillStyle = "#1367af12";
    ctx.fillRect(...rect);
    ctx.strokeRect(...rect);
  };
}
export function space(view, ctx) {
  const world = node("div", "world"),
    marquee = node("div", "marquee");
  view.append(world, marquee);
  marquee.hidden = true;
  const render = scene(world),
    map = navigator(view, center);
  let zoom = 1,
    tx = 0,
    ty = 0,
    request,
    shown = [];
  const size = () => ({ w: view.clientWidth, h: view.clientHeight });
  const mid = () => ({ x: size().w / 2, y: size().h / 2 });
  const worldAt = ({ x, y }) => ({ x: (x - tx) / zoom, y: (y - ty) / zoom });
  function local(e) {
    const r = view.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  function draw(items = ctx.items()) {
    shown = items;
    render(items, ctx.selected());
    schedule();
  }
  function schedule() {
    if (request) return;
    request = requestAnimationFrame(() => {
      request = 0;
      const { w, h } = size();
      if (!w || !h) return;
      map(shown, { x: -tx / zoom, y: -ty / zoom, w: w / zoom, h: h / zoom });
    });
  }
  let viewport, framing;
  function camera(z, point, anchor, scope = null) {
    viewport = size();
    framing = scope;
    zoom = clamp(z, 0.03, 4);
    tx = anchor.x - point.x * zoom;
    ty = anchor.y - point.y * zoom;
    world.style.transform = `translate(${tx}px,${ty}px) scale(${zoom})`;
    const pitch = 24 * zoom * (zoom < 0.18 ? 16 : zoom < 0.55 ? 4 : 1);
    view.style.backgroundPosition = `${tx - pitch / 2}px ${ty - pitch / 2}px`;
    view.style.backgroundSize = `${pitch}px ${pitch}px`;
    view.style.setProperty("--inv", 1 / zoom);
    ctx.scaled(Math.round(zoom * 100));
    schedule();
  }
  function center(x, y) {
    camera(zoom, { x, y }, mid());
  }
  function scale(factor, anchor = mid()) {
    camera(zoom * factor, worldAt(anchor), anchor);
  }
  function fit(items = ctx.items(), max = 1) {
    fitArea({ b: frame(items), max });
  }
  function fitArea(scope) {
    const { w, h } = size();
    const { b, max } = scope;
    if (!w || !h) {
      framing = scope;
      return;
    }
    if (!b) return camera(1, { x: 0, y: 0 }, mid());
    camera(
      Math.min(max, Math.max(1, w - 58) / Math.max(1, b.w), Math.max(1, h - 108) / Math.max(1, b.h)),
      { x: b.x + b.w / 2, y: b.y + b.h / 2 },
      mid(),
      scope,
    );
  }
  const pointers = new Map();
  let drag = null,
    spaceDown = false;
  const span = () => {
    const [a, b] = pointers.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  };
  const focused = () => view.focus({ preventScroll: true });
  function down(e) {
    if (e.button > 1 || ctx.busy() || pointers.size >= 2) return;
    e.preventDefault();
    focused();
    view.setPointerCapture(e.pointerId);
    const start = local(e),
      at = worldAt(start);
    pointers.set(e.pointerId, start);
    ctx.lock(true);
    if (pointers.size === 2) {
      draw();
      marquee.hidden = true;
      const initial = span();
      drag = { mode: "pinch", initial, zoom, at: worldAt(initial) };
      return;
    }
    const key = e.target.closest("[data-id]")?.dataset.id;
    const item = ctx.items().find((v) => v.id === key);
    drag = { at, start, item, shift: e.shiftKey, moved: false, mode: spaceDown || e.button === 1 ? "pan" : ctx.tool() };
    if (drag.mode === "select") selectStart(e);
    if (["pen", "marker"].includes(drag.mode)) inkStart(e);
  }
  function selectStart(e) {
    const { item, shift } = drag;
    if (!item) {
      drag.mode = shift ? "box" : "pan";
      drag.clear = !shift;
      return;
    }
    if (shift) {
      ctx.toggle(item.id);
      drag.mode = "toggle";
      return;
    }
    if (!ctx.selected().has(item.id)) ctx.pick([item.id]);
    drag.mode = e.target.closest(".ck-grip") ? "resize" : "move";
  }
  function inkStart(e) {
    const { x, y } = drag.at;
    drag.ink = {
      type: "stroke",
      id: id(),
      x,
      y,
      marker: drag.mode === "marker",
      color: ctx.color(),
      points: [[0, 0, e.pressure || 0.5]],
    };
    drag.mode = "ink";
  }
  function inkMove(e) {
    const ink = drag.ink,
      points = ink.points;
    const samples = e.getCoalescedEvents?.();
    for (const p of samples?.length ? samples : [e]) {
      const { x, y } = worldAt(local(p));
      const dx = Math.round((x - ink.x) * 10) / 10,
        dy = Math.round((y - ink.y) * 10) / 10;
      const last = points.at(-1);
      if (Math.hypot(dx - last[0], dy - last[1]) < 1) continue;
      if (points.length >= 2048) {
        points.splice(1, points.length - 1, ...points.filter((_, i) => i > 0 && i % 2 === 0));
      }
      points.push([dx, dy, Math.round((p.pressure || last[2]) * 100) / 100]);
    }
    // A preview is also a fresh geometry key for the minimap.
    drag.ink = { ...ink, points: points.slice() };
    drag.next = [...ctx.items(), drag.ink];
    draw(drag.next);
  }
  function resize(dx, dy) {
    const item = drag.item;
    const copy = { ...item, w: clamp(item.w + dx, 192, 1200), h: clamp(item.h + dy, item.source ? 176 : 100, 1200) };
    return ctx.items().map((v) => (v === item ? copy : v));
  }
  function move(e) {
    if (!pointers.has(e.pointerId) || !drag) return;
    const point = local(e);
    pointers.set(e.pointerId, point);
    if (drag.mode === "pinch") {
      const next = span();
      camera((drag.zoom * next.d) / drag.initial.d, drag.at, next);
      return;
    }
    const dx = point.x - drag.start.x,
      dy = point.y - drag.start.y;
    if (Math.hypot(dx, dy) > 3) drag.moved = true;
    if (drag.mode === "ink") return inkMove(e);
    if (!drag.moved) return;
    preview(point, Math.round(dx / zoom), Math.round(dy / zoom));
  }
  function preview(point, dx, dy) {
    const { mode, start, at } = drag;
    if (mode === "pan") return camera(zoom, at, point);
    if (mode === "box") {
      const b = extent([
        [point.x, point.y],
        [start.x, start.y],
      ]);
      marquee.hidden = false;
      Object.assign(marquee.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
      const p = worldAt(point);
      drag.box = extent([
        [p.x, p.y],
        [at.x, at.y],
      ]);
      return;
    }
    if (mode === "move") drag.next = ctx.items().map((v) => (ctx.selected().has(v.id) ? translated(v, dx, dy) : v));
    if (mode === "resize") drag.next = resize(dx, dy);
    if (drag.next) draw(drag.next);
  }
  function finish(d) {
    if (d.next) return ctx.commit(d.next);
    if (d.mode === "ink") return ctx.commit([...ctx.items(), d.ink]);
    if (d.box) {
      const hits = ctx.items().filter((v) => v.type !== "link" && overlaps(d.box, bounds(v)));
      ctx.pick([...ctx.selected(), ...hits.map((v) => v.id)]);
      return;
    }
    if (!d.moved) tap(d);
  }
  let last;
  function tap(d) {
    if (d.mode === "link") return ctx.connect(d.item);
    if (!["pan", "move"].includes(d.mode)) return;
    if (d.mode === "pan" && !d.clear) return;
    if (d.clear) ctx.pick([]);
    const now = performance.now();
    if (
      last &&
      last.item === d.item &&
      now - last.time < 360 &&
      Math.hypot(last.x - d.start.x, last.y - d.start.y) < 8
    ) {
      last = null;
      ctx.edit(d.item, d.at);
      return;
    }
    last = { ...d.start, item: d.item, time: now };
  }
  function up(e) {
    if (!pointers.has(e.pointerId) || !drag) return;
    if (e.type === "pointerup") move(e);
    pointers.delete(e.pointerId);
    const d = drag;
    drag = null;
    marquee.hidden = true;
    if (d.mode === "pinch" && pointers.size) {
      const [start] = pointers.values();
      drag = { mode: "pan", start, at: worldAt(start) };
      return;
    }
    if (e.type === "pointerup") finish(d);
    else draw();
    ctx.lock(false);
  }
  function cancel() {
    spaceDown = false;
    last = null;
    if (!drag) return;
    pointers.clear();
    drag = null;
    marquee.hidden = true;
    draw();
    ctx.lock(false);
  }
  view.onpointerdown = down;
  view.onpointermove = move;
  view.onpointerup = view.onpointercancel = view.onlostpointercapture = up;
  view.onwheel = (e) => {
    e.preventDefault();
    if (!drag)
      scale(Math.exp(-clamp(e.deltaY * (e.deltaMode ? 16 : 1), -180, 180) * (e.ctrlKey ? 0.01 : 0.002)), local(e));
  };
  // Keep a fitted region framed until the user takes the camera. A hidden
  // view has no meaningful midpoint, so retain the last visible dimensions.
  new ResizeObserver(() => {
    const { w, h } = size();
    if (!w || !h) return;
    if (drag) {
      viewport = { w, h };
      framing = null;
      return schedule();
    }
    if (framing) return fitArea(framing);
    if (viewport) camera(zoom, worldAt({ x: viewport.w / 2, y: viewport.h / 2 }), mid());
    else viewport = { w, h };
    schedule();
  }).observe(view);
  return {
    fit,
    scale,
    draw,
    cancel,
    focused,
    center: () => worldAt(mid()),
    dragging: () => !!drag,
    space: (v) => {
      spaceDown = v;
    },
  };
}
