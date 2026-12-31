import { area, clamp, floating, place, split } from "./tiling.js";
import { mission } from "./mission.js";
import { names, initial, remember } from "./workspace.js";
export const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  n.className = cls;
  if (text) n.textContent = text;
  return n;
};
export const button = (text, fn, cls = "") => {
  const b = el("button", cls, text);
  b.onclick = fn;
  return b;
};
export function gesture(node, begin) {
  node.onpointerdown = (e) => {
    if (e.button || !e.isPrimary || e.target.closest("button") !== node.closest("button")) return;
    const drag = begin(e);
    if (!drag) return;
    node.setPointerCapture(e.pointerId);
    let moved = false;
    node.onpointermove = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const dx = ev.clientX - e.clientX,
        dy = ev.clientY - e.clientY;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      moved = true;
      drag(dx, dy, ev);
    };
    node.onpointerup = node.onlostpointercapture = (event) => {
      if (event.pointerId !== e.pointerId) return;
      node.onpointermove = node.onpointerup = node.onlostpointercapture = null;
      if (!moved) return;
      node.dataset.dragged = "true";
      setTimeout(() => delete node.dataset.dragged, 0);
      drag.end?.(event.type === "pointerup");
    };
  };
}
function lights(id, ctrl) {
  const row = el("div", "os-lights");
  for (const [action, sign] of [
    ["Close", "×"],
    ["Minimize", "−"],
    ["Zoom", "+"],
  ]) {
    const b = button(sign, () => ctrl[action](id));
    b.title = action;
    b.setAttribute("aria-label", action + " " + names[id]);
    row.append(b);
  }
  return row;
}
function frame(root, id, g, ctrl) {
  const node = el("section", "os-pane"),
    title = el("div", "os-title"),
    client = el("div", "os-client"),
    grip = el("div", "os-grip"),
    pair = button("", () => ctrl.tile(id), "os-tile");
  node.dataset.app = id;
  node.setAttribute("aria-label", ctrl.caption(id));
  node.tabIndex = -1;
  title.append(lights(id, ctrl), el("span", "os-caption", ctrl.caption(id)), pair);
  node.append(title, client, grip);
  root.append(node);
  let bounds;
  function draw(rect, tiled, available) {
    bounds = tiled ?? floating(g, id, rect, root.clientHeight);
    node.hidden = !!g.min;
    place(node, bounds);
    node.classList.toggle("os-max", !!g.max || !!tiled);
    pair.hidden = !available;
    pair.title = tiled ? "Leave Split View" : "Split View…";
    pair.setAttribute("aria-label", pair.title);
    pair.setAttribute("aria-pressed", String(!!tiled));
  }
  gesture(title, (event) => ctrl.move(id, event, bounds));
  gesture(grip, () => {
    const { width, height, left, top } = bounds;
    return (dx, dy) => {
      const W = root.clientWidth,
        H = root.clientHeight;
      g.w = clamp(width + dx, W - left) / W;
      g.h = clamp(height + dy, H - top) / H;
      g.x = left / W;
      g.y = top / H;
      ctrl.change();
    };
  });
  title.ondblclick = (e) => {
    if (!e.target.closest("button")) ctrl.Zoom(id);
  };
  node.addEventListener("pointerdown", () => ctrl.focus(id), true);
  node.addEventListener("focusin", () => ctrl.focus(id));
  return {
    client,
    draw,
    node,
    get bounds() {
      return bounds;
    },
  };
}
function splitter(root, s, change) {
  const node = el("div", "os-divider");
  node.role = "separator";
  node.tabIndex = 0;
  node.setAttribute("aria-label", "Resize Split View");
  node.title = "Drag to resize · Double-click for equal halves";
  root.append(node);
  let layout;
  function adjust(value) {
    s.pair.ratio = Math.max(layout.min, Math.min(layout.extent - layout.min, value)) / layout.extent;
    change();
  }
  gesture(node, () => {
    const { size, across } = layout;
    return (dx, dy) => adjust(size + (across ? dx : dy));
  });
  node.ondblclick = () => adjust(layout.extent / 2);
  node.onkeydown = (e) => {
    const delta = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!delta) return;
    adjust(layout.size + 16 * delta);
    e.preventDefault();
  };
  return (sides, z) => {
    node.hidden = !sides;
    if (!sides) return;
    layout = sides;
    node.classList.toggle("os-row", !sides.across);
    node.setAttribute("aria-orientation", sides.across ? "vertical" : "horizontal");
    node.setAttribute("aria-valuenow", Math.round((sides.size / sides.extent) * 100));
    node.style.zIndex = String(z);
    place(node, sides.divider);
  };
}
function edgeAt(rect, event) {
  const sides = split(rect);
  if (!sides) return;
  const cursor = sides.across ? event.clientX : event.clientY - rect.top;
  if (cursor < 22) return "first";
  if (cursor > sides.extent - 12) return "second";
}
function moveWindow(root, s, preview, controls, id, event, bounds) {
  const g = s.windows[id],
    before = { ...g },
    previous = s.pair;
  const rect = area(root);
  const restored = floating({ ...g, max: false }, id, rect, root.clientHeight);
  const delta = (event.clientX - bounds.left) / bounds.width;
  const x = event.clientX - restored.width * delta;
  let end;
  function move(dx, dy, pointer) {
    controls.detach(id);
    g.max = false;
    g.x = clamp(x + dx, rect.width - restored.width) / rect.width;
    g.y = clamp(bounds.top + dy, root.clientHeight - restored.height) / root.clientHeight;
    end = edgeAt(rect, pointer);
    preview.hidden = !end;
    if (end) place(preview, split(rect)[end]);
    controls.draw();
  }
  move.end = (commit) => {
    preview.hidden = true;
    if (!commit || end) {
      Object.assign(g, before);
      s.pair = previous;
    }
    controls.change();
    if (commit && end) controls.tile(id, end);
  };
  return move;
}
export function panes(root, s, caption, mount, refresh) {
  const frames = new Map();
  const preview = el("div", "os-snap", "Split View");
  preview.hidden = true;
  root.append(preview);
  const divider = splitter(root, s, change);
  const canTile = () => !!split(area(root));
  const overview = mission(root, s, frames, { open, draw, gesture, canTile, join });
  const paired = (id) => !!id && (id === s.pair?.first || id === s.pair?.second);
  function front() {
    return s.order.findLast((id) => !s.windows[id].min);
  }
  function draw() {
    const active = front(),
      rect = area(root),
      sides = split(rect, s.pair?.ratio);
    let z = 1;
    for (const [i, id] of s.order.entries()) {
      const f = frames.get(id);
      if (!f) continue;
      f.node.style.zIndex = String(i + 2);
      f.node.classList.toggle("os-front", id === active);
      if (paired(id)) z = i + 2;
      const tile = paired(id) && sides ? sides[s.pair.first === id ? "first" : "second"] : null;
      f.draw(rect, tile, !!sides);
    }
    divider(s.pair && sides, z);
    overview.arrange(rect);
    refresh(active);
  }
  function change() {
    draw();
    remember(s);
  }
  function raise(id) {
    const group = paired(id) ? [s.pair.first, s.pair.second] : [id];
    s.order = s.order.filter((item) => !group.includes(item));
    s.order.push(...group.filter((item) => item !== id), id);
  }
  function focus(id) {
    if (front() === id || overview.visible) return;
    raise(id);
    change();
  }
  function detach(id) {
    if (paired(id)) delete s.pair;
  }
  function Close(id) {
    const f = frames.get(id);
    if (!f) return;
    detach(id);
    f.stop?.();
    f.node.remove();
    frames.delete(id);
    s.order = s.order.filter((k) => k !== id);
    delete s.windows[id];
    change();
  }
  function Minimize(id) {
    if (!id) return;
    detach(id);
    s.windows[id].min = true;
    change();
  }
  function Zoom(id) {
    if (!id) return;
    detach(id);
    s.windows[id].max = !s.windows[id].max;
    change();
  }
  function tile(id, end) {
    if (!end && paired(id)) {
      detach(id);
      change();
    } else if (split(area(root))) overview.show({ id, end: end ?? "first" });
  }
  function swap() {
    const p = s.pair;
    [p.first, p.second] = [p.second, p.first];
    change();
  }
  function move(id, event, bounds) {
    return moveWindow(root, s, preview, { change, draw, detach, tile }, id, event, bounds);
  }
  function create(id) {
    const f = frame(root, id, s.windows[id], { caption, Close, Minimize, Zoom, change, focus, tile, move });
    frames.set(id, f);
    f.draw(area(root));
    f.stop = mount(id, f.client);
  }
  function join(first, second) {
    overview.clear();
    if (first === second || !canTile()) return draw();
    s.windows[first].max = s.windows[second].max = false;
    s.windows[first].min = s.windows[second].min = false;
    s.pair = { first, second, ratio: 0.5 };
    activate(second);
  }
  function open(id) {
    if (!Object.hasOwn(names, id) || !preview.isConnected) return;
    const pick = overview.clear();
    if (!frames.has(id)) {
      s.windows[id] = initial(id);
      s.order.push(id);
      create(id);
    }
    s.windows[id].min = false;
    if (pick && pick.id !== id && split(area(root))) {
      const [first, second] = pick.end === "first" ? [pick.id, id] : [id, pick.id];
      return join(first, second);
    }
    activate(id);
  }
  function activate(id) {
    desktop = null;
    raise(id);
    change();
    frames.get(id).node.focus({ preventScroll: true });
  }
  let desktop;
  function showDesktop() {
    if (front()) {
      desktop = { visible: s.order.filter((id) => !s.windows[id].min), pair: s.pair };
      delete s.pair;
      for (const id of desktop.visible) s.windows[id].min = true;
    } else {
      for (const id of desktop?.visible ?? s.order) s.windows[id].min = false;
      if (desktop?.pair) s.pair = desktop.pair;
      desktop = null;
    }
    change();
  }
  function saveLayout() {
    s.previous = structuredClone({ windows: s.windows, order: s.order, pair: s.pair });
  }
  function restoreLayout() {
    const before = s.previous;
    if (!before) return;
    saveLayout();
    desktop = null;
    const extras = s.order.filter((id) => !before.windows[id]);
    for (const id of extras) s.windows[id].min = true;
    for (const id of before.order) {
      if (frames.has(id)) Object.assign(s.windows[id], { min: false, max: false }, before.windows[id]);
      else {
        s.windows[id] = before.windows[id];
        create(id);
      }
    }
    s.order = extras.concat(before.order);
    s.pair = before.pair;
    change();
    (frames.get(front())?.node ?? root).focus({ preventScroll: true });
  }
  function arrange(first, second, ratio) {
    overview.clear();
    saveLayout();
    open(first);
    open(second);
    if (canTile()) {
      join(first, second);
      s.pair.ratio = ratio;
      change();
    }
  }
  function hideOverview() {
    if (overview.visible) overview.dismiss();
  }
  function missionControl() {
    if (overview.visible) overview.dismiss();
    else overview.show(null);
  }
  function keyboard(event) {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.key === "F3" && !event.repeat) missionControl();
    else if (!overview.key(event)) return;
    event.stopPropagation();
    event.preventDefault();
  }
  const observer = new ResizeObserver(draw);
  function start() {
    for (const id of s.order) create(id);
    draw();
    observer.observe(root);
    root.addEventListener("keydown", keyboard);
  }
  function stop() {
    observer.disconnect();
    root.removeEventListener("keydown", keyboard);
    root.classList.remove("mc-active");
    for (const f of frames.values()) f.stop?.();
    frames.clear();
  }
  function reset() {
    saveLayout();
    delete s.pair;
    for (const [id, g] of Object.entries(s.windows)) Object.assign(g, initial(id), { max: false, min: false });
    change();
  }
  return {
    start,
    stop,
    open,
    front,
    Close,
    Minimize,
    Zoom,
    reset,
    paired,
    tile,
    swap,
    arrange,
    restoreLayout,
    hideOverview,
    missionControl,
    redraw: draw,
    showDesktop,
    canTile,
  };
}
