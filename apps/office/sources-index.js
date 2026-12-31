import { el, button } from "./panes.js";
import { catalogue, collection, links, readable, openable } from "./sources-library.js";
import { openOriginal, tool } from "./sources-paper.js";

function book(card, select, active) {
  const b = button("", () => select(card), "so-book");
  b.title = card.title + " · " + card.ref;
  const name = el("strong", "", card.title),
    label = el("span", "", collection(card));
  b.append(label, name, el("small", "", card.subtitle || card.ref));
  if (active) b.setAttribute("aria-current", "true");
  return b;
}
function record(card, active, ctx) {
  const node = book(card, ctx.pick, active);
  return { node, haystack: [card.ref, card.title, card.body, collection(card), card.subtitle].join(" ").toLowerCase() };
}
function previous(state, go, compare) {
  return state.trail
    .map((pair, index) => {
      const [a, b] = pair.map((d) => d.card);
      const node = book(a, () => (compare ? compare(a) : go(index)), state.index === index);
      node.firstChild.textContent = `${String(index + 1).padStart(2, "0")} · ${b ? "Pair" : collection(a)}`;
      if (b) node.lastChild.textContent = `+ ${b.title}`;
      return {
        node,
        haystack: pair
          .map((d) => d.card.title + " " + d.card.ref)
          .join(" ")
          .toLowerCase(),
      };
    })
    .reverse();
}
function reference(edge, card, ctx) {
  const { ref, label, note, stamp } = edge;
  const row = el("div", "so-edge"),
    line = el("div", "so-strip");
  row.append(el("strong", "", label));
  if (card) row.append(el("b", "", card.title));
  row.append(el("code", "", ref));
  if (note) row.append(el("div", "so-sub", note));
  if (stamp) row.append(el("div", "so-sub", new Date(stamp).toLocaleString()));
  if (card || readable(ref)) {
    const follow = (compare) => (card ? ctx.follow(card, compare) : ctx.load(ref, compare));
    line.append(
      button(card ? "Read" : ref.startsWith("file:") ? "Read file" : "Read record", () => follow(false)),
      button("Compare", () => follow(true)),
    );
  }
  if (openable(ref)) line.append(openOriginal(ref, ctx.notify));
  row.append(line);
  return { node: row, haystack: [ref, label, note, card?.title].join(" ").toLowerCase() };
}
function suggestions(api, a, state, view, ctx, other) {
  const { bag, mine, cards } = catalogue(api, a.id);
  const current = state.trail[state.index] ?? [];
  const set = { all: [...cards.values()], bag, mine };
  if (view === "recent") return previous(state, ctx.go, other ? ctx.pick : null);
  return set[view].map((card) =>
    record(
      card,
      current.some((d) => d.card.ref === card.ref),
      ctx,
    ),
  );
}
const noMatch = {
  all: "No papers loaded. Carry one or open a conversation in Sources.",
  bag: "Carry any paper to keep it here.",
  mine: "No recent papers on this desk.",
  recent: "No reading history at this desk yet.",
  links: "No citations, links or adjacent editions found.",
};
export function library(api, a, state, ctx) {
  const node = el("aside", "so-index"),
    header = el("div", "so-indexhead"),
    heading = el("strong", "");
  const close = tool("×", "Dismiss library", ctx.dismiss, "so-close");
  close.setAttribute("aria-label", "Dismiss library");
  header.append(heading, close);
  const filter = el("div", "so-filter"),
    search = el("input", ""),
    scope = el("select", "");
  search.type = "search";
  search.placeholder = "Search or paste a reference";
  search.setAttribute("aria-label", "Search sources");
  scope.setAttribute("aria-label", "Source collection");
  const count = el("div", "so-summary"),
    list = el("div", "so-books");
  const reload = tool("↻", "Refresh collection", refresh);
  reload.setAttribute("aria-label", "Refresh collection");
  const tabs = el("div", "so-tabs");
  tabs.append(scope, reload);
  filter.append(tabs, search);
  node.append(header, filter, count, list);
  let side = 0,
    view = "all",
    other = false,
    generation = 0,
    rows = [];
  function options() {
    scope.replaceChildren();
    const labels = { all: "Office papers", bag: `Carried · ${api.getBag().length}`, mine: a.name, recent: "History" };
    if (view === "links") labels.links = "Linked evidence";
    for (const [key, title] of Object.entries(labels)) scope.add(new Option(title, key));
    scope.value = view;
  }
  function display() {
    const pattern = search.value.trim().toLowerCase().split(/\s+/);
    const matches = rows.filter((row) => pattern.every((term) => row.haystack.includes(term)));
    list.replaceChildren(...matches.map((row) => row.node));
    list.scrollTop = 0;
    const ref = search.value.trim();
    if (ref.length <= 2048 && readable(ref) && view !== "links") {
      const action = ref.startsWith("file:") ? "Read this file" : "Read this record";
      list.prepend(tool(action, ref, () => ctx.load(ref, other), "so-lookup"));
    }
    count.textContent =
      view === "links"
        ? `${matches.length} ${matches.length === 1 ? "result" : "results"} · up to 32 per group`
        : `${matches.length} of ${rows.length}`;
    if (!list.childElementCount) list.append(el("p", "so-help", rows.length ? "No matches" : noMatch[view]));
  }
  async function evidence(token) {
    const card = state.trail[state.index][side].card;
    list.replaceChildren();
    count.textContent = "Looking up evidence…";
    try {
      const edges = await links(card.ref);
      if (token !== generation) return;
      const { cards } = catalogue(api, a.id);
      rows = edges.map((e) => reference(e, cards.get(e.ref), ctx));
      display();
    } catch {
      if (token !== generation) return;
      count.textContent = "Evidence unavailable";
      list.append(button("Try Again", refresh, "so-retry"));
    }
  }
  function refresh() {
    ctx.cancelRead();
    const token = ++generation;
    heading.textContent =
      view === "links" ? "Links · " + state.trail[state.index][side].card.title : other ? "Compare with…" : "Library";
    heading.title = heading.textContent;
    options();
    rows = [];
    if (view === "links") return void evidence(token);
    rows = suggestions(api, a, state, view, ctx, other);
    display();
  }
  scope.onchange = () => {
    view = scope.value;
    search.value = "";
    refresh();
  };
  search.oninput = () => {
    ctx.cancelRead();
    display();
  };
  search.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) list.querySelector(".so-book")?.click();
  };
  return {
    node,
    show(mode = "all", index = 0, pair = false) {
      side = index;
      view = mode;
      other = pair;
      search.value = "";
      refresh();
    },
    focus() {
      search.focus({ preventScroll: true });
    },
    refresh,
    cancel() {
      generation++;
    },
  };
}
