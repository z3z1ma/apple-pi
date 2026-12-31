import "./study-find.css";
import { titles } from "./places.js";
import { isSourceRef } from "./study-data.js";
import { bookplate } from "./study-art.js";

const numerals = ["I", "II"];
const collection = (card) => titles[card.kind] || card.kind;
const heading = (card) => card.title || card.ref;

function terms(query) {
  // Keep the original string for highlighting; case conversion can change its length.
  const words = Array.from(query.replace(/[“”]/gu, '"').matchAll(/"([^"]*)"?|[^\s"]+/gu), (m) => (m[1] ?? m[0]).trim());
  return [...new Set(words.filter(Boolean))].map(
    (word) => new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu"),
  );
}
function score(word, card) {
  if (word.test(heading(card))) return 8;
  if (word.test(card.ref)) return 5;
  if (word.test(`${collection(card)} ${card.subtitle ?? ""}`)) return 2;
  return word.test(card.body || "") ? 1 : 0;
}
function results(cards, words, filter, bag) {
  const found = [];
  for (const card of cards) {
    if (filter === "bag" ? !bag.has(card.ref) : filter && filter !== card.kind) continue;
    let sum = 0;
    for (const word of words) {
      const points = score(word, card);
      if (!points) {
        sum = -1;
        break;
      }
      sum += points;
    }
    if (sum >= 0) found.push({ card, sum });
  }
  return found.sort((a, b) => b.sum - a.sum).map((item) => item.card);
}
function mark(node, text, words) {
  if (!words.length) {
    node.textContent = text;
    return;
  }
  const pattern = new RegExp(words.map((word) => word.source).join("|"), "giu");
  let pos = 0;
  for (const m of text.matchAll(pattern)) {
    const highlight = document.createElement("mark");
    highlight.textContent = m[0];
    node.append(text.slice(pos, m.index), highlight);
    pos = m.index + m[0].length;
  }
  node.append(text.slice(pos));
}
// Re-run on the resolved original before revealing a passage. Catalogue
// snippets may begin anywhere and need not even use the same text field.
function locate(text, words) {
  for (const word of words) {
    const hit = word.exec(text);
    if (hit) return { start: hit.index, end: hit.index + hit[0].length };
  }
}
function passage(card, words, length) {
  const text = card.body || "";
  const hit = locate(text, words);
  let start = Math.max(0, (hit?.start ?? 0) - Math.floor(length / 8));
  if (/[\uDC00-\uDFFF]/.test(text.charAt(start))) start--;
  let end = Math.min(text.length, start + length);
  if (/[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end--;
  const sample = (start ? "…" : "") + text.slice(start, end).trim() + (end < text.length ? "…" : "");
  return { hit, sample };
}
function line(parent, cls, text, words = []) {
  const node = document.createElement("span");
  node.className = `sf-${cls}`;
  mark(node, String(text), words);
  parent.append(node);
}
function flags(card, bag, side) {
  return [collection(card), bag.has(card.ref) && "In bag", side >= 0 && `On ${numerals[side]}`]
    .filter(Boolean)
    .join(" · ");
}
function entry(card, words, bag, side) {
  const row = document.createElement("button");
  row.type = "button";
  row.className = "sf-row";
  row.title = card.ref;
  row.tabIndex = -1;
  line(row, "meta", flags(card, bag, side));
  line(row, "name", heading(card), words);
  const { hit, sample } = passage(card, words, 125);
  line(row, "snippet", hit ? sample : card.subtitle || card.ref, words);
  return row;
}
function preview(node, card, words) {
  node.replaceChildren(bookplate(card));
  line(node, "meta", `${collection(card)} · ${card.sourceRead ? "Source preview" : "Shelf excerpt"}`);
  line(node, "title", heading(card), words);
  if (card.subtitle) line(node, "subtitle", card.subtitle, words);
  line(node, "address", card.ref, words);
  const { sample } = passage(card, words, 850);
  line(node, "sample", sample, words);
  node.scrollTop = 0;
}
function mount(root) {
  root.innerHTML = `<div class="sf-drawer">
    <header class="sf-head"><h2>Library catalogue</h2><button type="button" class="sf-close">Close <kbd>Esc</kbd></button></header>
    <div class="sf-grid">
      <section class="sf-index">
        <input class="sf-query" type="search" aria-label="Search titles, excerpts or references" autocomplete="off" spellcheck="false" maxlength="512" placeholder="Search or paste a reference…">
        <div class="sf-filters"><select class="sf-scope" aria-label="Collection"></select><span role="status" class="sf-count"></span></div>
        <div class="sf-list" aria-label="Catalogue results" role="group"></div>
        <div class="sf-help">↑ ↓ Browse　↵ Open　·　“exact phrase”</div>
      </section>
      <section class="sf-card">
        <button type="button" class="sf-back">← Results</button>
        <article class="sf-preview" tabindex="0" aria-label="Source preview"></article>
        <footer class="sf-destination"><select class="sf-target" aria-label="Destination"></select><button type="button" class="sf-open"></button></footer>
      </section>
    </div></div>`;
  return (name) => root.querySelector(`.sf-${name}`);
}

export function createFinder(root, api) {
  const get = mount(root);
  const input = get("query"),
    scope = get("scope"),
    list = get("list"),
    open = get("open"),
    detail = get("preview");
  let slot,
    cards,
    bag,
    active,
    words,
    matches = [],
    selected = -1,
    ticket = 0,
    resolved;
  function collections() {
    const filter = scope.value;
    const kinds = new Map(cards.map((c) => [c.kind, collection(c)]));
    scope.replaceChildren(new Option("All collections", ""), new Option("In bag", "bag"));
    for (const [kind, label] of kinds) scope.add(new Option(label, kind));
    if (filter === "bag" || kinds.has(filter)) scope.value = filter;
  }
  function sideOf(card) {
    return active.findIndex((c) => c.ref === card.ref);
  }
  function destination() {
    const target = get("target");
    const side = sideOf(matches[selected]);
    target.hidden = !active.length || side >= 0;
    target.replaceChildren(
      ...numerals.map((n, i) => new Option(active[i] ? `${n} · ${heading(active[i])}` : `${n} · Empty`, String(i))),
    );
    target.selectedIndex = slot;
    target.title = active[slot] ? `Replacing ${heading(active[slot])}` : `Place ${numerals[slot]} is empty`;
    open.textContent = side >= 0 ? `Return to ${numerals[side]} →` : `Open on ${numerals[slot]} →`;
  }
  function choose(index, reveal = false) {
    const card = matches[index];
    if (!card) return;
    const old = list.children[selected];
    if (old) {
      old.removeAttribute("aria-current");
      old.tabIndex = -1;
    }
    selected = index;
    const row = list.children[index];
    row.tabIndex = 0;
    row.setAttribute("aria-current", "true");
    if (reveal) row.scrollIntoView({ block: "nearest" });
    preview(detail, card, words);
    destination();
  }
  function inspect(index) {
    choose(index);
    root.classList.add("sf-detail");
    if (get("back").getClientRects().length) detail.focus({ preventScroll: true });
    else list.children[index].focus({ preventScroll: true });
  }
  function empty(message) {
    root.classList.remove("sf-detail");
    get("card").hidden = true;
    list.replaceChildren();
    line(list, "empty", message);
    get("count").textContent = "No matches";
  }
  async function lookup(query, button) {
    const request = ++ticket;
    button.disabled = true;
    get("count").textContent = "Looking up…";
    try {
      const card = await api.resolve(query);
      if (request !== ticket) return;
      if (!card || card.ref !== query) throw Error("No exact source");
      resolved = card;
      scope.value = "";
      search();
      inspect(0);
    } catch {
      if (request !== ticket) return;
      get("count").textContent = "Not available";
      button.textContent = "Try again";
      button.disabled = false;
      button.focus();
    }
  }
  function offShelf(query) {
    empty("This reference isn’t on the shelf. Look up the exact record in shared library sources.");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "sf-lookup";
    button.textContent = "Look up reference →";
    button.onclick = () => lookup(query, button);
    list.append(button);
  }
  function draw(current) {
    const rows = matches.map((card, i) => {
      const row = entry(card, words, bag, sideOf(card));
      row.onclick = () => {
        api.cancelRead();
        inspect(i);
      };
      return row;
    });
    list.replaceChildren(...rows);
    get("count").textContent = `${rows.length} ${rows.length === 1 ? "source" : "sources"}`;
    get("card").hidden = false;
    const previous = matches.findIndex((c) => c.ref === current);
    const next = words.length ? 0 : matches.findIndex((c) => sideOf(c) < 0);
    if (previous < 0) root.classList.remove("sf-detail");
    choose(previous < 0 ? Math.max(0, next) : previous, true);
  }
  function search(current) {
    ticket++;
    selected = -1;
    const query = input.value.trim();
    words = terms(query);
    scope.disabled = isSourceRef(query);
    if (scope.disabled) {
      const exact = resolved?.ref === query ? resolved : cards.find((c) => c.ref === query);
      matches = exact ? [exact] : [];
      if (!exact) return offShelf(query);
      scope.value = "";
    } else matches = results(cards, words, scope.value, bag);
    if (!matches.length) return noResults(query);
    draw(current);
  }
  function noResults(query) {
    if (!cards.length && !query)
      return empty(
        "No shared sources on this shelf. Paste an exact reference to an idea, direction, decision, task completion, observation or run.",
      );
    return empty(
      scope.value === "bag" && !bag.size
        ? "Your bag is empty. Carry a source from the table to find it here."
        : "No matching titles or excerpts. Try fewer words or paste an exact reference.",
    );
  }
  function shelf(books) {
    // A pasted edition can still be on the table but no longer on the shelf.
    const all = new Map(api.sources().map((c) => [c.ref, c]));
    for (const book of books) if (book.sourceRead) all.set(book.ref, book);
    return [...all.values()];
  }
  function refresh() {
    if (root.hidden) return;
    const books = api.active();
    const next = shelf(books);
    const held = new Set(api.getBag().map((c) => c.ref));
    const sameShelf =
      cards?.length === next.length &&
      next.every((c, i) => c.ref === cards[i].ref && held.has(c.ref) === bag.has(c.ref));
    if (sameShelf && active.length === books.length && books.every((c, i) => c.ref === active[i].ref)) return;
    cards = next;
    bag = held;
    active = books;
    collections();
    if (!get("lookup")) redraw();
  }
  function redraw() {
    const rowFocused = list.contains(document.activeElement);
    const previewY = detail.scrollTop;
    const listY = list.scrollTop;
    const ref = matches[selected]?.ref;
    search(ref);
    if (rowFocused) (list.children[selected] || input).focus();
    if (ref && ref === matches[selected]?.ref) {
      detail.scrollTop = previewY;
      list.scrollTop = listY;
    }
  }
  function show(side) {
    slot = side;
    root.hidden = false;
    input.value = scope.value = "";
    refresh();
    input.focus();
  }
  function hide() {
    ticket++;
    root.hidden = true;
    root.classList.remove("sf-detail");
    resolved = null;
    cards = null;
    matches = [];
    list.replaceChildren();
    detail.replaceChildren();
    input.value = "";
  }
  function accept() {
    const card = matches[selected];
    if (!card) return;
    const queryWords = scope.disabled ? [] : words;
    const side = sideOf(card);
    api.open(card, side >= 0 ? side : slot, (paper) => locate(paper.body, queryWords));
  }
  get("target").onchange = (event) => {
    api.cancelRead();
    slot = event.target.selectedIndex;
    destination();
  };
  root.onkeydown = (event) => {
    if (event.isComposing) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
      event.preventDefault();
      event.stopPropagation();
      root.classList.remove("sf-detail");
      input.focus();
      input.select();
      return;
    }
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    api.close();
  };
  function enter() {
    if (!matches.length) get("lookup")?.click();
    else if (!detail.getClientRects().length) inspect(selected);
    else accept();
  }
  input.onkeydown = list.onkeydown = (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter" && event.target !== get("lookup")) {
      event.preventDefault();
      enter();
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      api.cancelRead();
      choose(selected + (event.key === "ArrowUp" ? -1 : 1), true);
      if (event.target !== input) list.children[selected]?.focus();
    }
  };
  get("back").onclick = () => {
    api.cancelRead();
    root.classList.remove("sf-detail");
    list.children[selected]?.focus();
  };
  get("close").onclick = api.close;
  input.oninput = scope.onchange = () => {
    api.cancelRead();
    search();
  };
  open.onclick = accept;
  hide();
  return { show, hide, refresh };
}
