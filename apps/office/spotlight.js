import "./spotlight.css";
import { archive, catalog, results } from "./spotlight-catalog.js";
import { button, el, emblem, excerpt, highlight, icon, plate } from "./spotlight-plates.js";

const scopes = ["All", "People", "Campus", "Papers", "History", "Bag"];
const pageSize = 60;
const searching = "Searching history…";
const help = {
  All: "Search people, places, papers or a reference",
  People: "Find a person or desk number",
  Campus: "Find a room, a riverside stop or something to do",
  Papers: "Search the shelves and shared tables",
  History: "Find a phrase or paste a reference",
  Bag: "Search what you’re carrying",
};
function frame(root) {
  root.setAttribute("aria-label", "Search Office");
  root.innerHTML = `<header><input type="text" maxlength="512" autocomplete="off" spellcheck="false" autocapitalize="off" autofocus
    aria-label="Search Office" role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls="sp-choices">
    <button class="sp-close" type="button" aria-label="Close search" title="Close search · Escape">×</button></header>
    <nav aria-label="Search in"></nav>
    <div class="sp-columns"><div class="sp-list" id="sp-choices" role="listbox" aria-label="Matches"></div>
    <section class="sp-preview" aria-label="Preview" tabindex="0"></section></div>
    <footer><span class="sp-count" role="status"></span><span class="sp-guide">↑ ↓　Preview</span><div class="sp-actions"></div></footer>`;
  const $ = (q) => root.querySelector(q);
  $("header").prepend(icon("search"));
  return {
    root,
    input: $("input"),
    tabs: $("nav"),
    list: $(".sp-list"),
    preview: $(".sp-preview"),
    count: $(".sp-count"),
    actions: $(".sp-actions"),
    close: $(".sp-close"),
  };
}
function restoreFocus() {
  const origin = document.activeElement;
  const editing = origin?.matches("input,textarea");
  const start = editing ? origin.selectionStart : null;
  const end = editing ? origin.selectionEnd : null;
  const direction = editing ? origin.selectionDirection : null;
  return () => {
    if (!origin?.isConnected) return;
    origin.focus({ preventScroll: true });
    if (start !== null) origin.setSelectionRange(start, end, direction);
  };
}
function copyReference(node, button) {
  const range = document.createRange();
  range.selectNodeContents(node);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  // Office runs in an opaque frame; async clipboard access isn't assumed.
  if (document.execCommand("copy")) {
    button.textContent = "Copied";
    selection.removeAllRanges();
  } else {
    node.scrollIntoView({ block: "nearest" });
    button.textContent = "Press ⌘C / Ctrl+C";
  }
}
// Keep the room identity for nearby links, but put a precise waypoint
// at the public face of a fixture when the survey provides one.
function directions({ point, approach }, api) {
  if (!approach) return { go: () => api.jump(point.id), route: () => api.route(point.id) };
  return { go: () => api.jumpTo(approach), route: () => api.routeTo(approach) };
}
function commands(row, api, leave) {
  const act = (label, run) => button(label, () => leave(row, run));
  if (row.point) {
    const { go, route } = directions(row, api);
    return [row.kind ? act("Open", () => api.explore(row.kind)) : act("Go there", go), act("Set waypoint", route)];
  }
  if (row.id) return [act("Meet", () => api.meet(row.id)), act("Visit desk", () => api.visit(row.id))];
  return [act("Read", () => api.openCard(row.card))];
}
function sourceTools(row, api, ui, leave) {
  if (!row.card || row.card.local) return;
  const tools = el("div", "source");
  const copy = button("Copy reference", () => copyReference(ui.preview.querySelector("code"), copy));
  tools.append(copy);
  if (window.applePi?.open) tools.append(button("Open source ↗", () => leave(row, () => window.applePi.open(row.key))));
  if (/^task:\d+$/.test(row.key))
    tools.append(button("Project board", () => leave(row, () => api.project(Number(row.key.slice(5))))));
  if (row.id && row.desk >= 0) tools.append(button("Set waypoint", () => leave(row, () => api.route(null, row.id))));
  ui.preview.append(tools);
}
function actionBar(ui, buttons) {
  const [primary, secondary] = buttons;
  primary.className = "sp-primary";
  primary.append(el("kbd", null, "↵"));
  secondary.append(el("kbd", null, "⇧↵"));
  ui.actions.replaceChildren(...buttons.reverse());
}
function result(row, index, api, query, choose) {
  const option = el("div", "row");
  option.setAttribute("role", "option");
  option.id = `sp-option-${index}`;
  option.setAttribute("aria-selected", "false");
  const label = el("span", "name");
  highlight(label, excerpt(row.title, query, 120), query);
  const note = row.id ? row.subtitle : [row.label, row.subtitle].filter(Boolean).join(" · ");
  option.append(emblem(row, api), label, el("span", "detail", note));
  option.onmousedown = (e) => e.preventDefault();
  option.onclick = () => choose(index);
  option.ondblclick = () => choose(index, true);
  return option;
}
function status(query, scope) {
  if (!["History", "All"].includes(scope)) return "";
  if (query.length < 2) return scope === "All" ? "" : "Type two or more characters";
  if (query.length > 160) return "History: 160 characters max";
  return window.applePi?.sql ? searching : "History offline";
}
function empty(scope, query, info) {
  if (scope === "History" && !query)
    return "Search recent messages, replies, tasks, decisions, observations and ideas. Paste a reference such as task:24 to look further back.";
  if (scope === "Bag" && !query) return "Your bag is empty. Select a paper and choose Carry.";
  if (info) return info;
  return scope === "History"
    ? "No recent matches. Try a shorter phrase or a reference."
    : "No matches. Try fewer words or another collection.";
}
function activate(ui, event) {
  event.preventDefault();
  if (!event.repeat) ui.actions.children[ui.actions.children.length - (event.shiftKey ? 2 : 1)]?.click();
}
function keyboard(ui, move, close) {
  ui.root.oncancel = (e) => {
    e.preventDefault();
    close();
  };
  ui.close.onclick = close;
  ui.root.onkeydown = (e) => {
    e.stopPropagation();
    if (e.isComposing || e.defaultPrevented) return;
    if (e.key === "Escape") {
      e.preventDefault();
      return close();
    }
    if (e.target !== ui.input || e.ctrlKey || e.metaKey || e.altKey) return;
    const shift = { ArrowUp: -1, ArrowDown: 1, PageDown: 6, PageUp: -6 }[e.key];
    if (shift) {
      e.preventDefault();
      move(shift);
    }
    if (e.key === "Enter") activate(ui, e);
  };
  let backdrop = false;
  ui.root.onpointerdown = (e) => {
    backdrop = e.target === ui.root;
  };
  ui.root.onclick = (e) => {
    if (backdrop && e.target === ui.root) close();
  };
}
export function spotlight(dialog, api) {
  const ui = frame(dialog),
    { input, preview, list } = ui;
  let data, scope, query, info, total, origin;
  let rows = [],
    trail = [],
    recent = [];
  let index = -1;
  const history = archive((matches, error) => {
    const keys = new Set(rows.map((row) => row.key));
    info = error || "";
    append(matches.filter((r) => !keys.has(r.key)));
  });
  const focus = () => input.focus({ preventScroll: true });
  const held = (key) => api.getBag().some((c) => c.ref === key);
  function close() {
    history();
    dialog.close();
    origin?.();
    origin = data = null;
    rows = trail = [];
    list.replaceChildren();
    preview.replaceChildren();
    ui.actions.replaceChildren();
    input.value = "";
  }
  function leave(row, run) {
    recent = [row.key, ...recent.filter((k) => k !== row.key)].slice(0, 4);
    close();
    run();
  }
  function carry(row) {
    api.carry(row.card);
    if (scope === "Bag") {
      const prior = index;
      data = catalog(api);
      refresh();
      if (rows.length) select(Math.min(prior, rows.length - 1));
    } else paint(row);
    focus();
  }
  function paint(row) {
    preview.replaceChildren();
    if (trail.length)
      preview.append(
        button(
          "‹ Back",
          () => {
            paint(trail.pop());
            focus();
          },
          "back",
        ),
      );
    preview.append(
      plate(row, data, api, query, (next) => {
        trail.push(row);
        paint(next);
        focus();
      }),
    );
    sourceTools(row, api, ui, leave);
    const buttons = commands(row, api, leave);
    if (row.card) buttons.push(button(held(row.key) ? "Put away" : "Carry", () => carry(row)));
    actionBar(ui, buttons);
    preview.scrollTop = 0;
  }
  function select(at, open = false) {
    if (!rows[at]) return;
    list.querySelector('[aria-selected="true"]')?.setAttribute("aria-selected", "false");
    index = at;
    const item = list.querySelector(`#sp-option-${at}`);
    item.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", item.id);
    item.scrollIntoView({ block: "nearest" });
    trail = [];
    paint(rows[index]);
    if (open) ui.actions.lastElementChild.click();
  }
  function append(additions) {
    list.querySelector(".sp-empty")?.remove();
    const fragment = document.createDocumentFragment();
    for (const row of additions) {
      if (rows.at(-1)?.section !== row.section) {
        const group = el("div", "group", row.section);
        group.setAttribute("role", "presentation");
        fragment.append(group);
      }
      fragment.append(result(row, rows.length, api, query, select));
      rows.push(row);
    }
    list.append(fragment);
    if (!rows.length) list.append(el("div", "empty", empty(scope, query, info)));
    else if (index < 0) select(0);
    const count =
      total > pageSize
        ? `First ${pageSize} of ${total} local`
        : `${rows.length} ${rows.length === 1 ? "match" : "matches"}`;
    ui.count.textContent = info || count;
    ui.count.title = ui.count.textContent;
  }
  function refresh() {
    if (!dialog.open) return;
    query = input.value.trim();
    info = status(query, scope);
    index = -1;
    rows = [];
    input.removeAttribute("aria-activedescendant");
    preview.replaceChildren();
    list.replaceChildren();
    list.scrollTop = 0;
    ui.actions.replaceChildren();
    const local = results(data, scope, query, recent);
    total = local.length;
    append(local.slice(0, pageSize));
    history(info === searching ? query : null);
  }
  function filter(next) {
    scope = next;
    for (const tab of ui.tabs.children) tab.setAttribute("aria-pressed", String(tab.textContent === next));
    input.placeholder = help[next];
    if (scope === "Bag") data = catalog(api);
    refresh();
    focus();
  }
  for (const name of scopes) ui.tabs.append(button(name, () => filter(name)));
  input.oninput = (e) => {
    if (!e.isComposing) refresh();
  };
  input.oncompositionend = refresh;
  keyboard(ui, (delta) => select(Math.max(0, Math.min(rows.length - 1, index + delta))), close);
  return () => {
    if (dialog.open) return focus();
    origin = restoreFocus();
    data = catalog(api);
    dialog.showModal();
    filter("All");
  };
}
