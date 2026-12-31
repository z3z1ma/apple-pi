import "./theatre-source.css";
import { el, btn } from "./theatre-ui.js";
import { catalogue, toSlide } from "./theatre-source-data.js";
import { inspectSlide } from "./theatre-source-review.js";

const kinds = {
  ideas: "Idea",
  decisions: "Question",
  direction: "Direction",
  photos: "Local photo",
  observations: "Observation",
  board: "Task result",
  work: "Run",
};
const tabs = ["Bag", "Ideas", "Decisions", "Direction", "Photos", "Picked"];
const hints = {
  Bag: "Carry ideas, public decision questions or other pinned records to see them here.",
  Ideas: "No ideas on the office shelf yet.",
  Decisions: "No public decision questions here yet.",
  Direction: "No published guidance here yet.",
  Photos: "Take a picture on campus to use it in this session.",
  Picked: "Pick a card to start your sequence. Pick it again to remove it.",
};

function thumb(image) {
  const canvas = el("canvas", "th-src-thumb");
  canvas.width = 400;
  canvas.height = 225;
  const scale = Math.min(400 / image.width, 225 / image.height);
  const w = scale * image.width,
    h = scale * image.height;
  canvas.getContext("2d").drawImage(image, (400 - w) / 2, (225 - h) / 2, w, h);
  return canvas;
}
function stamp(item) {
  const version = item.ref.split("@")[1];
  const label = kinds[item.kind];
  if (item.photo) return label;
  if (item.kind === "decisions") return `${label} ${item.ref.slice(9).replace("@", " · r")}`;
  return version ? `${label} · r${version}` : `${label} ${item.ref.split(":")[1]}`;
}
function cardText(item, selection) {
  if (selection?.slide?.source) return selection.slide;
  return { title: item.title || item.ref, body: item.body?.slice(0, 500) || item.ref };
}
function card(item, toggle) {
  const choice = btn("", toggle, "th-src-card");
  choice.dataset.kind = item.kind;
  choice.dataset.key = item.ref;
  const order = el("span", "th-src-order");
  const heading = el("span", "th-src-rule", stamp(item));
  heading.append(order);
  choice.append(heading);
  if (item.photo) choice.append(thumb(item.photo.canvas));
  const title = el("strong", "th-src-title"),
    copy = el("span", "th-src-copy"),
    status = el("span", "th-src-reading");
  choice.append(title, copy, status);
  copy.hidden = !!item.photo;
  choice.title = item.photo ? item.title : item.ref;
  function render(selection, index, full) {
    choice.setAttribute("aria-pressed", String(!!selection));
    choice.disabled = full && !selection;
    order.textContent = selection ? String(index + 1) : "+";
    const content = cardText(item, selection);
    title.textContent = content.title;
    copy.textContent = content.body;
    status.hidden = !selection || !!selection.slide;
    if (!status.hidden) status.textContent = selection.failed ? "Unavailable · remove" : "Reading source…";
  }
  return { choice, render };
}

