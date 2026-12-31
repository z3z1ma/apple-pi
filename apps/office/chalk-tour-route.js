// A stop is an actual directed edge, not an inferred relationship between
// consecutive cards. Follow branches once, including back edges and cycles.
export function itinerary(items) {
  const cards = items.filter((i) => i.type === "card").sort((a, b) => a.y - b.y || a.x - b.x);
  const byId = new Map(cards.map((c) => [c.id, c]));
  const entering = new Map(cards.map((c) => [c.id, []])),
    outgoing = new Map(cards.map((c) => [c.id, []]));
  for (const link of items) {
    if (link.type !== "link") continue;
    entering.get(link.to).push(link);
    outgoing.get(link.from).push(link);
  }
  const stops = [],
    visited = new Set();
  function visit(card) {
    if (visited.has(card.id)) return;
    visited.add(card.id);
    const links = outgoing.get(card.id);
    if (!links.length && !entering.get(card.id).length) stops.push({ from: card });
    for (const link of links) {
      const to = byId.get(link.to);
      stops.push({ from: card, link, to });
      visit(to);
    }
    // Other premises and challenges to this card belong with the same
    // argument, before any detached notes. Never reverse a displayed edge.
    for (const link of entering.get(card.id)) visit(byId.get(link.from));
  }
  for (const c of cards) if (!entering.get(c.id).length) visit(c);
  for (const c of cards) visit(c);
  return stops;
}

// Keep the presentation boundary explicit: include selected arrows' endpoints,
// and arrows between selected cards. Never show an unrelated card, even dimly.
export function excerpt(items, selection) {
  const selected = new Set(selection.map((v) => v.id));
  const ids = new Set(selected);
  for (const v of selection) {
    if (v.type === "link") {
      ids.add(v.from);
      ids.add(v.to);
    }
  }
  return items.filter((v) => ids.has(v.id) || (v.type === "link" && selected.has(v.from) && selected.has(v.to)));
}
