import "./herbarium.css";
import { el } from "./panes.js";
import { germination, species, commonNames } from "./germination.js";
import { action, label, row, dialog, illustration, neighbors } from "./herbarium-folio.js";
import { single, pair } from "./herbarium-reader.js";

function index(data) {
  const cards = new Map(),
    editions = new Map(),
    terms = new Map();
  for (const c of data.cards) {
    cards.set(c.ref, c);
    if (!editions.has(c.slug)) editions.set(c.slug, []);
    editions.get(c.slug).push(c);
    terms.set(
      c,
      [c.title, c.body, c.author, c.ref, c.summary, c.change, ...c.questions, commonNames[species(c)]]
        .join(" ")
        .toLowerCase(),
    );
  }
  return { cards, editions, terms, near: neighbors(data), limited: data.limited };
}
function sections(ctx) {
  return {
    "Current ideas": (c) => c.head && !c.archived,
    "Open questions": (c) => c.head && !c.archived && c.questions.length,
    Revised: (c) => c.head && !c.archived && ctx.editions.get(c.slug).length > 1,
    Connected: (c) => c.head && !c.archived && ctx.near.get(c.ref).length,
    Archived: (c) => c.head && c.archived,
    "All editions": () => true,
  };
}
function thumbnail(ctx, c) {
  const canvas = el("canvas", "hb-thumb");
  canvas.width = 84;
  canvas.height = 100;
  canvas.setAttribute("aria-hidden", "true");
  ctx.painter.set(canvas, () => {
    if (!ctx.art.has(c.slug)) ctx.art.set(c.slug, illustration(c, 84));
    canvas.getContext("2d").drawImage(ctx.art.get(c.slug), 0, 0);
  });
  ctx.observer.observe(canvas);
  return canvas;
}
function entry(ctx, c, fn) {
  const b = action("", () => fn(c), "entry", `${c.title} · ${c.ref}`);
  b.dataset.ref = c.ref;
  const meta = [c.archived ? "Archived" : "", c.author, `r${c.revision}`].filter(Boolean).join(" · ");
  b.append(thumbnail(ctx, c), row("entry-text", el("strong", "", c.title), el("span", "", meta)));
  return b;
}
function catalogue(ctx, choose, focus, except) {
  const query = el("input", "hb-query"),
    scope = el("select", "hb-scope"),
    count = label("");
  const filters = sections(ctx);
  query.type = "search";
  query.placeholder = "Find ideas, words, authors…";
  query.setAttribute("aria-label", "Search ideas by title, author, text or plant");
  scope.setAttribute("aria-label", "Filter ideas");
  for (const name of Object.keys(filters)) scope.add(new Option(name, name));
  scope.value = except ? "All editions" : focus;
  const list = row("list");
  const panel = row("index", row("filter", scope, count), query, list);
  function update() {
    const terms = query.value.trim().toLowerCase().split(/\s+/);
    const matches = [...ctx.cards.values()].filter(
      (c) => c !== except && filters[scope.value](c) && terms.every((term) => ctx.terms.get(c).includes(term)),
    );
    for (const old of list.querySelectorAll("canvas")) ctx.observer.unobserve(old);
    list.replaceChildren(...matches.map((c) => entry(ctx, c, choose)));
    if (!matches.length) list.append(el("p", "hb-nothing", "No matches in this selection."));
    list.scrollTop = 0;
    count.textContent = String(matches.length);
    current(ctx.active);
  }
  function current(cards) {
    const refs = cards.map((c) => c.ref);
    for (const item of list.children) item.setAttribute("aria-current", String(refs.includes(item.dataset.ref)));
  }
  function reveal() {
    list.querySelector("[aria-current=true]")?.scrollIntoView({ block: "nearest" });
  }
  query.oninput = scope.onchange = update;
  query.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) list.querySelector("button")?.click();
  };
  update();
  return { panel, current, reveal, query };
}
function chooser(ctx, a) {
  const d = dialog(ctx.root, a ? "Compare with…" : "Idea index", "chooser");
  const menu = catalogue(
    ctx,
    (c) => {
      d.close();
      if (a) ctx.compare(a, c);
      else ctx.visit(c);
    },
    "Current ideas",
    a,
  );
  if (a) d.append(el("p", "hb-chosen", a.title + " · r" + a.revision));
  d.addEventListener("close", () => {
    for (const c of menu.panel.querySelectorAll("canvas")) ctx.observer.unobserve(c);
  });
  d.append(menu.panel);
  d.showModal();
  menu.query.focus();
}
function crest() {
  const brand = row("brand");
  brand.innerHTML = `<svg viewBox="0 0 68 50" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
 <path d="M3 46h62M7 46V26L21 16M61 46V26L47 16M20 46V22A14 18 0 0 1 48 22V46M7 27H61M20 22H48M34 4V0M34 4Q20 25 34 45Q48 25 34 4ZM34 44Q33 30 23 31Q24 42 34 44Q35 31 45 31Q44 42 34 44M13 27v19M55 27v19"/></svg><span>Glasshouse <i>of Ideas</i></span>`;
  return brand;
}
function keyboard(root) {
  root.onkeydown = (e) => {
    if (e.key !== "Tab" || root.querySelector("dialog[open]")) return;
    const items = [...root.querySelectorAll('button:enabled,input,select,[tabindex="0"]')].filter(
      (n) => n.getClientRects().length,
    );
    const start = items.at(e.shiftKey ? 0 : -1);
    if (e.target !== start) return;
    e.preventDefault();
    items.at(e.shiftKey ? -1 : 0).focus();
  };
}
function shell(root, api) {
  const close = action("×", api.close, "close", "Close herbarium");
  close.setAttribute("aria-label", close.title);
  const reload = action("↻", () => ctx.load(), "refresh", "Refresh ideas");
  reload.setAttribute("aria-label", reload.title);
  const back = action("← Back", () => ctx.back());
  const find = action("Index", () => chooser(ctx), "find");
  const discover = action("Discover", () => ctx.next(), "discover", "Visit another current idea");
  const bar = row("mast", crest(), back, find, discover, reload, close);
  const shelf = row("shelf"),
    book = row("book"),
    status = el("div", "hb-status");
  status.setAttribute("role", "status");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", "Glasshouse of Ideas");
  root.setAttribute("aria-modal", "true");
  keyboard(root);
  const painter = new WeakMap();
  const observer = new IntersectionObserver((items) => {
    for (const { target, isIntersecting } of items)
      if (isIntersecting) {
        observer.unobserve(target);
        if (target.isConnected) painter.get(target)?.();
      }
  });
  const ctx = {
    root,
    api,
    bar,
    find,
    backButton: back,
    reload,
    discover,
    shelf,
    book,
    observer,
    painter,
    active: [],
    art: new Map(),
    drafts: new Map(),
    notify(text) {
      status.textContent = text;
      status.hidden = !text;
    },
    mount() {
      root.replaceChildren(bar, status, row("workspace", shelf, book));
    },
    choose: (a) => chooser(ctx, a),
  };
  return ctx;
}
function scopeOf(card) {
  if (!card?.head) return "All editions";
  return card.archived ? "Archived" : "Current ideas";
}
function navigation(ctx) {
  const trail = [];
  const seen = new Set();
  let menu;
  function display(cards) {
    ctx.active = cards;
    ctx.backButton.hidden = !trail.length;
    ctx.find.disabled = false;
    for (const c of cards) seen.add(c.slug);
    const node = cards.length === 1 ? single(ctx, cards[0]) : pair(ctx, ...cards);
    ctx.book.replaceChildren(node);
    menu?.current(cards);
    menu?.reveal();
    const edition = node.querySelector(".hb-edition[aria-current=true]");
    edition?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (!ctx.root.contains(document.activeElement)) node.querySelector("article").focus({ preventScroll: true });
  }
  function move(cards) {
    if (cards.every((c, i) => ctx.active[i] === c) && cards.length === ctx.active.length) return;
    trail.push(ctx.active);
    ctx.api.sound("paper");
    display(cards);
  }
  function populate(data, ref) {
    Object.assign(ctx, index(data));
    ctx.observer.disconnect();
    ctx.art.clear();
    trail.length = 0;
    const chosen = ctx.cards.get(ref);
    const first = chosen ?? data.cards[0];
    ctx.active = first ? [first] : [];
    menu = catalogue(ctx, ctx.visit, scopeOf(first));
    ctx.shelf.replaceChildren(menu.panel);
    if (ctx.limited) ctx.shelf.append(el("small", "hb-limit", "Recent selection · up to five editions each"));
    ctx.discover.disabled = !data.cards.some((c) => c.head && !c.archived && c.slug !== first?.slug);
    ctx.find.disabled = !first;
    ctx.backButton.hidden = true;
    if (first) display([first]);
    else ctx.book.replaceChildren(empty(ctx, data.error));
    if (ref && !chosen && !data.error)
      ctx.notify("The requested edition isn’t in this selection. Showing the available index.");
  }
  function next() {
    const candidates = [...ctx.cards.values()].filter((c) => c.head && !c.archived && c.slug !== ctx.active[0].slug);
    const fresh = candidates.filter((c) => !seen.has(c.slug));
    const pool = fresh.length ? fresh : candidates;
    if (pool.length) ctx.visit(pool[Math.floor(pool.length * Math.random())]);
  }
  return {
    populate,
    next,
    visit: (c) => move([c]),
    compare: (a, b) => move([a, b]),
    back() {
      if (trail.length) display(trail.pop());
    },
  };
}
function empty(ctx, error) {
  const title = error ? "Ideas unavailable" : "No ideas here yet";
  const text = error || "When someone publishes a workspace idea, its botanical plate will appear here.";
  return row(
    "empty",
    illustration({ slug: "herbarium" }, 420),
    el("h2", "", title),
    el("p", "", text),
    action("Check again", () => ctx.load()),
  );
}
export function herbarium(root, api) {
  const ctx = shell(root, api);
  Object.assign(ctx, navigation(ctx));
  let generation = 0;
  ctx.load = async (ref = ctx.active[0]?.ref) => {
    const visit = ++generation;
    ctx.notify("Gathering ideas…");
    ctx.reload.disabled = true;
    const data = await germination();
    if (visit !== generation) return;
    ctx.reload.disabled = false;
    if (data.error && ctx.active.length && ctx.book.childElementCount) {
      ctx.notify(data.error + " Keeping the earlier selection.");
      return;
    }
    root.querySelector(".hb-chooser[open]")?.close();
    ctx.notify("");
    ctx.populate(data, ref);
  };
  return (on, ref) => {
    generation++;
    root.querySelector("dialog[open]")?.close();
    ctx.observer.disconnect();
    ctx.art.clear();
    root.replaceChildren();
    ctx.book.replaceChildren();
    ctx.shelf.replaceChildren();
    if (!on) return;
    ctx.find.disabled = ctx.discover.disabled = true;
    ctx.backButton.hidden = true;
    ctx.mount();
    ctx.load(ref);
  };
}
