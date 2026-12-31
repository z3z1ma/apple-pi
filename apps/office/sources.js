import "./sources.css";
import { button, el } from "./panes.js";
import { catalogue, readSource } from "./sources-library.js";
import { library } from "./sources-index.js";
import { page, changes, tool } from "./sources-paper.js";

// Reading positions and unfinished clippings belong only to this instance of
// Office. Never include text, annotations, or the trail in the shared layout.
const differences = new WeakMap(),
  desks = new Map(),
  mounted = new Map();
function session(id) {
  const state = desks.get(id) ?? { trail: [], index: -1, clips: [], note: "", size: 16 };
  desks.set(id, state);
  return state;
}
export function revealSource(a, api, card) {
  api.open("sources");
  mounted.get(api.space)?.(card);
}
export function revealPair(a, api, left, right) {
  api.open("sources");
  mounted.get(api.space)?.(left, right);
}
// Keep the reading location on the visit, never on the source card that
// can be carried, quoted or shared. No review comment crosses this boundary.
export function revealEvidence(api, card, startLine, endLine, links) {
  api.open("sources");
  mounted.get(api.space)?.(card, null, { startLine, endLine }, links);
}
function spot(card) {
  return { card, plain: card.markdown === false };
}
function setSize(main, state, n) {
  state.size = Math.max(13, Math.min(23, n));
  main.style.setProperty("--so-size", `${state.size}px`);
}
function group(...nodes) {
  const row = el("div", "so-group");
  row.append(...nodes);
  return row;
}
function navButton(label, action, char) {
  const b = tool(char, label, action);
  b.setAttribute("aria-label", label);
  return b;
}
function toolbar(main, state, ctx) {
  const bar = el("div", "so-bar");
  const prev = navButton("Back", () => ctx.go(state.index - 1), "◀"),
    next = navButton("Forward", () => ctx.go(state.index + 1), "▶");
  const books = tool("Library", "Browse carried papers, recent records and history", ctx.browse, "so-books-btn");
  const compare = tool("Compare", "Choose a second document", ctx.compare);
  const diff = tool("Changes", "Compare source text and step through differences", ctx.diff);
  const smaller = navButton("Smaller text", () => setSize(main, state, state.size - 1), "A−");
  const bigger = navButton("Larger text", () => setSize(main, state, state.size + 1), "A+");
  const type = group(smaller, bigger);
  type.classList.add("so-type");
  const clips = tool("", "Review quotations and add a note", ctx.review, "so-clips");
  bar.append(group(prev, next), group(books), group(compare, diff), type, clips);
  return {
    bar,
    clips,
    books,
    update(pages, open, difference) {
      prev.disabled = state.index <= 0;
      next.disabled = state.index >= state.trail.length - 1;
      books.setAttribute("aria-pressed", String(open));
      compare.disabled = !pages.length;
      compare.textContent = pages.length === 2 ? "Replace B" : "Compare";
      diff.hidden = pages.length !== 2;
      diff.setAttribute("aria-pressed", String(difference));
      clips.textContent = `Clips · ${state.clips.length}`;
      clips.classList.toggle("so-filled", !!state.clips.length);
    },
  };
}
function clipping(note, index, ctx) {
  const row = el("div", "so-clipping");
  const card = note.card;
  const name = button(card.title, () => ctx.jump(note), "so-jump");
  name.title = "Return to passage";
  const remove = tool("Remove", "Remove this passage", () => ctx.remove(index));
  row.append(name, remove, el("code", "", card.ref), el("blockquote", "", note.quote));
  return row;
}
function editor(a, state, ctx) {
  const sheet = el("section", "so-review private-surface");
  const body = el("div", "so-form"),
    actions = el("div", "so-actions"),
    error = el("div", "so-error");
  error.role = "alert";
  const title = el("strong", "", "Clippings");
  const field = el("textarea", "");
  field.maxLength = 1000;
  field.placeholder = "Add a note about these passages…";
  field.setAttribute("aria-label", "Reading note");
  field.value = state.note;
  field.oninput = () => {
    state.note = field.value;
  };
  const add = button(
    "Add to Chat",
    async () => {
      const [one, two] = state.clips;
      const other = two && { card: two.card, text: two.quote };
      add.disabled = true;
      try {
        await ctx.api.quote(one.card, one.quote, state.note, other);
        state.clips = [];
        field.value = state.note = "";
        ctx.done();
      } catch (err) {
        error.textContent = err.message;
      } finally {
        add.disabled = false;
      }
    },
    "so-blue",
  );
  const head = el("div", "so-caption");
  const hide = button("Back to reading", ctx.close);
  head.append(title, hide);
  const extra = button("Pair another passage", ctx.close);
  actions.append(extra, add);
  sheet.append(head, body, error, actions);
  function remove(i) {
    state.clips.splice(i, 1);
    ctx.sync();
    show();
  }
  function show() {
    error.textContent = "";
    add.hidden = !state.clips.length;
    extra.hidden = state.clips.length !== 1;
    actions.hidden = !state.clips.length;
    body.replaceChildren();
    for (const [i, entry] of state.clips.entries()) body.append(clipping(entry, i, { remove, jump: ctx.jump }));
    if (!state.clips.length)
      body.append(
        el(
          "p",
          "so-help",
          "Select text in a document and choose Quote. You can pair two passages, even from different papers.",
        ),
      );
    if (state.clips.length || state.note)
      body.append(
        field,
        el("p", "so-help", `Add to ${a.name}’s editable draft, including source references. Nothing is sent.`),
      );
    sheet.hidden = false;
    body.scrollTop = 0;
    hide.focus({ preventScroll: true });
  }
  sheet.hidden = true;
  return { sheet, show };
}
function quoteBar(pages, state, add) {
  const bar = el("div", "so-foot"),
    text = el("div", "so-message"),
    action = button("Quote", take, "so-blue");
  const status = el("div", "so-status");
  status.role = "status";
  bar.append(text, action, status);
  let picked = null,
    timer;
  function notify(message) {
    clearTimeout(timer);
    status.textContent = message;
    if (message)
      timer = setTimeout(() => {
        status.textContent = "";
      }, 4800);
  }
  function update() {
    const count = state.clips.length;
    action.disabled = !picked?.quote || count === 2;
    action.textContent = count === 2 ? "Clips full" : "Quote";
    text.textContent = picked?.reason || hint(count, picked);
  }
  function hint(count, chosen) {
    if (count === 2) return "Review the pair in Clips.";
    if (chosen) return `${chosen.quote.length} characters · ${chosen.card.title}`;
    if (count) return "Select another passage or review Clips.";
    return "Select text to quote in Chat.";
  }
  function selection() {
    const sel = window.getSelection();
    picked = null;
    if (sel?.rangeCount === 1 && !sel.isCollapsed) {
      const range = sel.getRangeAt(0);
      for (const p of pages()) if ((picked = p.selection(range))) break;
    }
    update();
  }
  function take() {
    if (!picked?.quote || state.clips.length >= 2) return;
    state.clips.push(picked);
    window.getSelection()?.removeAllRanges();
    picked = null;
    add();
  }
  action.onmousedown = (e) => e.preventDefault();
  document.addEventListener("selectionchange", selection);
  return {
    bar,
    notify,
    clear() {
      picked = null;
      update();
    },
    stop() {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", selection);
    },
  };
}
function pairFor(current, side, card, comparison) {
  if (comparison) return [{ ...current[side] }, spot(card)];
  const next = current.map((doc) => ({ ...doc }));
  next[side] = spot(card);
  return next;
}
function blank(api, browse) {
  const box = el("div", "so-blank");
  box.innerHTML = api.icon("sources");
  box.append(el("strong", "", "No paper open"), button("Browse the library", browse));
  return box;
}
export function sources(root, a, api) {
  const state = session(api.space),
    main = el("div", "so-window"),
    panel = el("div", "so-panel"),
    leaves = el("div", "so-leaves");
  const delta = el("div", "so-delta");
  let pages = [],
    difference = false,
    side = 0,
    other = false,
    generation = 0,
    closed = false;
  const current = () => state.trail[state.index] ?? [];
  const foot = quoteBar(() => pages, state, review);
  const draft = editor(a, state, {
    api,
    sync,
    jump,
    close: closeReview,
    done() {
      closeReview();
      foot.notify("Added to the Chat draft.");
    },
  });
  const controls = toolbar(main, state, { go, browse, compare, review, diff: toggleDiff });
  const shelf = library(api, a, state, {
    go,
    cancelRead: () => {
      generation++;
      foot.notify("");
    },
    dismiss,
    pick: (card) => follow(card, other),
    follow,
    load: (ref, pair) => load(ref, side, pair),
    notify: foot.notify,
  });
  panel.append(shelf.node, leaves, draft.sheet);
  main.append(controls.bar, delta, panel, foot.bar);
  root.replaceChildren(main);
  setSize(main, state, state.size);
  const opened = () => !shelf.node.hidden;
  // Carry can change in a companion window without replacing this reader.
  // Refresh its labels when returning, never swap out text under a selection.
  let bag;
  function returnToDesk() {
    if (api.getBag() === bag) return;
    sync();
    if (opened()) shelf.refresh();
  }
  main.onpointerenter = returnToDesk;
  main.addEventListener("focusin", returnToDesk);
  function sync() {
    bag = api.getBag();
    leaves.inert = !draft.sheet.hidden;
    controls.update(pages, opened(), difference);
    for (const p of pages) {
      p.sync();
      p.mark();
    }
    foot.clear();
  }
  function closeReview() {
    draft.sheet.hidden = true;
    sync();
  }
  function review() {
    dismiss();
    draft.show();
    sync();
  }
  function dismiss() {
    generation++;
    shelf.cancel();
    shelf.node.hidden = true;
    main.classList.remove("so-library");
    sync();
  }
  function openShelf(mode, target = 0, compareMode = false) {
    generation++;
    side = target;
    other = compareMode;
    draft.sheet.hidden = true;
    shelf.node.hidden = false;
    main.classList.add("so-library");
    shelf.show(mode, side, other);
    sync();
  }
  function browse() {
    if (opened()) return dismiss();
    openShelf("all");
  }
  function compare() {
    openShelf("all", 0, true);
  }
  function jump(hit) {
    closeReview();
    let i = current().findIndex((d) => d.card === hit.card);
    if (i < 0) {
      visit([spot(hit.card)]);
      i = 0;
    }
    pages[i].jump(hit);
  }
  function follow(card, compareMode) {
    const from = side;
    visit((prev) => pairFor(prev, from, card, compareMode));
  }
  async function load(ref, from, pair = false) {
    const ticket = ++generation;
    foot.notify("Reading…");
    try {
      const card = await readSource(ref, a.id);
      if (ticket !== generation || closed) return;
      visit((prev) => pairFor(prev, from, card, pair));
    } catch (err) {
      if (ticket === generation) foot.notify(err.message);
    }
  }
  async function cite(card) {
    try {
      await api.quote(card);
      foot.notify("Citation added to Chat.");
    } catch (err) {
      foot.notify(err.message);
    }
  }
  function toggleDiff() {
    difference = !difference;
    delta.hidden = !difference;
    delta.replaceChildren();
    if (difference) {
      const pair = current();
      const cursor = differences.get(pair) ?? { step: 0 };
      differences.set(pair, cursor);
      changes(pages, delta, cursor);
    } else {
      differences.delete(current());
      for (const p of pages) p.showDiff(false);
    }
    sync();
  }
  function context(i) {
    return {
      api,
      side: i,
      pair: current().length > 1,
      clips: () => state.clips,
      review,
      notify: foot.notify,
      sync() {
        sync();
        if (opened()) shelf.refresh();
      },
      cite,
      links: () => openShelf("links", i),
      load: (ref) => load(ref, i),
      remove: () => visit((prev) => [{ ...prev[1 - i] }]),
    };
  }
  function go(index) {
    if (!state.trail[index]) return;
    visit(null, index);
  }
  function push(value) {
    const next = typeof value === "function" ? value(current()) : value;
    state.trail.splice(state.index + 1, Infinity, next);
    if (state.trail.length > 24) state.trail.shift();
    state.index = state.trail.length - 1;
  }
  function visit(value, index) {
    for (const p of pages) p.destroy();
    pages = [];
    draft.sheet.hidden = true;
    dismiss();
    foot.notify("");
    if (value) push(value);
    else state.index = index;
    difference = false;
    delta.hidden = true;
    delta.replaceChildren();
    main.classList.toggle("so-pair", current().length === 2);
    pages = current().map((doc, i) => page(doc, context(i)));
    leaves.replaceChildren(...pages.map((p) => p.frame));
    if (!pages.length) leaves.append(blank(api, browse));
    if (differences.has(current())) toggleDiff();
    for (const p of pages) p.restore();
    sync();
  }
  function reveal(card, otherCard, origin, links) {
    if (origin) {
      visit([{ card, origin, plain: true }]);
      pages[0].revealOrigin();
      if (links) openShelf("links");
      return;
    }
    visit(otherCard ? [spot(card), spot(otherCard)] : [spot(card)]);
    if (otherCard) toggleDiff();
  }
  function key(e) {
    if (e.key === "Escape" && (!draft.sheet.hidden || opened())) {
      e.stopPropagation();
      if (!draft.sheet.hidden) closeReview();
      else dismiss();
      controls.books.focus();
    }
    if (e.key.toLowerCase() === "f" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      e.stopPropagation();
      if (!opened()) openShelf("all");
      shelf.focus();
    }
  }
  main.addEventListener("keydown", key);
  mounted.set(api.space, reveal);
  const { cards } = catalogue(api, a.id);
  if (current().length) go(state.index);
  else if (cards.size) reveal(cards.values().next().value);
  else visit(null, -1);
  if (!pages.length || (state.shelf ?? (main.clientWidth >= 760 && pages.length === 1))) openShelf("all");
  return () => {
    state.shelf = opened();
    closed = true;
    generation++;
    if (mounted.get(api.space) === reveal) mounted.delete(api.space);
    shelf.cancel();
    foot.stop();
    for (const p of pages) p.destroy();
    main.remove();
  };
}
