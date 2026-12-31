import { other } from "./telescope-work-graph.js";

const gold = "#ffcf89",
  mint = "#8ee6de",
  lilac = "#c8adff";
const tau = Math.PI * 2;
function circle(c, x, y, r) {
  c.beginPath();
  c.arc(x, y, r, 0, tau);
}
function stroke(c, x, y, X, Y) {
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(X, Y);
  c.stroke();
}
export function surface(canvas, w, h) {
  const ratio = Math.min(2, devicePixelRatio);
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  const c = canvas.getContext("2d");
  c.scale(ratio, ratio);
  return c;
}
// The faint etched dial belongs to the instrument, not the data.
export function dial(canvas, w, h) {
  const c = surface(canvas, w, h);
  const r = Math.min(w, h) * 0.46;
  c.translate(w / 2, h / 2);
  c.strokeStyle = "#92d8e421";
  c.lineWidth = 0.8;
  for (let i = 1; i <= 7; i++) {
    circle(c, 0, 0, (r * i) / 4);
    c.stroke();
  }
  for (let i = 0; i < 240; i++) {
    if (i % 20 === 0) stroke(c, 0, r / 4, 0, r * 2);
    c.strokeStyle = i % 10 === 0 ? "#ffcf8975" : "#ffe6c937";
    stroke(c, 0, r - 2, 0, r + (i % 10 === 0 ? 9 : 3));
    c.rotate(tau / 240);
    c.strokeStyle = "#92d8e41c";
  }
  // Fine dust in a broad oblique band. Only luminous targets are records.
  let seed = 123;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  c.rotate(-0.55);
  for (let i = 0; i < 8000; i++) {
    const x = (rand() - 0.5) * (w + h),
      y = (rand() + rand() + rand() - 1.5) * r * 0.65;
    const d = rand() ** 4;
    c.fillStyle = `rgba(181,222,255,${0.05 + d * 0.34})`;
    c.fillRect(x, y + Math.sin(x / r) * r * 0.2, 0.5 + d, 0.5 + d);
  }
}
function spark(c, x, y, r, tint) {
  const g = c.createRadialGradient(x, y, 0, x, y, 8 * r);
  g.addColorStop(0, tint);
  g.addColorStop(0.13, tint + "99");
  g.addColorStop(0.4, tint + "31");
  g.addColorStop(1, tint + "00");
  c.fillStyle = g;
  c.fillRect(x - 8 * r, y - 8 * r, 16 * r, 16 * r);
  c.fillStyle = tint;
  c.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (tau * i) / 8,
      d = i % 2 ? r * 0.68 : r * 3.9;
    c.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
  }
  c.fill();
  circle(c, x, y, r);
  c.fillStyle = "#fffde7";
  c.fill();
}
function ring(c, x, y, r, color) {
  c.strokeStyle = color;
  c.lineWidth = 1.3;
  for (let i = 0; i < 4; i++) {
    c.beginPath();
    c.arc(x, y, r, (i * Math.PI) / 2 + 0.18, ((i + 1) * Math.PI) / 2 - 0.18);
    c.stroke();
  }
}
function thread(c, edge, from, to, lit, route) {
  const { x, y } = from;
  const color = { revision: "#89cbd9", record: lilac, parent: gold }[edge.relation] || mint;
  c.strokeStyle = route ? gold : color + (lit ? "ed" : "78");
  c.lineWidth = route ? 2.8 : lit ? 1.8 : 1.15;
  if (!route && edge.relation === "revision") c.setLineDash([4, 5]);
  stroke(c, x, y, to.x, to.y);
  c.setLineDash([]);
  if (!lit && !route) return;
  arrow(c, x, y, to);
}
function arrow(c, x, y, to) {
  const a = Math.atan2(to.y - y, to.x - x);
  const X = x + (to.x - x) * 0.6,
    Y = y + (to.y - y) * 0.6;
  for (const t of [a - 0.52, a + 0.52]) stroke(c, X, Y, X - 7 * Math.cos(t), Y - 7 * Math.sin(t));
}
function lines(c, text, width) {
  const words = text.slice(0, 130).split(/\s+/),
    rows = [""];
  for (const word of words) {
    const next = (rows.at(-1) + " " + word).trim();
    if (c.measureText(next).width <= width) rows[rows.length - 1] = next;
    else if (rows.length === 1 && rows[0]) rows.push(word);
    else {
      rows[rows.length - 1] = next;
      break;
    }
  }
  if (rows.join(" ").length === text.length && c.measureText(rows.at(-1)).width <= width) return rows;
  const last = rows.at(-1);
  let t = last;
  while (c.measureText(t + "…").width > width && t.length) t = t.slice(0, -1);
  rows[rows.length - 1] = t + "…";
  return rows;
}
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
function shortName(node) {
  return node.card && !node.card.head ? "@" + node.card.revision : node.title;
}
function caption(c, p, field, occupied, priority) {
  const { node, x, y } = p;
  if (node.card && !node.card.head && !priority && !field.close) return;
  const title = priority ? node.title : shortName(node);
  c.font = priority ? "600 14px system-ui" : "13px system-ui";
  const rows = lines(c, title, Math.min(188, field.w * 0.41));
  const w = Math.max(...rows.map((t) => c.measureText(t).width)) + 12,
    h = rows.length * 17 + 6;
  const b = vacancy(field, occupied, x, y, w, h, priority);
  if (!b) return;
  const { x: X, y: Y } = b;
  occupied.push({ x: b.x - 2, y: b.y - 2, w: w + 4, h: h + 4 });
  p.box = b;
  c.fillStyle = priority ? "#0b1b2bef" : "#091525c7";
  c.beginPath();
  c.roundRect(X, Y, w, h, 6);
  c.fill();
  c.fillStyle = priority ? gold : "#e8f2f2";
  c.textAlign = "center";
  rows.forEach((t, i) => c.fillText(t, X + w / 2, Y + 16 + 17 * i));
}
function vacancy(field, occupied, x, y, w, h, priority) {
  let backup;
  for (const [X, Y] of [
    [x - w / 2, y + 20],
    [x - w / 2, y - h - 20],
    [x + 20, y - h / 2],
    [x - 20 - w, y - h / 2],
    [x + 11, y + 15],
    [x - 11 - w, y + 15],
    [x + 11, y - 15 - h],
    [x - 11 - w, y - 15 - h],
    [x - 14, y + 22],
    [x - w + 14, y + 22],
    [x - 14, y - h - 22],
    [x - w + 14, y - h - 22],
  ]) {
    const b = { x: X, y: Y, w, h };
    if (X < 0 || Y < 0 || X + w > field.w || Y + h > field.h || occupied.some((o) => overlap(b, o))) continue;
    if (!field.markers.some((p) => overlap(b, p))) return b;
    if (priority) backup ??= b;
  }
  return backup;
}
function point(c, n, x, y, route, active, hot) {
  const r = n.card?.head ? 5 : 3;
  const tint = n.card ? (n.card.head ? gold : mint) : lilac;
  spark(c, x, y, r, tint);
  if (route.has(n)) ring(c, x, y, 13, gold);
  if (n === active || n === hot) ring(c, x, y, 18, n === hot ? "#fff" : gold);
}
function points(c, field, stars, active, hot, route) {
  const occupied = [];
  for (const p of stars.values()) {
    const { node: n, x, y } = p;
    point(c, n, x, y, route, active, hot);
    occupied.push({ x: x - 14, y: y - 14, w: 28, h: 28 });
  }
  const first = new Set([active, ...route]);
  for (const node of first) if (stars.has(node)) caption(c, stars.get(node), field, occupied, true);
  for (const p of stars.values()) if (!first.has(p.node)) caption(c, p, field, occupied, false);
}
// Display a cited source on demand, next to its citing editions. Don't
// turn shared sources into spurious direct lines between those editions.
function insert(stars, node, field) {
  const refs = node.edges.map((e) => stars.get(other(e, node))).filter(Boolean);
  const cx = refs.reduce((sum, p) => sum + p.x, 0) / refs.length;
  const cy = refs.reduce((sum, p) => sum + p.y, 0) / refs.length;
  const gap = Math.min(70, Math.max(36, Math.min(field.w, field.h) * 0.14));
  let p;
  for (let i = 0; i < 100; i++) {
    const x = cx + Math.cos(i * 2.4) * Math.sqrt(i) * gap * 0.48,
      y = cy + Math.sin(i * 2.4) * Math.sqrt(i) * gap * 0.48;
    p = { node, x, y };
    if (i < 75 && !inside(field, p)) continue;
    if (![...stars.values()].some((o) => Math.hypot(p.x - o.x, p.y - o.y) < gap)) break;
  }
  stars.set(node, p);
}
function inside(field, p) {
  return p.x >= 20 && p.y >= 20 && p.x <= field.w - 20 && p.y <= field.h - 20;
}
function reserve(markers, a, b) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const count = Math.min(24, Math.ceil(Math.hypot(dx, dy) / 11));
  for (let i = 1; i < count; i++)
    markers.push({ x: a.x + (dx * i) / count - 4, y: a.y + (dy * i) / count - 4, w: 8, h: 8 });
}
export function paint(c, field, graph, active, hot, path) {
  const stars = new Map(),
    route = new Set(path.map((p) => p.node)),
    edges = new Set(path.slice(1).map((p) => p.edge));
  c.clearRect(0, 0, field.w, field.h);
  for (const node of graph.stars) stars.set(node, { node, ...field.project(node) });
  const threads = [...graph.lines];
  for (const node of new Set([...field.extras, active, ...route])) {
    if (node.card) continue;
    insert(stars, node, field);
    threads.push(...node.edges);
  }
  stars.forEach(field.magnifyPoint);
  // Keep labels clear of linework as well as neighbouring stars.
  field.markers = [];
  const focus = hot || active;
  for (const edge of threads) {
    if (threads.length < 500) reserve(field.markers, stars.get(edge.a), stars.get(edge.b));
    if (!edges.has(edge))
      thread(c, edge, stars.get(edge.a), stars.get(edge.b), edge.a === focus || edge.b === focus, false);
  }
  for (const e of edges) thread(c, e, stars.get(e.a), stars.get(e.b), true, true);
  points(c, field, stars, active, hot, route);
  return [...stars.values()];
}
export function hit(stars, x, y) {
  let best = 19,
    found;
  for (const p of stars) {
    if (p.box && overlap({ x, y, w: 1, h: 1 }, p.box)) return p.node;
    const d = Math.hypot(x - p.x, y - p.y);
    if (d < best) {
      best = d;
      found = p.node;
    }
  }
  return found;
}
