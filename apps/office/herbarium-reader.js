import { el } from "./panes.js";
import { markChanges } from "./paper.js";
import { row, label, action, dialog, details, source, portrait, connections } from "./herbarium-folio.js";

function discuss(ctx, cards) {
  const d = dialog(ctx.root, "Discuss", "discussion");
  const refs = cards.map((c) => c.ref),
    key = JSON.stringify(refs);
  const note = el("textarea", "");
  note.placeholder = "What would you like to explore?";
  note.setAttribute("aria-label", "Question for discussion");
  note.value = ctx.drafts.get(key) ?? "";
  const info = el("p", "hb-reason", "Choose recipients and review in the composer. Nothing is sent here.");
  info.setAttribute("role", "status");
  const offer = action(
    "Offer draft ↗",
    () => {
      try {
        const citation = cards.map((c) => `> ${c.title.replace(/\s+/g, " ")}\n> ${c.ref}`).join("\n\n");
        window.applePi.draft(note.value.trim() + "\n\n" + citation, { refs });
        info.textContent = "Draft offered. Review text and recipients before sending.";
      } catch (error) {
        info.textContent = error.message;
      }
    },
    "primary",
  );
  const canDraft = !!window.applePi?.draft;
  if (!canDraft)
    info.textContent = "Drafts are available inside Apple Pi. You can still select and copy the references.";
  function edit() {
    ctx.drafts.set(key, note.value);
    offer.disabled = !canDraft || !note.value.trim();
  }
  note.oninput = edit;
  edit();
  d.append(label("Attached references"));
  for (const c of cards) d.append(el("strong", "", c.title), el("code", "", c.ref));
  d.append(note, info, row("actions", offer));
  d.showModal();
  note.focus();
}
function carry(ctx, card) {
  function sync() {
    const held = ctx.api.getBag().some((c) => c.ref === card.ref);
    b.textContent = held ? "Put away" : "Carry";
    b.title = (held ? "Remove from" : "Keep in") + " your private bag · " + card.ref;
  }
  const b = action("", () => {
    ctx.api.carry(card);
    sync();
  });
  sync();
  return b;
}
function tools(ctx, cards) {
  const lay = action(
    "Lay out",
    () => ctx.api.layOut(cards),
    "",
    "Place these references in a whiteboard draft, without publishing",
  );
  const draft = action("Discuss…", () => discuss(ctx, cards), "primary", "Write a message draft with exact references");
  const bar = row("tools");
  if (cards.length === 1) bar.append(carry(ctx, cards[0]));
  bar.append(lay, draft);
  return bar;
}
function intro(ctx, card) {
  const h = el("header", "hb-intro");
  const state = [
    card.external ? "Excerpt" : "",
    card.archived ? "Archived" : "",
    card.head ? "Latest" : "Earlier",
    `r${card.revision}`,
  ]
    .filter(Boolean)
    .join(" · ");
  h.append(label(state), el("h1", "", card.title), el("p", "hb-by", details(card)), source(card.ref, ctx.notify));
  return h;
}
// Use the source verbatim for comparison. Only the reading face interprets
// paragraph and heading breaks; manuscripts can't mount active content here.
function paragraph(part) {
  const p = el("p", "");
  for (const word of part.split(/(\*\*[^*\n]{1,320}\*\*|`[^`\n]{1,300}`)/g)) {
    if (word.startsWith("**") && word.endsWith("**") && word.length > 4) p.append(el("strong", "", word.slice(2, -2)));
    else if (word.startsWith("`") && word.endsWith("`") && word.length > 2) p.append(el("code", "", word.slice(1, -1)));
    else p.append(word);
  }
  return p;
}
function readingFace(card) {
  const view = el("div", "hb-prose");
  for (const part of card.body.split(/\n\s*\n/)) {
    const heading = /^#{1,5}\s+([^\n]+)$/.exec(part);
    if (heading) view.append(el("h3", "", heading[1]));
    else view.append(paragraph(part));
  }
  return view;
}
function manuscript(ctx, card) {
  const paper = el("div", "hb-manuscript");
  const header = intro(ctx, card);
  const raw = el("div", "hb-raw", card.body);
  const read = readingFace(card);
  if (card.summary) read.prepend(el("p", "hb-summary", card.summary));
  if (card.change) header.append(row("change", label("Revision note"), el("p", "", card.change)));
  if (card.questions.length) {
    const questions = el("aside", "hb-questions");
    questions.append(label("Open questions"));
    for (const q of card.questions) questions.append(el("p", "", q));
    read.append(questions);
  }
  const text = action(
    "Source text",
    () => {
      read.hidden = !read.hidden;
      raw.hidden = !read.hidden;
      text.textContent = raw.hidden ? "Source text" : "Reading text";
    },
    "link",
  );
  raw.hidden = true;
  header.append(text);
  paper.append(header, read, raw);
  return paper;
}
function page(title) {
  const node = el("article", "hb-page");
  node.setAttribute("aria-label", title);
  node.tabIndex = 0;
  return node;
}
export function single(ctx, card) {
  const sheet = page(card.title);
  const body = manuscript(ctx, card);
  const links = connections(ctx, card);
  const bar = row("tabs");
  function select(right) {
    idea.setAttribute("aria-pressed", String(!right));
    trace.setAttribute("aria-pressed", String(right));
    links.hidden = !right;
    body.hidden = right;
    sheet.scrollTop = 0;
  }
  const idea = action("Idea", () => select(false));
  const trace = action(`Connections · ${ctx.near.get(card.ref).length}`, () => select(true));
  const pair = action("Compare", () => ctx.choose(card), "compare", "Choose a second edition or another idea");
  bar.append(idea, trace, pair);
  select(false);
  sheet.append(body, links);
  const reader = row("reader", bar, sheet, tools(ctx, [card]));
  return row("single", portrait(ctx, card), reader);
}
function textDiff(parts, rail) {
  const stops = markChanges(parts);
  if (!stops?.length) {
    rail.append(el("small", "", stops ? "Same body text" : "Too long to highlight"));
    return;
  }
  let i = -1;
  const jump = action(
    `Changes · ${stops.length}`,
    () => {
      for (const m of stops[i] ?? []) m.classList.remove("hb-here");
      i = (i + 1) % stops.length;
      for (const m of stops[i]) {
        m.classList.add("hb-here");
        m.scrollIntoView({ block: "center" });
      }
      jump.textContent = `Next · ${i + 1}/${stops.length}`;
    },
    "",
    "Jump to next change in body text",
  );
  rail.append(jump);
}
function pairLeaf(ctx, card, side) {
  const node = page(card.title);
  const body = el("div", "hb-raw", card.body);
  const head = row(
    "caption",
    action("Read " + side, () => ctx.visit(card)),
    carry(ctx, card),
  );
  node.append(head, intro(ctx, card));
  if (card.change) node.append(row("change", label("Revision note"), el("p", "", card.change)));
  node.append(body);
  return { node, body };
}
export function pair(ctx, a, b) {
  const first = pairLeaf(ctx, a, "A"),
    second = pairLeaf(ctx, b, "B");
  const rail = row(
    "tabs",
    label("Comparison"),
    action("Replace B", () => ctx.choose(a)),
  );
  const diff = () => textDiff([first.body, second.body], rail);
  if (a.slug === b.slug) diff();
  else {
    const mark = action("Mark changes", () => {
      mark.remove();
      diff();
    });
    rail.append(mark);
  }
  const footer = tools(ctx, [a, b]);
  footer.prepend(action("Swap", () => ctx.compare(b, a), "link"));
  return row("pair", rail, row("pages", first.node, second.node), footer);
}
