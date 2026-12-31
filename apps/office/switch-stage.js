import { panel, socket, cable, nameplate, signals, lamp } from "./switch-art.js";

const cream = "#fff2ca",
  ink = "#1d2c2b";
const mono = "ui-monospace, Menlo, monospace";

// Stack the jacks independently at each end. A jack always stands for one
// delivery, even when a pair of agents exchanged several messages.
function rack(rows, end, names) {
  return [...rows].sort((a, b) => names.get(a[end]).localeCompare(names.get(b[end])));
}
// Point the boot at the first exposed part of the cubic, not at its
// derivative under the jack. They differ sharply on steep, narrow runs.
function bootAngle(span, dx, sag, drop, drift, r) {
  let low = 0,
    high = 0.35,
    x,
    y;
  for (let i = 0; i < 8; i++) {
    const t = (low + high) / 2,
      k = 3 * t * (1 - t),
      m = t * t * (3 - 2 * t);
    x = dx * k + span * m;
    y = k * (sag + drift * (1 - 2 * t)) + drop * m;
    if (Math.hypot(x, y) < 1.25 * r) low = t;
    else high = t;
  }
  return Math.atan2(y, x);
}
function loom(rows, names, w, h) {
  if (!rows.length) return [];
  const pitch = Math.min(87, (h - 122) / rows.length);
  const top = (h - 22 - (rows.length - 1) * pitch) / 2;
  const r = Math.min(18, pitch * 0.31, w / 28),
    plate = Math.round(Math.min(176, w * 0.255));
  const x = 23 + plate + r;
  const receivers = rack(rows, "to", names);
  return rack(rows, "from", names).map((edge, i) => {
    const a = top + i * pitch,
      b = top + receivers.indexOf(edge) * pitch;
    // Vertical slack keeps the cords hanging under their own weight. Limit
    // exit angle so a cord never leaves through the adjacent plug.
    const dx = (w - 2 * x) * 0.31,
      sag = Math.min(pitch * 0.76, dx * 0.93) * (1 + (i % 3) * 0.11);
    const dy = Math.max(-dx, Math.min(dx, (b - a) * 0.2));
    const d = `M${x} ${a} C${x + dx} ${a + sag + dy} ${w - x - dx} ${b + sag - dy} ${w - x} ${b}`;
    return {
      edge,
      x,
      a,
      b,
      r,
      plate,
      d,
      path: new Path2D(d),
      color: signals[i % signals.length],
      start: bootAngle(w - 2 * x, dx, sag, b - a, dy, r),
      end: Math.PI - bootAngle(w - 2 * x, dx, sag, a - b, -dy, r),
    };
  });
}
function text(c, str, x, y, limit, font, color = cream) {
  c.font = font;
  c.fillStyle = color;
  c.textAlign = "center";
  c.textBaseline = "middle";
  if (c.measureText(str).width > limit) {
    const chars = [...str].slice(0, Math.ceil(limit / 3));
    while (chars.length && c.measureText(chars.join("") + "…").width > limit) chars.pop();
    str = chars.join("") + "…";
  }
  c.fillText(str, x, y);
}
function plateBox(row, right, w) {
  const width = row.plate,
    height = Math.min(47, Math.max(36, 2.6 * row.r));
  return { x: right ? w - 18 - width : 18, y: (right ? row.b : row.a) - height / 2, width, height };
}
function plateLabel(c, state, row, right) {
  const { edge } = row,
    { w, names, hot, model } = state;
  const id = right ? edge.to : edge.from;
  const { x, y, width, height } = plateBox(row, right, w);
  const hover = hot === id || hot === edge.id;
  const selected = model.person === id || model.edge === edge.id;
  nameplate(c, x, y, width, height, { hover, selected });
  const center = x + width / 2,
    mid = y + height / 2;
  text(c, names.get(id), center, mid - 6, width - 14, `700 ${width > 122 ? 14 : 12}px system-ui`, ink);
  const kind = width < 100 && edge.kind === "handoff" ? "Wake flag" : edge.label;
  const label = right ? kind : edge.ref.replace(/^message:/, "№ ");
  text(c, label, center, mid + 8, width - 14, `600 10px ${mono}`, "#514439");
}
function pair(c, state, row) {
  const { w, hot, model } = state;
  const { edge, x, r, a, b, color, start, end } = row;
  const hover = [edge.id, edge.from, edge.to].includes(hot);
  const selected = model.edge === edge.id;
  const options = { color, selected, hover, plugged: true };
  cable(c, row.path, { ...options, width: Math.min(10, r * 0.56) });
  socket(c, x, a, r, { ...options, angle: start });
  socket(c, w - x, b, r, { ...options, angle: end });
  plateLabel(c, state, row, false);
  plateLabel(c, state, row, true);
}
function active({ rows, model, hot }) {
  return rows.find((q) => q.edge.id === hot) ?? rows.find((q) => q.edge.id === model.edge);
}
function header(c, state) {
  const { w, rows, ids, offset } = state;
  const side = Math.min(106, (w - 180) / 4 + 5),
    compact = w < 340;
  if (w >= 420) {
    const row = active(state);
    const indicator = { color: row?.color, on: !!row };
    lamp(c, side + 38, 32, 6.5, indicator);
    lamp(c, w - side - 38, 32, 6.5, indicator);
  }
  text(c, compact ? "FROM" : "F R O M", side, 32, 78, `700 11px ${mono}`);
  text(c, "T O", w - side, 32, 78, `700 11px ${mono}`);
  const count = ids.length ? `${offset + 1}–${offset + rows.length} / ${ids.length}` : "0 / 0";
  text(c, count, w / 2, 32, 106, `700 12px ${mono}`);
  for (const dir of [-1, 1]) {
    const x = w / 2 + dir * 73;
    const enabled = dir < 0 ? offset > 0 : offset + rows.length < ids.length;
    c.save();
    if (!enabled) c.globalAlpha = 0.36;
    nameplate(c, x - 16, 18, 32, 27, { hover: state.hot === String(dir) });
    text(c, dir < 0 ? "‹" : "›", x, 30, 20, "bold 22px system-ui", ink);
    c.restore();
  }
}
function caption({ edge }, names) {
  return `${names.get(edge.from)} → ${names.get(edge.to)}  ·  ${edge.label}  ·  ${edge.ref}`;
}
function footer(c, state) {
  const { rows, names, w, h, hot } = state;
  if (!rows.length) {
    text(c, "No deliveries in this view", w / 2, h / 2, w - 40, "600 15px system-ui");
    return;
  }
  const row = active(state);
  const route = row ? `${names.get(row.edge.from)} → ${names.get(row.edge.to)}` : "Choose a delivery";
  const message = names.has(hot) ? `Follow ${names.get(hot)}` : route;
  text(c, message, w / 2, h - 45, w - 38, "600 12px system-ui");
  text(c, "Name: follow  ·  Cord: inspect", w / 2, h - 26, w - 42, `500 11px ${mono}`, "#c6d8c1");
}
function draw(state) {
  const { c, w, h, rows, model, hot } = state;
  c.drawImage(state.back, 0, 0, w, h);
  header(c, state);
  footer(c, state);
  const weight = ({ edge }) =>
    edge.id === hot ? 3 : edge.id === model.edge ? 2 : [edge.from, edge.to].includes(hot) ? 1 : 0;
  state.layers = [...rows].sort((a, b) => weight(a) - weight(b));
  for (const row of state.layers) pair(c, state, row);
}
function control(label, target, box, activate, secondary = false) {
  const b = document.createElement("button");
  b.type = "button";
  b.title = label;
  b.setAttribute("aria-label", label);
  b.style.cssText = `all:unset;position:absolute;cursor:pointer;border-radius:5px;left:${box.x}px;top:${box.y}px;width:${box.width}px;height:${box.height}px;`;
  b.dataset.target = String(target);
  if (secondary) b.tabIndex = -1;
  b.onclick = activate;
  return b;
}
function resize(surface, w, h) {
  const scale = Math.min(2, window.devicePixelRatio);
  surface.width = Math.round(w * scale);
  surface.height = Math.round(h * scale);
  const c = surface.getContext("2d");
  c.scale(surface.width / w, surface.height / h);
  return c;
}

