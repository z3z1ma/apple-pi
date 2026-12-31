function svg(tag, attributes, text) {
  const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attributes)) n.setAttribute(k, v);
  if (text) n.textContent = text;
  return n;
}
const round = (n) => Math.round(n * 10) / 10;
const path = (d, color, width, extra = {}) => svg("path", { d, stroke: color, "stroke-width": width, ...extra });
function hit(g, d, width) {
  g.append(path(d, "transparent", width, { "pointer-events": "stroke", class: "ck-hit" }));
}
function smooth(points) {
  const [a, b] = points[0];
  let d = `M${a} ${b}`;
  if (points.length === 1) return `${d}h.01`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i],
      [u, v] = points[i + 1];
    d += `Q${x} ${y} ${round((x + u) / 2)} ${round((y + v) / 2)}`;
  }
  const [x, y] = points.at(-1);
  return `${d}L${x} ${y}`;
}
// Offset the center line on both sides using a filtered pen pressure, then round the shoulders.
function nib(points) {
  const left = [],
    right = [];
  let force = points[0][2];
  points.forEach(([x, y, p], i) => {
    force += (p - force) * 0.45;
    const [a, b] = points[Math.max(0, i - 1)],
      [c, d] = points[Math.min(points.length - 1, i + 1)];
    const k = (0.6 + force * 2.35) / Math.max(0.001, Math.hypot(c - a, d - b));
    left.push([round(x - (d - b) * k), round(y + (c - a) * k)]);
    right.push([round(x + (d - b) * k), round(y - (c - a) * k)]);
  });
  return `${smooth(left)}L${smooth(right.reverse()).slice(1)}Z`;
}
const line = { "stroke-linecap": "round", "stroke-linejoin": "round", fill: "none" };
export function stroke(item, selected) {
  const { points, marker, x, y, color } = item;
  const g = svg("g", { ...line, transform: `translate(${x} ${y})` }),
    d = smooth(points);
  if (selected) g.append(path(d, "#1367af", marker ? 24 : 10, { opacity: 0.35 }));
  if (marker) g.append(path(d, color, 19, { opacity: 0.32 }));
  else if (points.length === 1) g.append(path(d, color, 4));
  else g.append(path(nib(points), color, 0.85, { fill: color }));
  hit(g, d, marker ? 22 : 14);
  return g;
}
const middle = (card) => [card.x + card.w / 2, card.y + card.h / 2];
function attach(card, [u, v]) {
  const [x, y] = middle(card),
    dx = u - x,
    dy = v - y;
  const k = Math.min((card.w / 2 + 6) / Math.abs(dx), (card.h / 2 + 6) / Math.abs(dy));
  return [x + dx * k, y + dy * k];
}
function bow(start, ctrl, end) {
  const angle = (Math.atan2(end[1] - ctrl[1], end[0] - ctrl[0]) * 180) / Math.PI;
  return { d: `M${start}Q${ctrl} ${end}`, end, angle, label: start.map((n, i) => (n + 2 * ctrl[i] + end[i]) / 4) };
}
export function arc(a, b) {
  const [x, y] = middle(a),
    [u, v] = middle(b),
    dx = u - x,
    dy = v - y;
  const curve = Math.min(0.24, 92 / Math.max(1, Math.hypot(dx, dy)));
  const crowded = Math.abs(dx) < (a.w + b.w) / 2 + 48 && Math.abs(dy) < (a.h + b.h) / 2 + 48;
  if (!crowded) {
    const ctrl = [(x + u) / 2 - dy * curve, (y + v) / 2 + dx * curve];
    return bow(attach(a, ctrl), ctrl, attach(b, ctrl));
  }
  // Leave both cards on an exposed side, rather than running the arrow
  // behind a vertical stack. Reciprocal connections use opposite sides.
  if (Math.abs(dy) > Math.abs(dx)) {
    const side = dy > 0 ? 1 : -1;
    const start = x + side * (a.w / 2 + 6),
      end = u + side * (b.w / 2 + 6);
    const outside = side * Math.max(side * start, side * end);
    return bow([start, y], [outside + side * 250, (y + v) / 2], [end, v]);
  }
  const side = dx >= 0 ? -1 : 1;
  const start = y + side * (a.h / 2 + 6),
    end = v + side * (b.h / 2 + 6);
  const outside = side * Math.max(side * start, side * end);
  return bow([x + side * a.w * 0.1, start], [(x + u) / 2, outside + side * 166], [u - side * b.w * 0.1, end]);
}
const tints = { supports: "#1a745c", disputes: "#af4229", related: "#505c74" };
export function link(item, from, to, selected) {
  const { relation, text } = item,
    { d, end, angle, label } = arc(from, to),
    color = tints[relation];
  const g = svg("g", line);
  g.append(svg("title", {}, [relation, text].filter(Boolean).join(" · ")));
  if (selected) g.append(path(d, "#1367af", 9, { opacity: 0.3 }));
  g.append(
    path(d, color, 2.7, { "stroke-dasharray": relation === "disputes" ? "7 6" : "none" }),
    path("M-12 -6Q-8 -2 0 0Q-8 1 -12 6", color, 3, { transform: `translate(${end}) rotate(${angle})` }),
  );
  hit(g, d, 18);
  const caption = text.trim() || relation;
  const short = caption.length > 26 ? caption.slice(0, 25) + "…" : caption;
  const w = Math.max(72, short.length * 7.8 + 22);
  const badge = svg("g", { transform: `translate(${label})`, "pointer-events": "all", class: "ck-hit" });
  // A narrow gap can put the caption over the arrowhead. In a tour the
  // full label lives beside the canvas, so preserve the direction instead.
  if (Math.abs(end[0] - label[0]) < w / 2 + 17 && Math.abs(end[1] - label[1]) < 28) badge.classList.add("ck-crowded");
  badge.append(
    svg("rect", {
      x: -w / 2,
      y: -13,
      width: w,
      height: 26,
      rx: 13,
      fill: "#fffdf4",
      stroke: selected ? "#1367af" : color,
      "stroke-width": selected ? 3 : 1,
    }),
    svg("text", { x: 0, y: 4.5, fill: color, "text-anchor": "middle", "font-size": 13, "font-weight": 600 }, short),
  );
  g.append(badge);
  return g;
}
