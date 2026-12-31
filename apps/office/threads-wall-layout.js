// One plate is a star. The gutters between columns belong entirely to the
// cords. Even a very long title or private annotation can't touch a path.
const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));
function leaf(x, y, w, h, edge) {
  return { x, y, w, h, edge };
}
function columns(w, edges, incoming) {
  const sides = Math.min(2, edges.length),
    gap = clamp((w - 462) / 4, 36, 82),
    width = clamp(Math.floor((w - 60 - sides * gap) / (sides + 1)), 146, 210),
    cw = sides ? width + 32 : 248,
    left = edges.length === 1 ? incoming : Math.ceil(edges.length / 2),
    dx = (cw + width) / 2 + gap,
    span = sides === 1 ? (left ? (width + gap) / 2 : -(width + gap) / 2) : 0,
    mid = leaf(span, 0, cw, 194);
  const leaves = edges.map((edge, i) => {
    const first = i < left,
      row = first ? i : i - left,
      rows = first ? left : edges.length - left;
    return leaf(span + (first ? -dx : dx), (row - (rows - 1) / 2) * 166, width, 144, edge);
  });
  return { mid, leaves };
}
function stack(w, edges, incoming) {
  const width = clamp(w - 44, 194, 264),
    span = edges.length === 1 ? (incoming ? 90 : -90) : 0;
  const leaves = edges.map((edge, i) => leaf(0, span + (i || span < 0 ? 209 : -209), width - 24, 144, edge));
  return { mid: leaf(0, span, width, 194), leaves };
}
function capacity(w, h, vertical) {
  if (vertical) return h >= 450 ? 2 : 1;
  if (w < 440) return 1;
  if (h < 280) return 2;
  return h < 480 ? 4 : 6;
}
export function plate({ card, edges }, w, h, index) {
  const vertical = w < 440 && h > 315,
    size = capacity(w, h, vertical),
    first = Math.floor(clamp(index, 0, Math.max(edges.length - 1, 0)) / size) * size,
    shown = edges.slice(first, first + size),
    incoming = shown.filter((e) => e.from !== card.ref),
    sorted = [...incoming, ...shown.filter((e) => e.from === card.ref)],
    { mid, leaves } = (vertical ? stack : columns)(w, sorted, incoming.length),
    all = [mid, ...leaves],
    width = 28 + Math.max(...all.map((n) => Math.abs(n.x) * 2 + n.w)),
    height = 34 + Math.max(...all.map((n) => Math.abs(n.y) * 2 + n.h));
  return { mid, leaves, width, height, vertical, first, size, fit: Math.min(w / width, h / height, 1.22) };
}

function svg(parent, tag, attrs) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  parent.append(node);
  return node;
}
function cord(canvas, mid, n, vertical, out) {
  const dx = Math.sign(n.x - mid.x),
    dy = vertical ? Math.sign(n.y - mid.y) : 0,
    x = mid.x + dx * (mid.w / 2 - 2),
    y = mid.y + dy * (mid.h / 2 - 2),
    u = n.x - dx * (n.w / 2 - 2),
    v = n.y - dy * (n.h / 2 - 2),
    bend = vertical ? 7 : 11,
    hx = (x + u) / 2,
    hy = (y + v) / 2,
    path = `M${x},${y} Q${hx + Math.abs(dy) * bend},${hy + Math.abs(dx) * bend} ${u},${v}`,
    angle = (Math.atan2(v - y, u - x) * 180) / Math.PI + (out ? 0 : 180);
  const g = svg(canvas, "g", { class: n.edge.kind === "private" ? "thw-private" : "" });
  svg(g, "path", { d: path, class: "thw-string" });
  svg(g, "path", {
    d: "M-6 -5L6 0L-6 5L-4 0Z",
    transform: `translate(${hx + (Math.abs(dy) * bend) / 2} ${hy + (Math.abs(dx) * bend) / 2}) rotate(${angle})`,
  });
}
export function stringArt(scene, plan, ref) {
  const canvas = svg(scene, "svg", { "aria-hidden": "true", width: 1, height: 1, class: "thw-strings" });
  for (const n of plan.leaves) cord(canvas, plan.mid, n, plan.vertical, n.edge.from === ref);
}
