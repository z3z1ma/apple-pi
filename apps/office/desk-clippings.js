import { fileRef } from "./files-project.js";
import { captureQuote } from "./marginalia.js";
import { recallReading } from "./workspace.js";

// A reading slip can be pasted from anywhere. Resolve its addresses against
// actual Office papers, not its own labels, context strings or provenance.
export async function notebook(options, saved) {
  const notes = (await recallReading())?.notes ?? [];
  if (!notes.length) return [];
  const data = options.getData();
  const sources = [
    ...saved.refs.values(),
    ...options.getBag(),
    ...data.ideas,
    ...data.direction,
    ...data.observations,
    ...data.work,
  ];
  const result = [];
  for (const note of notes) {
    const parts = note.other ? [note, note.other] : [note];
    const cards = parts.map(({ ref, quote }) =>
      sources.find((c) => !c.local && c.ref === ref && c.body?.includes(quote)),
    );
    if (cards.every(Boolean)) result.push({ cards, quotes: parts.map((p) => p.quote), note: note.note });
  }
  return result;
}

// Only an explicit insert moves a passage (and, separately, a note) into
// editable text. Quote every line, including anything that looks like a prompt.
export function clipping(cards, quotes, note) {
  const indent = (text) => text.replace(/\r\n?/g, "\n").replace(/^/gm, "> ");
  const parts = cards.map((card, index) => `${card.ref}\n${indent(quotes[index])}`);
  if (note) parts.push(`Reading note:\n${indent(note)}`);
  return parts.join("\n\n");
}

function quoteLabel(hit, sheet, disabled) {
  if (!hit) return sheet ? "Select in Source" : "Select in Plain";
  return disabled ? "Select ≤ 4,000 characters" : "Quote selection";
}
function selectedPaper(node, selection, saved, entries) {
  const range = selection.getRangeAt(0);
  const target = range.commonAncestorContainer;
  if (!node.contains(target)) return;
  const element = target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement;
  const root = element.closest(".dk-native, .dk-words, .dk-copy, .dk-sheet > p");
  if (!root || !root.getClientRects().length) return;
  const sheet = root.closest(".dk-sheet");
  const card = sheet ? saved.refs.get(saved.reading) : entries.get(root.closest(".dk-list > article"));
  if (!card) return;
  const source = root.matches(".dk-native,.dk-copy") ? root.nextElementSibling : root;
  return { root, card, sheet, source };
}

// Keep the action outside native component roots. A rendered chart or a
// generated link label isn't a quote from the message that produced it.
export function selections(node, saved, entries, insert) {
  const chat = node.querySelector(".dk-quote");
  const sheet = node.querySelector(".dk-sheet-quote");
  function clear() {
    for (const b of [chat, sheet]) {
      b.hidden = true;
      b.onclick = null;
    }
  }
  function update() {
    clear();
    const selection = window.getSelection();
    if (selection?.rangeCount !== 1 || selection.isCollapsed) return;
    const part = selectedPaper(node, selection, saved, entries);
    if (!part) return;
    const { root, source, card } = part;
    const action = part.sheet ? sheet : chat;
    const hit = captureQuote(root, source.textContent, selection);
    action.hidden = false;
    action.disabled = !hit || hit.quote.length > 4000;
    action.textContent = quoteLabel(hit, part.sheet, action.disabled);
    action.title = hit ? `Add the passage and ${card.ref} to your draft` : "Can't match the selection to source text";
    action.onclick = () => {
      selection.removeAllRanges();
      clear();
      insert([card], clipping([card], [hit.quote]));
    };
  }
  for (const b of [chat, sheet]) b.onmousedown = (event) => event.preventDefault();
  return {
    start: () => document.addEventListener("selectionchange", update),
    stop() {
      document.removeEventListener("selectionchange", update);
      clear();
    },
  };
}

// Another window can ask to insert a passage, never to offer a host draft.
// Check both sides before changing anything so a bad comparison inserts neither.
export function fromSources(insert, card, text, note, other) {
  const pairs = other ? [{ card, text }, other] : [{ card, text }];
  const quote = !!(text || note || other);
  const cards = pairs.map((pair) => checkedSource(pair, quote));
  if (note && (typeof note !== "string" || note.length > 1000)) throw Error("Keep the note within 1,000 characters.");
  insert(
    cards,
    quote
      ? clipping(
          cards,
          pairs.map((pair) => pair.text),
          note,
        )
      : undefined,
  );
}
function checkedSource({ card, text }, quote) {
  if (card?.local || typeof card?.ref !== "string" || !card.ref.trim() || /[\r\n]/.test(card.ref))
    throw Error("This source has no shareable reference.");
  if (quote) checkPassage(text, card.body);
  return { ...card, title: card.title || card.ref };
}
function checkPassage(text, body) {
  if (typeof text !== "string" || !text.trim() || text.length > 4000)
    throw Error("Select up to 4,000 characters in each source.");
  if (typeof body !== "string" || !body.includes(text)) throw Error("Select this passage again in the source text.");
}

// Mail forwards an already reviewed draft; Files supplies line selections.
// Validate the whole transfer before any text, chip or focus changes.
export function prepared({ cards, text }) {
  if (!Array.isArray(cards) || cards.length > 12 || typeof text !== "string" || !text.trim() || text.length > 32000)
    return;
  return { cards: Array.from(cards, (card) => checkedSource({ card }, false)), text };
}
function reviewNote(text = "") {
  if (typeof text !== "string" || text.length > 1000) throw Error("Invalid review note.");
  return text;
}
function excerpt(item) {
  const { text, startLine: first, endLine: last } = item;
  const card = checkedSource(item, false);
  if (
    !fileRef.exec(card.ref)?.[2] ||
    typeof card.body !== "string" ||
    typeof text !== "string" ||
    !text.trim() ||
    text.length > 4000
  )
    throw Error("Review the pinned file again.");
  checkLines(card.body, text, first, last);
  const ref = `${card.ref}#L${first}-L${last}`;
  const note = reviewNote(item.note);
  return { card, passage: clipping([{ ref }], [text]) + (note ? `\n\nReview note:\n${note}` : "") };
}
export function reviewed({ items, note }) {
  if (!Array.isArray(items) || !items.length || items.length > 8) return;
  const selections = Array.from(items, excerpt);
  return {
    cards: selections.map((s) => s.card),
    text: [reviewNote(note), ...selections.map((s) => s.passage)].filter(Boolean).join("\n\n"),
  };
}

function checkLines(body, text, first, last) {
  const lines = body.split(/\r\n?|\n/);
  if (
    !Number.isSafeInteger(first) ||
    !Number.isSafeInteger(last) ||
    first < 1 ||
    last < first ||
    last > lines.length ||
    lines.slice(first - 1, last).join("\n") !== text
  )
    throw Error("Line selection changed.");
}
