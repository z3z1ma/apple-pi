import "./chalk-trace-ink.css";
import { scene, frame } from "./chalk-space.js";
import { arc } from "./chalk-ink.js";
import { node, button } from "./chalk-view.js";
import { boardChanges } from "./chalk-store.js";

// Inside the editor's world so even a pinch or a drag preview never slips
// registration. The old marks must not be targets for the editor's tools.
export function underlay(view) {
  const ghost = node("div", "trace-ghost");
  ghost.inert = true;
  view.querySelector(".ck-world").prepend(ghost);
  const draw = scene(ghost);
  let shown;
  return (sheet, opacity = 0.35) => {
    const items = sheet?.base;
    ghost.hidden = !items || !opacity;
    ghost.style.opacity = opacity;
    if (items === shown) return;
    shown = items;
    draw(items ?? [], new Set());
  };
}

// Small overview in the sheet picker. Keep even a long stack of sheets
// light: no per-note DOM, measurements or observers in these miniatures.
function miniature(ctx, items, scale) {
  const byId = new Map(items.map((v) => [v.id, v]));
  ctx.lineCap = "round";
  for (const item of items) {
    if (item.type !== "link") continue;
    const { d } = arc(byId.get(item.from), byId.get(item.to));
    ctx.strokeStyle = item.relation === "disputes" ? "#af4229" : "#246c62";
    ctx.lineWidth = Math.max(4, 2 / scale);
    ctx.stroke(new Path2D(d));
  }
  miniatureCards(ctx, items);
  for (const v of items) {
    if (v.type !== "stroke") continue;
    ctx.strokeStyle = v.color;
    ctx.globalAlpha = v.marker ? 0.45 : 1;
    ctx.lineWidth = Math.max(v.marker ? 19 : 4, 2 / scale);
    ctx.beginPath();
    const [[x, y]] = v.points;
    ctx.moveTo(v.x + x + 0.01, v.y + y);
    for (const [dx, dy] of v.points) ctx.lineTo(v.x + dx, v.y + dy);
    ctx.stroke();
  }
}
function miniatureCards(ctx, items) {
  for (const v of items) {
    if (v.type !== "card") continue;
    ctx.fillStyle = "#2c3d3444";
    ctx.fillRect(v.x + 2, v.y + 5, v.w, v.h);
    ctx.fillStyle = v.color;
    ctx.fillRect(v.x, v.y, v.w, v.h);
    ctx.fillStyle = "#26473e77";
    const length = (v.source?.title ?? "").length + v.text.length;
    for (let i = 0; i < Math.min(4, length / 18); i++)
      ctx.fillRect(
        v.x + v.w * 0.1,
        v.y + v.h * (0.2 + i * 0.14),
        v.w * Math.min(0.8, (length - 18 * i) / 22),
        v.h * 0.045,
      );
  }
}
export function traceThumb(host, items) {
  const paper = node("canvas", "trace-thumb");
  paper.setAttribute("aria-hidden", "true");
  paper.width = 288;
  paper.height = 192;
  host.append(paper);
  const b = frame(items);
  if (b) {
    const ctx = paper.getContext("2d");
    const scale = Math.min(2, 252 / Math.max(1, b.w), 156 / Math.max(1, b.h));
    ctx.translate(144, 96);
    ctx.scale(scale, scale);
    ctx.translate(-b.x - b.w / 2, -b.y - b.h / 2);
    miniature(ctx, items, scale);
  }
  return () => paper.remove();
}

