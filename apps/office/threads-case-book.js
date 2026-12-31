import { supportsThread } from "./threads-data.js";
import { clipping } from "./desk-clippings.js";

// Keep a local index card, not a second archive of inspected bodies.
export function indexCard(card) {
  return { ...card, body: "", truncated: card.truncated || !!card.body };
}
export function usable(card) {
  const ref = card?.ref;
  return !card?.local && supportsThread(ref);
}
export function pinProblem(card, quote, full) {
  if (full) return "Unpin a record first. Limit: 12.";
  if (!usable(card)) return "This record has no shareable address.";
  if (quote === "") return "";
  if (card.unavailable) return "Address only. Pin without a passage.";
  if (typeof quote !== "string" || !quote.trim() || quote.length > 4000 || !card.body?.includes(quote))
    return "Select up to 4,000 characters in the record again.";
  return "";
}
export function localEdges(links, center) {
  if (!center) return [];
  const edges = [];
  for (const { first, last, label, id } of links) {
    const from = first.ref,
      to = last.ref;
    if (center.ref !== from && center.ref !== to) continue;
    edges.push({ from, to, label, id, kind: "private", card: center.ref === from ? last : first });
  }
  return edges;
}

// Retain only relations actually seen in a read, while both endpoints are pinned.
// Never turn adjacency, chronology or a pencil mark into a citation.
export function observed(items, previous, model) {
  const pinned = new Set(items.map(({ card }) => card.ref));
  const found = new Map();
  for (const edge of [...previous, ...(model.edges ?? []), ...(model.related ?? [])]) {
    const { from, to, label, id, kind, linkRef } = edge;
    if (!["citation", "revision", "link"].includes(kind) || !pinned.has(from) || !pinned.has(to)) continue;
    found.set(JSON.stringify([kind, from, to, id]), { from, to, kind, label, id, linkRef });
  }
  return [...found.values()];
}
export function numbered(book) {
  const index = new Map(book.items.map(({ card }, i) => [card.ref, i + 1]));
  return book.recorded.map(
    ({ from, to, label, linkRef }) =>
      `${index.get(from)} → ${index.get(to)} · ${label}${linkRef ? ` · ${linkRef}` : ""}`,
  );
}
export function qualifier(card) {
  if (card.unavailable) return "Address only";
  if (/^task:\d+$/.test(card.ref)) return "Live task";
  return "";
}
export function manuscript(book) {
  const cards = [],
    parts = [book.question, "Evidence · in my reading order:"];
  for (const { card, quote } of book.items) {
    const { ref } = card;
    cards.push({ ref, title: ref });
    const note = qualifier(card);
    const address = note ? ` (${note.toLowerCase()})` : "";
    parts.push(`${cards.length}. ${quote ? clipping([card], [quote.replace(/\r\n?/g, "\n")]) : ref + address}`);
  }
  return { cards, text: parts.filter(Boolean).join("\n\n"), links: numbered(book) };
}
export function compose(review) {
  const { cards, recipient, include, links } = review;
  let { text } = review;
  if (include) {
    const quoted = links.map((line) => line.replace(/^/gm, "> "));
    text += `\n\nRecorded links seen between these references:\n${quoted.join("\n")}`;
  }
  return { cards, text: text.replace(/\r\n?/g, "\n"), to: recipient ? [recipient] : [] };
}
