import { el, button } from "./panes.js";
import { captureQuote } from "./marginalia.js";
import { miniature } from "./directory-art.js";
import { openable } from "./sources-library.js";
import { evidence } from "./encounter-data.js";

const date = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
const sections = { papers: "Work", people: "People", tools: "Tools" };
const stamp = (at) => (at && Number.isFinite(Date.parse(at)) ? date.format(new Date(at)) : "");

export function source(label, ref, cls) {
  if (!window.applePi?.open || !openable(ref)) return el("span", cls, label);
  const link = button(
    `${label} ↗`,
    async () => {
      try {
        await window.applePi.open(ref);
      } catch {
        link.textContent = `${label} · unavailable`;
      }
    },
    cls,
  );
  link.title = `Open ${ref} in Apple Pi`;
  return link;
}
export function carry(api, card, label) {
  const b = button(
    "",
    () => {
      api.carry(card);
      update();
    },
    "en-take",
  );
  function update() {
    const held = api.getBag().some((c) => c.ref === card.ref);
    b.textContent = held ? "✓ In bag" : label;
    b.title = held ? "Put away this card" : "Carry this card in your private bag";
    b.setAttribute("aria-pressed", String(held));
  }
  update();
  return b;
}
function cardFor(row, person) {
  return {
    ref: row.ref,
    kind: row.collection,
    title: row.title,
    subtitle: [row.kind, stamp(row.at), row.excerpt && "Excerpt"].filter(Boolean).join(" · "),
    body: row.body,
    agents: [person.id],
    refs: row.refs,
  };
}
function related(ctx, row, actions) {
  const { api, write, meet } = ctx;
  const person = api.getPeople().get(row.peer);
  if (row.retired || !person || row.name !== person.name) {
    actions.append(el("small", "", row.retired ? "Retired" : "Directory changed · visit again"));
    return;
  }
  const card = api.find(`agent:${row.peer}`);
  if (card) {
    actions.append(carry(api, card, "+ Card"));
    if (write) actions.append(button("Discuss", () => write(card), "en-simple"));
  }
  const b = button(`Meet ${row.name} →`, () => meet(row.peer), "en-primary");
  b.title = `Meet ${row.name}`;
  actions.append(b);
}
function tools(ctx, row) {
  const { api, person, write } = ctx;
  const actions = el("footer", "en-tools");
  if (row.peer) related(ctx, row, actions);
  else if (row.group !== "Tools") {
    const card = cardFor(row, person);
    const board = button("Whiteboard", () => api.layOut([card]), "en-simple");
    board.title = "Place a copy on the whiteboard as a draft";
    actions.append(carry(api, card, "+ Carry"), board);
    if (write) actions.append(button("Discuss", () => write(row), "en-primary"));
  }
  return actions;
}
function contact(leaf, row, api) {
  const header = el("header", "en-person");
  header.append(peerMark(row, api), el("h3", "", row.name));
  leaf.append(header);
  for (const tie of row.connections) {
    const entry = el("div", "en-tie");
    entry.append(el("strong", "", tie.kind), el("time", "", stamp(tie.at)), source(tie.ref, tie.ref, "en-source"));
    leaf.append(entry);
  }
  leaf.append(el("small", "", "Recent connections · mail dates show when a message was sent."));
  return leaf;
}
function sheet(row, ctx) {
  const leaf = el("article", "en-leaf");
  leaf.tabIndex = 0;
  if (row.peer) return contact(leaf, row, ctx.api);
  const line = el("header", "en-row");
  line.append(
    source(row.group === "Tools" ? "Recorded tool result" : `${row.group} · ${row.kind}`, row.ref, "en-kind"),
    el("time", "", stamp(row.at)),
  );
  leaf.append(line);
  const untitled = ["observations", "work"].includes(row.collection);
  if (!untitled) leaf.append(el("h3", "", row.title));
  if (row.body && row.group !== "Tools") leaf.append(el("p", untitled ? "en-prose" : "", row.body));
  if (row.excerpt) leaf.append(el("small", "", "Excerpt · open the source for more"));
  const links = el("div", "en-links");
  links.append(source(row.ref, row.ref, "en-source"));
  if (row.refs.length) links.append(el("small", "", "References"));
  for (const ref of row.refs) links.append(source(ref, ref, "en-source"));
  leaf.append(links);
  return leaf;
}
function peerMark(row, api) {
  const mark = miniature({ id: row.peer, style: api.getStyle(row.peer) }, 42);
  mark.className = "en-mark";
  return mark;
}
function contents(rows, ctx, go, note) {
  const list = el("div", "en-list");
  rows.forEach((row, i) => {
    const b = button("", () => go(i));
    const detail = el("span", "en-detail");
    detail.append(el("small", "", `${row.kind} · ${stamp(row.at)}`), el("span", "", row.title));
    b.append(row.peer ? peerMark(row, ctx.api) : el("i", "", String(i + 1).padStart(2, "0")), detail, "›");
    list.append(b);
  });
  if (!rows.length) list.append(el("p", "", "No entries in this section."));
  if (note) list.append(el("small", "", note));
  return list;
}
function pages(current, count, go) {
  const nav = el("nav", "en-turn");
  const index = button(current < 0 ? "At this visit" : "Index", () => go(-1));
  index.disabled = current < 0;
  const prev = button("←", () => go(current - 1, ".en-prev"), "en-prev");
  const next = button("→", () => go(current + 1, ".en-next"), "en-next");
  prev.title = "Previous page · ←";
  next.title = "Next page · →";
  prev.setAttribute("aria-label", "Previous page");
  next.setAttribute("aria-label", "Next page");
  prev.disabled = current <= 0;
  next.disabled = current + 1 >= count;
  const number = el("span", "", current < 0 ? `${count} total` : `${current + 1} / ${count}`);
  number.setAttribute("role", "status");
  nav.append(index, prev, number, next);
  return nav;
}
// Only literal authored text is quotable. Task summaries, connection
// metadata and the navigation links are not anyone's words.
function quotation(pane, row, ctx) {
  if (!ctx.write || row?.group !== "Authored" || !row.body) return;
  const body = pane.querySelector(".en-leaf p");
  const action = pane.querySelector(".en-tools .en-primary");
  const hint = "Select a passage to quote it in a letter";
  body.title = hint;
  action.title = hint;
  const cue = el("small", "en-cue", "Select text to quote");
  action.before(cue);
  action.onmousedown = (e) => e.preventDefault();
  return () => {
    const hit = captureQuote(body, row.body);
    cue.textContent = hit ? "Add passage to letter" : "Select text to quote";
    action.textContent = hit ? "Quote" : "Discuss";
    action.title = hit ? `Copy the selected text and ${row.ref} to your letter` : hint;
    action.onclick = () => {
      if (hit) window.getSelection().removeAllRanges();
      ctx.write(row, hit?.quote);
    };
  };
}
function reader(view, data, ctx) {
  const { api, saved } = ctx;
  const tabs = el("nav", "en-tabs");
  const pane = el("div", "en-pane");
  const choices = new Map();
  let updateQuote;
  document.addEventListener("selectionchange", () => updateQuote?.(), { signal: ctx.signal });
  function select(key) {
    saved.section = key;
    const rows = data[key];
    const ref = saved.place[key];
    const i =
      ref === undefined && key === "papers" && rows.length ? 0 : rows.findIndex((r) => (r.peer || r.ref) === ref);
    for (const [name, b] of choices) b.setAttribute("aria-pressed", String(key === name));
    function go(n, focus) {
      const row = rows[n];
      if (focus !== false) saved.place[key] = row ? row.peer || row.ref : null;
      const controls = pages(n, rows.length, go);
      if (row) pane.replaceChildren(controls, sheet(row, ctx), tools(ctx, row));
      else pane.replaceChildren(controls, contents(rows, ctx, go, data.note));
      updateQuote = quotation(pane, row, ctx);
      if (focus === false || view.hidden) return;
      api.sound("paper");
      const target = focus && pane.querySelector(`${focus}:enabled`);
      (target || pane.querySelector("article, .en-list button") || choices.get(key)).focus({ preventScroll: true });
    }
    go(i, false);
  }
  for (const [key, name] of Object.entries(sections)) {
    const tab = button(name, () => {
      api.sound("paper");
      select(key);
    });
    tab.append(el("span", "", String(data[key].length)));
    choices.set(key, tab);
    tabs.append(tab);
  }
  view.replaceChildren(tabs, pane);
  select(
    data[saved.section]?.length ? saved.section : Object.keys(sections).find((key) => data[key].length) || "papers",
  );
  view.onkeydown = (event) => {
    if (event.metaKey || event.altKey || event.ctrlKey || event.shiftKey || event.defaultPrevented) return;
    const target = { ArrowLeft: ".en-prev", ArrowRight: ".en-next" }[event.key];
    if (!target) return;
    event.preventDefault();
    pane.querySelector(target).click();
  };
}
export async function journal(view, ctx) {
  if (!window.applePi?.sql) {
    view.textContent = "Outside Apple Pi · no live work records.";
    return;
  }
  if (view.contains(document.activeElement)) view.closest("#encounter").querySelector(".en-close").focus();
  view.textContent = "Gathering recent work…";
  let data;
  try {
    data = await evidence(ctx.person.id);
  } catch {
    view.replaceChildren(
      el("p", "", "Work records unavailable."),
      button("Try again", () => journal(view, ctx), "en-simple"),
    );
    return;
  }
  if (view.isConnected && !ctx.signal.aborted) reader(view, data, ctx);
}
