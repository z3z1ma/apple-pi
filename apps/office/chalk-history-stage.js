import { node, button } from "./chalk-view.js";
import { arc } from "./chalk-ink.js";
import { scene, frame } from "./chalk-space.js";
import { boardChanges } from "./chalk-store.js";

function caption(item) {
  if (item.type === "stroke") return `${item.marker ? "Highlight" : "Pen"} · ${item.points.length} points`;
  if (item.type === "link") return [item.relation, item.text].filter(Boolean).join(" · ");
  return [item.source?.title, item.text].filter(Boolean).join(" · ") || "Blank note";
}
function description(item, items) {
  if (!item) return "Not on this board";
  if (item.type === "link") {
    const endpoint = (id) => caption(items.find((v) => v.id === id)).slice(0, 80);
    return `${endpoint(item.from)} → ${endpoint(item.to)}\n${caption(item)}`;
  }
  const size = item.type === "card" ? ` · ${Math.round(item.w)} × ${Math.round(item.h)}` : "";
  return [caption(item), item.source?.ref, `(${Math.round(item.x)}, ${Math.round(item.y)})${size} · ${item.color}`]
    .filter(Boolean)
    .join("\n");
}
function entry(change, select) {
  const { before, after, kind } = change;
  const b = node("button", "delta");
  b.type = "button";
  b.dataset.change = kind;
  b.append(node("b", null, kind), node("span", null, caption(after ?? before)));
  b.onclick = () => select(change, b);
  return b;
}
function area(items, focus) {
  const byId = new Map(items.map((v) => [v.id, v]));
  const bounds = [];
  for (const item of items) {
    if (focus && item.id !== focus.id) continue;
    if (item.type !== "link") {
      bounds.push(item);
      continue;
    }
    const a = byId.get(item.from),
      b = byId.get(item.to);
    const [x, y] = arc(a, b).label;
    bounds.push(a, b, { type: "card", x: x - 115, y: y - 18, w: 230, h: 36 });
  }
  return bounds;
}
function scaleTo(view, world, b) {
  if (!b) return;
  const w = view.clientWidth,
    h = view.clientHeight;
  const k = Math.max(0.00001, Math.min(1.5, (w - 52) / Math.max(1, b.w), (h - 54) / Math.max(1, b.h)));
  world.style.transform = `translate(${w / 2 - (b.x + b.w / 2) * k}px,${h / 2 - (b.y + b.h / 2) * k}px) scale(${k})`;
  world.style.setProperty("--inv", 1 / k);
}
function paint(draw, world, items, changes, focus) {
  draw(items, new Set());
  const marked = new Map(changes.map((v) => [v.id, v.kind]));
  for (const face of world.querySelectorAll("[data-id]")) {
    const id = face.dataset.id;
    face.dataset.change = marked.get(id) ?? "";
    face.classList.toggle("ck-muted", !!focus && focus.id !== id);
  }
}
function count(changes) {
  const labels = [];
  for (const kind of ["added", "changed", "removed"]) {
    const n = changes.filter((v) => v.kind === kind).length;
    if (n) labels.push(`${n} ${kind}`);
  }
  return labels.join(" · ") || "No changes";
}

// The two faces share a camera. Switching sides preserves the geometry of
// a move, including when the object was the only thing on the board.
export function comparison(host, pause) {
  const stage = node("section", "compare"),
    panel = node("aside", "changes");
  const top = node("div", "compare-bar"),
    view = node("div", "proof"),
    world = node("div", "world"),
    empty = node("span", "empty-proof");
  world.inert = true;
  view.append(world, empty);
  stage.append(top, view);
  host.replaceChildren(stage, panel);
  const draw = scene(world),
    observer = new ResizeObserver(fit);
  observer.observe(view);
  let box,
    changes = [],
    sides = [],
    focus,
    selected,
    active = 1;
  const controls = [0, 1].map((i) =>
    button("", () => {
      pause();
      show(i);
    }),
  );
  const reset = button("All changes", () => select(null));
  top.append(controls[0], node("span", "history-arrow", "→"), controls[1], reset);
  const summary = node("strong", "change-count"),
    list = node("div", "change-list");
  summary.setAttribute("role", "status");
  panel.append(summary, list);
  function fit() {
    scaleTo(view, world, box);
  }
  function show(index) {
    active = index;
    controls.forEach((b, i) => b.setAttribute("aria-pressed", String(i === index)));
    const items = sides[index].items;
    paint(draw, world, items, changes, focus);
    empty.textContent = items.length ? "" : "Empty board";
    if (focus && !items.some((v) => v.id === focus.id)) empty.textContent = "Not on this side";
    fit();
  }
  function select(change, b) {
    pause();
    if (selected) {
      selected.removeAttribute("aria-current");
      selected.querySelector("small").remove();
    }
    if (focus === change) change = null;
    focus = change;
    selected = change ? b : null;
    reset.hidden = !change;
    box = frame(sides.flatMap((s) => area(s.items, focus)));
    if (!change) return show(active);
    b.setAttribute("aria-current", "true");
    const details = node("small", null);
    for (const [i, v] of [change.before, change.after].entries())
      details.append(node("b", null, sides[i].title), node("span", null, description(v, sides[i].items)));
    b.append(details);
    b.scrollIntoView({ block: "nearest" });
    show(change.after ? 1 : 0);
  }
  function compare(before, after) {
    sides = [before, after];
    focus = selected = null;
    reset.hidden = true;
    controls.forEach((b, i) => {
      b.disabled = !!sides[i].missing;
      b.textContent = b.title = sides[i].title;
      b.setAttribute("aria-label", b.title);
    });
    box = frame(sides.flatMap((s) => area(s.items)));
    changes = boardChanges(before.items, after.items);
    summary.textContent = before.missing ? "Comparison unavailable" : count(changes);
    list.replaceChildren(...changes.map((change) => entry(change, select)));
    list.scrollTop = 0;
    show(1);
    return changes.length;
  }
  return { compare, close: () => observer.disconnect() };
}