function toolbar() {
  const bar = el("div", "th-src-bar");
  const search = el("input", "th-src-search");
  search.type = "search";
  search.setAttribute("aria-label", "Search this collection");
  const categories = el("div", "th-src-tabs");
  bar.append(categories, search);
  return { bar, categories, search };
}
function countLabel(n) {
  return n === 1 ? "1 slide" : `${n} slides`;
}
function summary(ctx, selected) {
  if (!ctx.remaining) return "This talk already has 80 slides.";
  if (selected.some((item) => item.failed)) return "Source unavailable. Remove the marked card in Picked to continue.";
  if (selected.some((item) => !item.slide)) return "Reading exact editions…";
  if (selected.length >= ctx.remaining) return "Sequence full. Deselect a card to make room.";
  if (ctx.active === "Picked") return "Slide text in order. Select a card to remove it. Photos stay private.";
  if (ctx.active === "Photos") return "Photos stay in this session. Only captions you write can be published.";
  if (ctx.active === "Decisions") return "The question at this revision, not the answer or outcome.";
  if (ctx.active === "Bag") return "Pinned excerpts only. Messages and local notes stay out.";
  return "One slide per pick, in order. Long text is excerpted; the source stays linked.";
}
function matches(ctx, name) {
  if (name === "Picked") return [...ctx.picked.values()].map((v) => v.item);
  if (name === "Bag") return ctx.items.filter((item) => ctx.held.has(item.ref));
  return ctx.items.filter((item) => item.kind === name.toLowerCase());
}
function visible(ctx) {
  const query = ctx.search.value.trim().toLowerCase();
  const items = matches(ctx, ctx.active);
  if (!query) return items;
  return items.filter((item) => {
    const { title, body } = ctx.active === "Picked" ? cardText(item, ctx.picked.get(item.ref)) : item;
    return `${title} ${body} ${item.ref}`.toLowerCase().includes(query);
  });
}
function empty(ctx) {
  if ((ctx.active === "Decisions" || ctx.active === "Bag") && ctx.loading) return "Reading public questions…";
  if (ctx.active === "Decisions" && ctx.failed) return "Questions unavailable. Reopen the library to try again.";
  return ctx.search.value.trim() ? "No matches here. Try another word." : hints[ctx.active];
}
// A read can finish between pointerdown and click on a different card.
// Keep the buttons themselves in place while the order marks change.
function showCards(ctx, order) {
  const { grid, picked } = ctx;
  const items = visible(ctx);
  const nodes = items.map((item) => {
    if (!ctx.cards.has(item.ref))
      ctx.cards.set(
        item.ref,
        card(item, () => toggle(ctx, item)),
      );
    const view = ctx.cards.get(item.ref);
    view.render(picked.get(item.ref), order.indexOf(item.ref), picked.size >= ctx.remaining);
    return view.choice;
  });
  if (!nodes.length) nodes.push(el("p", "th-src-empty", empty(ctx)));
  if (grid.children.length === nodes.length && nodes.every((node, i) => node === grid.children[i])) return;
  const focus = document.activeElement;
  const before = [...grid.children].indexOf(focus);
  grid.replaceChildren(...nodes);
  if (before < 0) return;
  const next = nodes.includes(focus) ? focus : nodes[Math.min(before, nodes.length - 1)];
  (next.matches("button:enabled") ? next : ctx.search).focus({ preventScroll: true });
}
function refresh(ctx) {
  const selected = [...ctx.picked.values()];
  for (const [name, button] of ctx.tabs) {
    button.setAttribute("aria-pressed", String(name === ctx.active));
    button.textContent = `${name} ${matches(ctx, name).length}`;
  }
  ctx.note.textContent = summary(ctx, selected);
  ctx.add.textContent = selected.length ? `Add ${countLabel(selected.length)}` : "Add slides";
  ctx.add.disabled = !selected.length || selected.some((entry) => !entry.slide);
  ctx.clear.hidden = !selected.length;
  showCards(ctx, [...ctx.picked.keys()]);
}
async function toggle(ctx, item) {
  const { picked } = ctx;
  if (picked.delete(item.ref)) return refresh(ctx);
  if (picked.size >= ctx.remaining) return;
  const entry = { item };
  picked.set(item.ref, entry);
  refresh(ctx);
  try {
    entry.slide = await toSlide(item);
  } catch {
    entry.failed = true;
  }
  if (ctx.d.open && picked.get(item.ref) === entry) refresh(ctx);
}
function picker(d, api, onAccept, remaining) {
  const data = catalogue(api);
  const tools = toolbar();
  const grid = el("div", "th-src-grid"),
    foot = el("footer", "th-src-foot");
  const note = el("span", "th-src-note");
  note.setAttribute("role", "status");
  const picked = new Map();
  const clear = btn("Clear", () => {
    picked.clear();
    refresh(ctx);
  });
  const add = btn(
    "Add slides",
    () => {
      const slides = [...picked.values()].map((v) => v.slide);
      d.close();
      onAccept(slides);
    },
    "th-src-action",
  );
  foot.append(note, clear, add);
  d.append(tools.bar, grid, foot);
  const ctx = {
    ...data,
    ...tools,
    d,
    remaining,
    picked,
    grid,
    note,
    clear,
    add,
    tabs: new Map(),
    cards: new Map(),
    loading: true,
  };
  function select(name) {
    ctx.active = name;
    grid.classList.toggle("th-src-sequence", name === "Picked");
    ctx.search.value = "";
    ctx.search.placeholder = `Search ${name.toLowerCase()}`;
    refresh(ctx);
    grid.scrollTop = 0;
  }
  for (const name of tabs) {
    const button = btn(name, () => select(name), "th-src-tab");
    ctx.tabs.set(name, button);
    ctx.categories.append(button);
  }
  ctx.search.oninput = () => {
    refresh(ctx);
    grid.scrollTop = 0;
  };
  select(ctx.held.size ? "Bag" : tabs.find((name) => matches(ctx, name).length) || "Ideas");
  void includeDecisions(ctx);
}
async function includeDecisions(ctx) {
  try {
    ctx.items.push(...(await ctx.questions));
  } catch {
    ctx.failed = true;
  }
  ctx.loading = false;
  if (ctx.d.open) refresh(ctx);
}

export function createSources(root, api) {
  let active;
  function close() {
    active?.close();
    active?.remove();
    active = null;
  }
  function open(label, cls, fill) {
    close();
    const d = el("dialog", `th-src private-surface ${cls}`);
    active = d;
    d.setAttribute("aria-label", label);
    const head = el("header", "th-src-head");
    head.append(el("h2", null, label), btn("Close", close));
    d.append(head);
    d.onkeydown = (e) => e.stopPropagation();
    d.onclose = () => {
      d.remove();
      if (active === d) active = null;
    };
    root.append(d);
    fill(d);
    d.showModal();
  }
  return {
    close,
    pick: (accept, remaining = 80) => open("Collect slides", "th-src-pick", (d) => picker(d, api, accept, remaining)),
    inspect: (slide, deck) => open("Question a slide", "th-src-review", (d) => inspectSlide(d, slide, deck)),
  };
}
