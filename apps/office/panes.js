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
const clamp = (n, max) => Math.max(0, Math.min(max, n));
export function gesture(node, begin) {
  node.onpointerdown = (e) => {
    if (e.button || e.target.closest("button") !== node.closest("button")) return;
    const drag = begin();
    if (!drag) return;
    node.setPointerCapture(e.pointerId);
    let moved = false;
    node.onpointermove = (ev) => {
      const dx = ev.clientX - e.clientX,
        dy = ev.clientY - e.clientY;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      moved = true;
      drag(dx, dy);
    };
    node.onlostpointercapture = () => {
      node.onpointermove = null;
      if (moved) node.dataset.dragged = "true";
      setTimeout(() => delete node.dataset.dragged, 0);
    };
  };
}
function rectangle(g, root, id) {
  const W = root.clientWidth,
    H = root.clientHeight,
    top = 26,
    base = H - Math.min(92, H * 0.124) - top;
  const width = g.max ? W : Math.min(W, Math.max(id === "notes" ? 290 : Math.min(518, W * 0.94), W * g.w));
  const height = g.max ? base : Math.min(base, Math.max(id === "notes" ? 225 : 334, H * g.h));
  const left = g.max ? 0 : clamp(W * g.x, W - width),
    y = g.max ? 0 : clamp(H * g.y - top, base - height);
  return { left, top: y + top, width, height };
}
function frame(root, id, g, ctrl) {
  const node = el("section", "os-pane"),
    title = el("div", "os-title"),
    lights = el("div", "os-lights"),
    client = el("div", "os-client"),
    grip = el("div", "os-grip");
  node.dataset.app = id;
  for (const [action, sign] of [
    ["Close", "×"],
    ["Minimize", "−"],
    ["Zoom", "+"],
  ]) {
    const b = button(sign, () => ctrl[action](id));
    b.title = action;
    b.setAttribute("aria-label", action + " " + names[id]);
    lights.append(b);
  }
  title.append(lights, el("span", "os-caption", ctrl.caption(id)));
  node.append(title, client, grip);
  root.append(node);
  function draw() {
    node.hidden = !!g.min;
    const rect = rectangle(g, root, id);
    for (const [k, v] of Object.entries(rect)) node.style[k] = `${Math.round(v)}px`;
    node.classList.toggle("os-max", !!g.max);
  }
  function start(size) {
    if (g.max) return;
    const { left, top, width, height } = rectangle(g, root, id);
    return (dx, dy) => {
      const W = root.clientWidth,
        H = root.clientHeight;
      if (size) {
        g.w = clamp(width + dx, W - left) / W;
        g.h = clamp(height + dy, H - top) / H;
      } else {
        g.x = clamp(left + dx, W - width) / W;
        g.y = clamp(top + dy, H - height) / H;
      }
      draw();
      ctrl.change();
    };
  }
  gesture(title, () => start(false));
  gesture(grip, () => start(true));
  title.ondblclick = (e) => {
    if (!e.target.closest("button")) ctrl.Zoom(id);
  };
  node.addEventListener("pointerdown", () => ctrl.focus(id), true);
  node.addEventListener("focusin", () => ctrl.focus(id));
  draw();
  return { client, draw, node };
}
export function panes(root, s, caption, mount, refresh) {
  const frames = new Map();
  function front() {
    return s.order.findLast((id) => !s.windows[id].min);
  }
  function draw() {
    const active = front();
    for (const [i, id] of s.order.entries()) {
      const f = frames.get(id);
      if (!f) continue;
      f.node.style.zIndex = String(i + 2);
      f.node.classList.toggle("os-front", id === active);
      f.draw();
    }
    refresh(active);
  }
  function change() {
    remember(s);
  }
  function focus(id) {
    if (front() === id) return;
    s.order = s.order.filter((k) => k !== id);
    s.order.push(id);
    draw();
    change();
  }
  function Close(id) {
    const f = frames.get(id);
    if (!f) return;
    f.stop?.();
    f.node.remove();
    frames.delete(id);
    s.order = s.order.filter((k) => k !== id);
    delete s.windows[id];
    draw();
    change();
  }
  function Minimize(id) {
    if (!id) return;
    s.windows[id].min = true;
    draw();
    change();
  }
  function Zoom(id) {
    if (!id) return;
    s.windows[id].max = !s.windows[id].max;
    draw();
    change();
  }
  function create(id) {
    const f = frame(root, id, s.windows[id], { caption, Close, Minimize, Zoom, change, focus });
    frames.set(id, f);
    f.stop = mount(id, f.client);
  }
  function open(id) {
    if (!Object.hasOwn(names, id)) return;
    if (!frames.has(id)) {
      s.windows[id] = initial(id);
      s.order.push(id);
      create(id);
    }
    s.windows[id].min = false;
    focus(id);
    draw();
    change();
  }
  const observer = new ResizeObserver(draw);
  function start() {
    for (const id of s.order) create(id);
    draw();
    observer.observe(root);
  }
  function stop() {
    observer.disconnect();
    for (const f of frames.values()) f.stop?.();
    frames.clear();
  }
  function reset() {
    for (const [id, g] of Object.entries(s.windows)) Object.assign(g, initial(id), { max: false, min: false });
    draw();
    change();
  }
  return { start, stop, open, front, Close, Minimize, Zoom, reset };
}