function face(items, kinds) {
  const panel = node("div", "trace-leaf"),
    world = node("div", "world");
  panel.setAttribute("aria-hidden", "true");
  panel.append(world);
  scene(world)(items, new Set());
  const marks = [];
  for (const mark of world.querySelectorAll("[data-id]")) {
    const kind = kinds.get(mark.dataset.id);
    if (!kind) continue;
    mark.dataset.delta = kind;
    marks.push(mark);
  }
  if (!items.length) panel.append(node("span", "trace-blank", "Blank"));
  return { panel, world, marks };
}
// Frame each original snapshot independently: the same link id can point
// to different positions on the two sheets, even if its text didn't change.
function area(items, id) {
  const item = items.find((v) => v.id === id);
  if (id && !item) return [];
  let region = items;
  if (item?.type === "link") region = items.filter((v) => [id, item.from, item.to].includes(v.id));
  else if (item) region = [item];
  const b = frame(region);
  return b ? [{ ...b, type: "card" }] : [];
}
function camera(sides, sheet) {
  let k = 1,
    x = 0,
    y = 0,
    focus = null;
  const viewport = sides[0].panel;
  function paint() {
    for (const { world } of sides) {
      world.style.transform = `translate(${x}px,${y}px) scale(${k})`;
      world.style.setProperty("--inv", 1 / k);
    }
  }
  function fit(id) {
    focus = id;
    const b = frame([...area(sheet.base, id), ...area(sheet.items, id)]);
    if (!b) return;
    const { clientWidth: w, clientHeight: h } = viewport;
    k = Math.min(1.45, Math.max(1, w - 42) / Math.max(1, b.w), Math.max(1, h - 46) / Math.max(1, b.h));
    x = w / 2 - (b.x + b.w / 2) * k;
    y = h / 2 - (b.y + b.h / 2) * k;
    paint();
  }
  function move(dx, dy, scale = 1, u = viewport.clientWidth / 2, v = viewport.clientHeight / 2) {
    const next = Math.max(0.000001, Math.min(5, k * scale));
    x = u + (x - u) * (next / k) + dx;
    y = v + (y - v) * (next / k) + dy;
    k = next;
    paint();
  }
  const observer = new ResizeObserver(() => fit(focus));
  observer.observe(viewport);
  fit();
  return { fit, move, close: () => observer.disconnect() };
}
function gestures(surface, move, onSelect) {
  const pointers = new Map();
  let origin, mark;
  function center() {
    const [a, b = a] = pointers.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  }
  function leaf(e) {
    const first = surface.firstElementChild;
    return e.clientX < first.getBoundingClientRect().right ? first : surface.lastElementChild;
  }
  function local(e) {
    const b = origin.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  }
  surface.onpointerdown = (e) => {
    if (e.button !== 0 || pointers.size >= 2) return;
    e.preventDefault();
    surface.setPointerCapture(e.pointerId);
    if (!pointers.size) origin = leaf(e);
    const point = local(e);
    pointers.set(e.pointerId, point);
    mark = pointers.size === 1 ? { ...point, id: e.target.closest("[data-delta]")?.dataset.id } : null;
  };
  surface.onpointermove = (e) => {
    if (!pointers.has(e.pointerId)) return;
    const point = local(e),
      a = center();
    if (mark && Math.hypot(mark.x - point.x, mark.y - point.y) < 4) return;
    mark = null;
    pointers.set(e.pointerId, point);
    const b = center();
    move(b.x - a.x, b.y - a.y, b.d / a.d, a.x, a.y);
  };
  surface.onpointercancel =
    surface.onlostpointercapture =
    surface.onpointerup =
      (e) => {
        if (!pointers.delete(e.pointerId)) return;
        const hit = mark;
        mark = null;
        if (e.type === "pointerup" && hit?.id) onSelect?.(hit.id);
      };
  surface.onwheel = (e) => {
    e.preventDefault();
    if (pointers.size) return;
    origin = leaf(e);
    const { x, y } = local(e);
    const delta = e.deltaY * (e.deltaMode ? 16 : 1) * (e.ctrlKey ? 0.01 : 0.002);
    move(0, 0, Math.exp(-Math.max(-0.7, Math.min(0.7, delta))), x, y);
  };
}
function controls(root, sides, cam, labels, picking) {
  const row = node("div", "trace-lamp"),
    slider = node("input", "trace-fade");
  slider.type = "range";
  slider.setAttribute("aria-label", `${labels[1]} opacity`);
  function mix(value) {
    slider.value = value;
    slider.setAttribute("aria-valuetext", `${labels[1]} ${value}%`);
    sides[1].panel.style.setProperty("--mix", value / 100);
    sides[1].panel.inert = value === 0;
    sides[0].panel.inert = value === 100;
    root.dataset.solo = value === 100 ? "right" : value === 0 ? "left" : "";
  }
  slider.oninput = () => mix(slider.valueAsNumber);
  const split = button("Split", () => {
    const both = root.classList.toggle("ck-trace-pair");
    split.setAttribute("aria-pressed", String(both));
    slider.disabled = both;
    if (both) for (const { panel } of sides) panel.inert = false;
    else mix(slider.valueAsNumber);
  });
  split.title = "Compare side by side";
  split.classList.add("ck-trace-toggle");
  split.setAttribute("aria-pressed", "false");
  function edge(label, value) {
    const b = button(label, () => {
      if (slider.disabled) split.click();
      mix(value);
    });
    b.classList.add("ck-trace-edge");
    return b;
  }
  const lamp = node("div", "trace-dimmer");
  const ruler = node("span", "trace-ruler");
  ruler.append(slider);
  lamp.append(edge(labels[0], 0), ruler, edge(labels[1], 100));
  row.append(
    lamp,
    split,
    button("Zoom out", () => cam.move(0, 0, 0.75), "minus", true),
    button("Fit both sheets", () => cam.fit(), "fit", true),
    button("Zoom in", () => cam.move(0, 0, 4 / 3), "plus", true),
  );
  root.append(row);
  mix(picking ? 80 : 100);
  // Reaching a change via the list should never zoom in on an invisible
  // deletion. Leave the slider alone when both sides are on display.
  return (kind) => {
    if (slider.disabled) return;
    if (kind === "removed" && slider.valueAsNumber > 50) mix(0);
    if (kind !== "removed" && slider.valueAsNumber < 50) mix(100);
  };
}
export function traceInk(host, { sheet, selected, onSelect }) {
  const root = node("section", "trace-ink"),
    surface = node("div", "trace-table");
  const kinds = new Map(boardChanges(sheet.base, sheet.items).map((v) => [v.id, v.kind]));
  const sides = [face(sheet.base, kinds), face(sheet.items, kinds)];
  const labels = onSelect ? ["Start", "Sheet"] : ["Draft", "Result"];
  root.classList.toggle("ck-trace-pick", !!onSelect);
  for (const [i, { panel }] of sides.entries()) {
    panel.dataset.label = labels[i];
    surface.append(panel);
  }
  root.append(surface);
  host.append(root);
  const cam = camera(sides, sheet);
  gestures(surface, cam.move, onSelect);
  const reveal = controls(root, sides, cam, labels, !!onSelect);
  function select(ids, focusId) {
    for (const { marks } of sides) {
      for (const mark of marks) mark.classList.toggle("ck-trace-chosen", ids.has(mark.dataset.id));
    }
    if (focusId && kinds.has(focusId)) {
      reveal(kinds.get(focusId));
      cam.fit(focusId);
    }
  }
  if (selected) select(selected);
  return {
    select,
    close() {
      cam.close();
      root.remove();
    },
  };
}
