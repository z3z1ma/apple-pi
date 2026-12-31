import { button, el } from "./panes.js";

const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const px = (value) => `${value}px`;
const letter = (i) => (i ? "B" : "A");

// Both negatives share the point at the centre of the lens, in fractions of
// the original. Fit independently: different aspect ratios never stretch.
function geometry(view, plate, i) {
  const { width, height, mode, zoom, x, y } = view;
  const frame = mode === "Pair" ? width / 2 : width;
  const gap = Math.min(30, frame * 0.07, height * 0.055);
  const fit = Math.min((frame - 2 * gap) / plate.w, (height - 2 * gap) / plate.h);
  const w = plate.w * fit * zoom,
    h = plate.h * fit * zoom;
  return { fit, w, h, left: width / 2 + (i - 0.5) * (width - frame) - x * w, top: height / 2 - y * h };
}
function pixel(box, plate, point) {
  const x = Math.floor(((point.x - box.left) / box.w) * plate.w);
  const y = Math.floor(((point.y - box.top) / box.h) * plate.h);
  if (x >= 0 && y >= 0 && x < plate.w && y < plate.h) return { x, y };
}
function sample() {
  const tile = el("canvas", "");
  tile.width = tile.height = 1;
  const c = tile.getContext("2d", { willReadFrequently: true });
  c.imageSmoothingEnabled = false;
  return (plate, point) => {
    c.clearRect(0, 0, 1, 1);
    c.drawImage(plate.image, point.x, point.y, 1, 1, 0, 0, 1, 1);
    const rgba = c.getImageData(0, 0, 1, 1).data;
    return "#" + Array.from(rgba.slice(0, rgba[3] === 255 ? 3 : 4), (v) => v.toString(16).padStart(2, "0")).join("");
  };
}
function marker(note, plate, edit) {
  const pin = button(String(note.number), () => edit(plate, note), "lx-pin");
  pin.title = `${note.x}, ${note.y} · ${note.text}`;
  pin.setAttribute("aria-label", `Edit mark ${note.number}: ${pin.title}`);
  pin.style.left = `${(100 * (note.x + 0.5)) / plate.w}%`;
  pin.style.top = `${(100 * (note.y + 0.5)) / plate.h}%`;
  return pin;
}
function layer() {
  const node = el("div", "lx-layer"),
    mount = el("div", "lx-mount");
  node.append(mount);
  function place(box, side, cut, mode) {
    const split = mode === "Pair" ? 50 : cut;
    const clip = side ? `0 0 0 ${split}%` : `0 ${100 - split}% 0 0`;
    node.style.clipPath = mode === "Overlay" ? "none" : `inset(${clip})`;
    mount.firstChild.style.opacity = mode === "Overlay" && side ? String(cut / 100) : "1";
    Object.assign(mount.style, { width: px(box.w), height: px(box.h), left: px(box.left), top: px(box.top) });
  }
  return { node, mount, place };
}
function track(surface, local, begin, zoom, hover) {
  const fingers = new Map();
  let drag, span;
  function distance() {
    const [a, b] = fingers.values();
    return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  }
  surface.onpointerdown = (e) => {
    if (e.button || e.target.closest("button")) return;
    surface.setPointerCapture(e.pointerId);
    const p = local(e);
    fingers.set(e.pointerId, p);
    drag = fingers.size === 1 ? begin(p, e.target) : null;
    if (fingers.size === 2) span = distance();
  };
  surface.onpointermove = (e) => {
    const p = local(e);
    if (!fingers.has(e.pointerId)) return hover(p);
    fingers.set(e.pointerId, p);
    if (fingers.size === 2) {
      const d = distance();
      const [a, b] = fingers.values();
      zoom(d / span, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      span = d;
    } else drag?.move(p);
  };
  surface.onpointerup = (e) => drag?.end?.(local(e));
  surface.onlostpointercapture = (e) => {
    fingers.delete(e.pointerId);
    drag = null;
  };
  return () => {
    fingers.clear();
    drag = null;
  };
}
export function theatre(root, state, edit) {
  const find = (cls) => root.querySelector(`.lx-${cls}`);
  const field = find("field"),
    handle = find("handle"),
    readout = find("readout"),
    sampleColor = sample();
  const slider = find("mix"),
    indicator = find("ratio"),
    mark = find("mark");
  const view = { mode: "Pair", x: 0.5, y: 0.5, zoom: 1, Wipe: 50, Overlay: 50 };
  const layers = [layer(), layer()];
  field.prepend(...layers.map((l) => l.node));
  let boxes = [],
    marking = false;
  const active = (p) => {
    if (view.mode === "Overlay") return state.slot;
    const cut = view.mode === "Pair" ? 50 : view.Wipe;
    return Number(p.x >= (view.width * cut) / 100);
  };
  function hint() {
    readout.replaceChildren();
    if (marking)
      readout.textContent =
        view.mode === "Overlay" ? `Mark ${letter(state.slot)} · tap a point` : "Tap a point on either image";
    else readout.textContent = "Scroll to zoom · Drag to pan";
  }
  function layout() {
    view.width = field.clientWidth;
    view.height = field.clientHeight;
    if (!view.width || !view.height || !layers[0].mount.firstChild) return;
    const cut = view[view.mode];
    boxes = state.pair.map((p, i) => geometry(view, p, i));
    layers.forEach((l, i) => l.place(boxes[i], i, cut, view.mode));
    handle.style.left = `${view.Wipe}%`;
    indicator.textContent = (view.mode === "Overlay" ? "B " : "A ") + cut + "%";
    find("scale").textContent = `${+view.zoom.toFixed(2)}×`;
    hint();
  }
  function hover(p) {
    if (marking || !boxes.length) return;
    const i = active(p),
      plate = state.pair[i],
      at = pixel(boxes[i], plate, p);
    if (!at) return hint();
    const swatch = el("i", "lx-swatch");
    const hex = sampleColor(plate, at);
    swatch.style.backgroundColor = hex;
    readout.replaceChildren(`${letter(i)} ${at.x},${at.y}`, swatch, hex);
  }
  function zoom(factor, point) {
    const target = clamp(view.zoom * factor, 0.5, 64);
    if (point) {
      const box = boxes[active(point)];
      const fraction = 1 - view.zoom / target;
      view.x = clamp(view.x + fraction * ((point.x - box.left) / box.w - view.x));
      view.y = clamp(view.y + fraction * ((point.y - box.top) / box.h - view.y));
    }
    view.zoom = target;
    layout();
  }
  function annotate(on) {
    marking = on;
    field.classList.toggle("lx-marking", on);
    mark.setAttribute("aria-pressed", String(on));
    hint();
  }
  function begin(p, target) {
    if (handle.contains(target))
      return {
        move(q) {
          slider.value = String(clamp(q.x / view.width) * 100);
          slider.oninput();
        },
      };
    const { x, y } = view,
      i = active(p),
      box = boxes[i],
      plate = state.pair[i];
    const at = pixel(box, plate, p);
    return {
      move(q) {
        if (Math.hypot(q.x - p.x, q.y - p.y) < 3) return;
        view.x = clamp(x - (q.x - p.x) / box.w);
        view.y = clamp(y - (q.y - p.y) / box.h);
        layout();
      },
      end(q) {
        if (!marking || !at || Math.hypot(q.x - p.x, q.y - p.y) > 4) return;
        annotate(false);
        edit(plate, at);
      },
    };
  }
  const local = (e) => {
    const { left, top } = field.getBoundingClientRect();
    return { x: e.clientX - left, y: e.clientY - top };
  };
  const cancel = track(field, local, begin, zoom, hover);
  field.onpointerleave = hint;
  field.onwheel = (e) => {
    e.preventDefault();
    zoom(Math.exp(-clamp(e.deltaY * (e.deltaMode ? 16 : 1), -160, 160) * 0.003), local(e));
  };
  function reset() {
    Object.assign(view, { x: 0.5, y: 0.5, zoom: 1 });
    layout();
  }
  function render() {
    cancel();
    layers.forEach(({ mount }, i) => {
      const plate = state.pair[i];
      mount.replaceChildren(plate.image, ...plate.notes.map((n) => marker(n, plate, edit)));
    });
    layout();
  }
  const modes = [...root.querySelectorAll("[data-lens]")];
  function mode(name) {
    view.mode = field.dataset.mode = name;
    for (const b of modes) b.setAttribute("aria-pressed", String(name === b.dataset.lens));
    find("blend").hidden = name === "Pair";
    handle.hidden = name !== "Wipe";
    slider.value = String(view[name] ?? 50);
    slider.setAttribute("aria-label", name === "Overlay" ? "Opacity of B" : "Width of A");
    layout();
  }
  for (const b of modes) b.onclick = () => mode(b.dataset.lens);
  slider.oninput = () => {
    view[view.mode] = Number(slider.value);
    layout();
  };
  mark.onclick = () => annotate(!marking);
  find("fit").onclick = reset;
  find("out").onclick = () => zoom(1 / 1.4);
  find("in").onclick = () => zoom(1.4);
  new ResizeObserver(layout).observe(field);
  return {
    render,
    reset,
    mode,
    escape() {
      if (!marking) return false;
      annotate(false);
      return true;
    },
    focus(plate, note) {
      mode("Pair");
      Object.assign(view, { x: (note.x + 0.5) / plate.w, y: (note.y + 0.5) / plate.h, zoom: Math.max(2, view.zoom) });
      layout();
    },
  };
}
