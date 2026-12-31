// Index by the whole address. A citation of an older edition must never
// light its successor. Only actual editions have fixed places on the plate.
function name(ref) {
  if (/^https?:/.test(ref)) {
    try {
      return new URL(ref).hostname;
    } catch {
      return ref;
    }
  }
  return ref.replace(/^state:workspace\//, "").replace(/:([0-9]+)$/, " $1");
}
export function atlas({ cards, links }) {
  const nodes = new Map(cards.map((card) => [card.ref, { card, title: card.title, ref: card.ref, edges: [] }]));
  const stars = [...nodes.values()],
    lines = [];
  function get(ref) {
    if (!nodes.has(ref)) nodes.set(ref, { ref, title: name(ref), edges: [] });
    return nodes.get(ref);
  }
  function add({ from, to, relation, reason }) {
    const a = get(from),
      b = get(to);
    const edge = { a, b, relation, reason };
    a.edges.push(edge);
    if (b !== a) b.edges.push(edge);
    if (a.card && b.card) lines.push(edge);
  }
  for (const link of links) add(link);
  // germination already supplies citations and parentage between ideas.
  for (const card of cards) {
    const cited = new Set(
      get(card.ref)
        .edges.filter((e) => e.a.card === card && (e.relation === "citation" || e.relation === "parent"))
        .map((e) => e.b.ref),
    );
    for (const ref of card.refs) {
      if (!cited.has(ref))
        add({ from: card.ref, to: ref, relation: "citation", reason: "Listed in this edition’s references." });
    }
  }
  place(stars, lines);
  return { nodes, stars, lines };
}

export const other = (edge, node) => (edge.a === node ? edge.b : edge.a);
export function label(edge, node) {
  const forward = edge.a === node;
  switch (edge.relation) {
    case "revision":
      return forward ? "Previous edition" : "Next edition";
    case "parent":
      return forward ? "Parent paper" : "Companion";
    case "record":
      return forward ? "Recorded link →" : "Recorded link ←";
    default:
      return forward ? "Cites" : "Cited by";
  }
}
// Bidirectional traversal, directed evidence. Keep the precise edge used
// on each hop: a recorded link and an author's citation are different things.
export function trace(start, end) {
  const seen = new Map([[start, null]]);
  for (const node of seen.keys()) {
    if (node === end) break;
    for (const edge of node.edges) {
      const next = other(edge, node);
      if (!seen.has(next)) seen.set(next, edge);
    }
  }
  const path = [];
  if (!seen.has(end)) return path;
  let node = end;
  while (node !== start) {
    const edge = seen.get(node);
    path.push({ node, edge });
    node = other(edge, node);
  }
  path.push({ node });
  return path.reverse();
}

// A deterministic drawing, not a quantitative axis. Springs hold editions
// near one another; unrelated groups drift apart. Never add inferred edges.
function pull({ a, b, relation }) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const k = 0.09 * (1 - (relation === "revision" ? 0.45 : 1.4) / (Math.hypot(dx, dy) || 1));
  a.dx += k * dx;
  a.dy += k * dy;
  b.dx -= k * dx;
  b.dy -= k * dy;
}
function repel(a, b) {
  const dx = a.x - b.x,
    dy = a.y - b.y;
  const k = (a.card.head || b.card.head ? 0.18 : 0.08) / (dx * dx + dy * dy + 0.001);
  a.dx += k * dx;
  a.dy += k * dy;
  b.dx -= k * dx;
  b.dy -= k * dy;
}
function place(stars, lines) {
  for (const [i, n] of stars.entries()) {
    n.x = Math.sqrt(i) * Math.cos(i * 2.4 - 0.64);
    n.y = Math.sqrt(i) * Math.sin(i * 2.4 - 0.64);
  }
  for (let t = 1; t > 0; t -= 0.01) {
    for (const a of stars) {
      a.dx = -a.x * 0.05;
      a.dy = -a.y * 0.05;
    }
    for (const edge of lines) pull(edge);
    for (let i = 0; i < stars.length; i++) {
      for (let j = 0; j < i; j++) repel(stars[i], stars[j]);
    }
    for (const n of stars) {
      const k = Math.min(0.9, t / (Math.hypot(n.dx, n.dy) || 1));
      n.x += n.dx * k;
      n.y += n.dy * k;
    }
  }
}