export function switchStage(root, { onPerson, onEdge, getReduced }) {
  const board = document.createElement("div"),
    canvas = document.createElement("canvas");
  const back = document.createElement("canvas"),
    keys = document.createElement("div");
  board.style.cssText = "position:relative;min-width:0;width:100%;height:100%;overflow:hidden";
  canvas.style.cssText = "display:block;width:100%;height:100%";
  board.append(canvas, keys);
  root.replaceChildren(board);
  const state = { back, offset: 0 };
  const observer = new ResizeObserver(() => layout(true));
  observer.observe(board);
  let pulse;
  function trace(id) {
    pulse?.remove();
    const row = state.rows.find((q) => q.edge.id === id);
    if (!row || getReduced()) return;
    pulse = document.createElement("i");
    pulse.style.cssText = `position:absolute;top:0;left:0;width:8px;height:8px;pointer-events:none;border-radius:50%;background:white;box-shadow:0 0 8px white,0 0 14px ${row.color};offset-path:path('${row.d}');opacity:0`;
    board.append(pulse);
    pulse.animate(
      [
        { offsetDistance: "0%", opacity: 0 },
        { offsetDistance: "19%", opacity: 1 },
        { offsetDistance: "84%", opacity: 1 },
        { offsetDistance: "100%", opacity: 0 },
      ],
      { duration: 620 },
    );
  }
  function highlight(id) {
    if (!state.rows || state.hot === id) return;
    state.hot = id;
    draw(state);
    if (id) trace(id);
  }
  function turn(direction) {
    state.offset += direction * state.size;
    layout(false);
  }
  function replaceKeys(nodes) {
    const saved = keys.contains(document.activeElement) ? document.activeElement.dataset.target : null;
    keys.replaceChildren(...nodes);
    if (saved) nodes.find((b) => b.dataset.target === saved)?.focus({ preventScroll: true });
  }
  function controls() {
    const { w, offset, ids, rows, names, model } = state;
    const nodes = [];
    const pager = (dir, title) =>
      control(title, dir, { x: w / 2 + dir * 73 - 18, y: 13, width: 36, height: 36 }, () => turn(dir));
    if (offset) nodes.push(pager(-1, "Previous cords"));
    if (offset + rows.length < ids.length) nodes.push(pager(1, "Next cords"));
    for (const row of rows) {
      const { edge, x, a, b } = row;
      for (const right of [false, true]) {
        const id = right ? edge.to : edge.from;
        const name = control(`Follow ${names.get(id)}`, id, plateBox(row, right, w), () => onPerson(id));
        const jack = control(
          `Inspect ${caption(row, names)}`,
          edge.id,
          { x: (right ? w - x : x) - 18, y: (right ? b : a) - 18, width: 36, height: 36 },
          () => onEdge(edge.id),
          right,
        );
        jack.setAttribute("aria-pressed", String(model.edge === edge.id));
        nodes.push(name, jack);
      }
    }
    replaceKeys(nodes);
  }
  function layout(reveal) {
    const w = board.clientWidth,
      h = board.clientHeight;
    if (!state.model || !w || !h) return;
    if (w !== state.w || h !== state.h) {
      panel(resize(back, w, h), w, h);
      Object.assign(state, { w, h, c: resize(canvas, w, h) });
    }
    const { model, ids, byId, names } = state;
    const size = Math.max(1, Math.floor((h - 122) / 54));
    const current = reveal ? ids.indexOf(model.edge) : -1;
    const offset = Math.floor((current >= 0 ? current : state.offset) / size) * size;
    const rows = loom(
      ids.slice(offset, offset + size).map((id) => byId.get(id)),
      names,
      w,
      h,
    );
    Object.assign(state, { rows, size, offset, hot: null });
    draw(state);
    controls();
    trace(model.edge);
  }
  function pick(e) {
    const { c, layers, w, h } = state;
    if (!layers) return;
    const x = (e.offsetX * canvas.width) / w,
      y = (e.offsetY * canvas.height) / h;
    c.lineWidth = 22;
    return layers.findLast((row) => c.isPointInStroke(row.path, x, y))?.edge.id;
  }
  canvas.onpointermove = (e) => {
    const id = pick(e);
    canvas.style.cursor = id ? "pointer" : "default";
    highlight(id);
  };
  canvas.onclick = (e) => {
    const id = pick(e);
    if (id) onEdge(id);
  };
  keys.onpointerover = (e) => highlight(e.target.dataset.target);
  keys.addEventListener("focusin", (e) => {
    if (e.target.matches(":focus-visible")) {
      e.target.style.outline = "2px solid #fff";
      highlight(e.target.dataset.target);
    }
  });
  keys.addEventListener("focusout", (e) => {
    e.target.style.outline = "";
    highlight(null);
  });
  board.onpointerleave = () => highlight(null);
  function show(model) {
    const { names, edges, visible } = model;
    const byId = new Map(edges.map((e) => [e.id, e]));
    const ids = visible.filter((id) => byId.has(id));
    if (ids.length !== state.ids?.length || ids.some((id, i) => id !== state.ids[i])) state.offset = 0;
    Object.assign(state, { model, names, ids, byId });
    layout(true);
  }
  function destroy() {
    observer.disconnect();
    board.remove();
  }
  return { show, destroy };
}
