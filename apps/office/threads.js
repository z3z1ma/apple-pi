import { button, el, gesture } from "./panes.js";
import { threadsMark } from "./threads-art.js";
import { inspect } from "./threads-data.js";
import { threadsWall } from "./threads-wall.js";
import { threadsReader } from "./threads-reader.js";
import { threadsCase } from "./threads-case.js";
import "./threads.css";

// History, the reader and the user's own links stay in this open copy of
// Office. Only the window geometry belongs to a saved desktop layout.
const sessions = new Map();
const mounts = new WeakMap();
export function revealThread(api, ref) {
  api.open("threads");
  mounts.get(api)?.open(ref);
}
function divider(split, state) {
  const handle = el("div", "th-divider");
  handle.role = "separator";
  handle.tabIndex = 0;
  handle.setAttribute("aria-orientation", "vertical");
  handle.setAttribute("aria-label", "Resize wall");
  handle.title = "Drag or use arrow keys to resize · Double-click to reset";
  function apply(next) {
    const w = split.clientWidth;
    if (w < 800) return;
    const clamp = (x) => Math.max(330, Math.min(w - 470, x));
    if (next !== undefined) state.width = clamp(next);
    const width = clamp(state.width ?? Math.min(465, Math.round(w * 0.35)));
    split.style.setProperty("--th-width", width + "px");
    handle.setAttribute("aria-valuenow", Math.round((100 * (w - width - 8)) / w));
  }
  gesture(handle, () => {
    const width = split.clientWidth - handle.offsetLeft - handle.offsetWidth;
    return (dx) => apply(width - dx);
  });
  handle.ondblclick = () => {
    delete state.width;
    apply();
  };
  handle.onkeydown = (e) => {
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    apply(split.clientWidth - handle.offsetLeft - handle.offsetWidth + (e.key === "ArrowLeft" ? 16 : -16));
  };
  return { handle, apply };
}
function tool(key, label, fn, text = "") {
  const node = button("", fn, "th-tool");
  node.title = label;
  node.setAttribute("aria-label", label);
  node.append(threadsMark(key, 17));
  if (text) node.append(el("span", "", text));
  return node;
}
function group(...tools) {
  const row = el("div", "th-group");
  row.append(...tools);
  return row;
}
function navigation(bar, state, load) {
  const { history } = state;
  const prev = tool("back", "Back · ⌥ ←", () => go(state.pos - 1));
  const next = tool("forward", "Forward · ⌥ →", () => go(state.pos + 1));
  const reload = tool("revision", "Reload center and connections", () => go(state.pos));
  const menu = el("select", "th-history");
  menu.setAttribute("aria-label", "Visited centers");
  menu.onchange = () => {
    const pos = menu.selectedIndex;
    menu.selectedIndex = state.pos;
    go(pos);
  };
  function go(pos) {
    if (history[pos]) void load(history[pos].ref, pos);
  }
  function visit({ ref, title }, pos) {
    if (pos !== undefined) state.pos = pos;
    else if (history[state.pos]?.ref !== ref) {
      history.splice(state.pos + 1);
      history.push({ ref, title });
      if (history.length > 48) history.shift();
      state.pos = history.length - 1;
    }
    history[state.pos] = { ref, title };
    show();
  }
  function show() {
    prev.disabled = state.pos <= 0;
    next.disabled = state.pos >= history.length - 1;
    reload.disabled = !history.length;
    menu.disabled = !history.length;
    menu.replaceChildren(...history.map(({ ref, title }) => el("option", "", `${title} · ${ref}`)));
    if (!history.length) menu.append(el("option", "", "No record on the wall"));
    else menu.selectedIndex = state.pos;
    menu.title = "Visited centers · " + (history[state.pos]?.ref ?? "Choose a record to begin");
  }
  const row = group(prev, next, reload);
  row.classList.add("th-travel");
  bar.append(row, menu);
  show();
  return { prev, next, visit };
}
function toolbar(bar, state, views, choose, actions) {
  const controls = {
    wall: tool("wall", "Show wall", () => choose("wall"), "Wall"),
    ledger: tool("ledger", "List all connections", () => choose("ledger"), "Ledger"),
    search: tool("search", "Find a record · ⌘ F", () => actions.search(), "Find"),
    reader: tool("reader", "Read selected record", actions.reader, "Reader"),
    case: tool("case", "My case · Private to this Space", actions.case, "Case"),
  };
  const zoom = group(
    tool("minus", "Zoom out", () => views.wall.zoom(-1)),
    tool("fit", "Fit wall", () => views.wall.fit()),
    tool("plus", "Zoom in", () => views.wall.zoom(1)),
  );
  zoom.classList.add("th-scale");
  const badge = el("b", "th-badge");
  controls.case.append(badge);
  bar.append(group(controls.wall, controls.ledger), zoom, group(controls.search, controls.reader, controls.case));
  return (small) => {
    const loaded = actions.loaded();
    controls.reader.disabled = controls.ledger.disabled = !loaded;
    const showWall = !small || state.side === "wall";
    const showDoc = !small || state.side === "doc";
    for (const [k, b] of Object.entries(controls)) {
      const active = (showWall && state.board === k) || (showDoc && state.doc === k);
      b.setAttribute("aria-pressed", String(active));
    }
    const count = views.case.count();
    controls.case.setAttribute("aria-label", `My case · ${count} pinned · Private to this Space`);
    badge.textContent = count ? String(count) : "";
    zoom.hidden = !showWall || state.board !== "wall" || !loaded;
  };
}
function frame(root) {
  const shell = el("div", "th-shell private-surface");
  const progress = el("div", "th-progress"),
    bar = el("div", "th-bar"),
    status = el("div", "th-warning"),
    split = el("div", "th-split");
  status.role = progress.role = "status";
  const panes = {};
  for (const [name, title] of [
    ["wall", "Connections"],
    ["reader", "Records"],
    ["case", "My case"],
  ]) {
    const node = el("div", "th-view");
    node.role = "region";
    node.tabIndex = -1;
    node.setAttribute("aria-label", title);
    node.append(el("div", "th-body"));
    split.append(node);
    panes[name] = node;
  }
  shell.append(bar, status, split, progress);
  root.append(shell);
  return { shell, bar, status, panes, split, progress };
}
function layout(ui, state, views, actions) {
  const { bar, split, panes } = ui;
  const drag = divider(split, state);
  split.insertBefore(drag.handle, panes.reader);
  const syncToolbar = toolbar(bar, state, views, choose, actions);
  function sync() {
    const small = split.clientWidth < 800;
    const hideDoc = small && state.side === "wall";
    panes.wall.hidden = small && !hideDoc;
    panes.reader.hidden = hideDoc || state.doc === "case";
    panes.case.hidden = hideDoc || state.doc !== "case";
    drag.handle.hidden = small;
    syncToolbar(small);
    drag.apply();
  }
  function choose(key) {
    if (key === "reader" && !actions.loaded()) return actions.search();
    if (key === "ledger" || key === "wall") {
      state.board = key;
      state.side = "wall";
    } else {
      state.doc = key;
      state.side = "doc";
    }
    sync();
    if (key === state.board) views.wall.ledger(key === "ledger");
    if (key === "reader") views.reader.show();
  }
  const observer = new ResizeObserver(sync);
  observer.observe(split);
  return { choose, sync, stop: () => observer.disconnect() };
}
function shortcuts(root, nav, actions) {
  const pane = root.closest(".os-pane") ?? root;
  const step = { ArrowLeft: nav.prev, ArrowRight: nav.next };
  function key(e) {
    if (e.defaultPrevented || e.isComposing || e.target.closest("dialog")) return;
    if ((e.metaKey || e.ctrlKey) && e.code === "KeyF") actions.search();
    else if (e.altKey && !e.target.closest("input,textarea,select,[contenteditable]")) {
      if (!Object.hasOwn(step, e.key)) return;
      step[e.key].click();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }
  pane.addEventListener("keydown", key);
  return () => pane.removeEventListener("keydown", key);
}
function notebook(ui, state, views) {
  let center,
    selection,
    ticket = 0;
  const nav = navigation(ui.bar, state, open);
  const report = (message, busy = false) => {
    ui.progress.textContent = busy ? message : "";
    if (!busy) ui.status.textContent = message;
    ui.split.setAttribute("aria-busy", String(busy));
  };
  function edges(page) {
    return page ? [...page.edges, ...views.case.edges(page.card)] : [];
  }
  function warning() {
    if (center === selection) return center?.warning ?? "";
    return [center?.warning && `Wall: ${center.warning}`, selection?.warning && `Reader: ${selection.warning}`]
      .filter(Boolean)
      .join(" ");
  }
  function draw() {
    const model = {
      card: center?.card ?? null,
      selected: selection?.card ?? null,
      edges: edges(center),
      related: edges(selection),
      loading: false,
      warning: warning(),
    };
    for (const v of Object.values(views)) v.update(model);
    report(model.warning);
    display.sync();
  }
  // Search results and ledger rows are replaced during navigation. Keep
  // keyboard users in the new document, but never raise a background pane.
  function keepFocus(previous) {
    if (!previous || document.activeElement !== document.body) return;
    const pane = ui.panes.reader.hidden ? ui.panes.wall : ui.panes.reader;
    const target = pane.querySelector('[tabindex="0"]');
    (target?.offsetWidth ? target : pane).focus({ preventScroll: true });
  }
  function showPage(page, pos, readOnly) {
    const focused = ui.shell.contains(document.activeElement);
    selection = page;
    state.selected = page.card.ref;
    if (!readOnly) {
      center = page;
      nav.visit(page.card, pos);
    }
    state.doc = "reader";
    state.side = readOnly ? "doc" : "wall";
    draw();
    views.reader.show();
    keepFocus(focused);
  }
  async function open(ref, pos, readOnly = false) {
    const request = ++ticket;
    report("Reading record…", true);
    let page;
    try {
      page = readOnly && ref === center?.card.ref ? center : await inspect(ref);
    } catch (error) {
      if (request === ticket) {
        if (!center && state.doc === "reader") search(false);
        report("Could not open record. " + error.message);
      }
      return;
    }
    if (request === ticket) showPage(page, pos, readOnly);
  }
  function cancel() {
    ticket++;
    report(warning());
  }
  ui.split.oninput = () => {
    if (ui.progress.textContent) cancel();
  };
  function search(focus = true) {
    cancel();
    state.doc = "search";
    state.side = "doc";
    display.sync();
    views.reader.search(focus);
  }
  function showCase() {
    cancel();
    display.choose("case");
  }
  const actions = {
    open: (ref) => open(ref),
    read: (ref) => open(ref, undefined, !!center),
    loaded: () => !!selection,
    changed: draw,
    reader() {
      cancel();
      const focused = ui.shell.contains(document.activeElement);
      display.choose("reader");
      keepFocus(focused);
    },
    search,
    case: showCase,
    pin(card, quote) {
      showCase();
      views.case.add(card, quote);
    },
    connect(from, to, note) {
      showCase();
      views.case.connect(from, to, note);
    },
  };
  const display = layout(ui, state, views, actions);
  async function reopen(ref, selected, request) {
    const page = await inspect(ref);
    if (request !== ticket || !selected || selected === ref) return { page, selected: page };
    try {
      return { page, selected: await inspect(selected) };
    } catch (error) {
      return { page, selected: page, warning: error.message };
    }
  }
  async function resume() {
    const ref = state.history[state.pos]?.ref;
    const selected = state.selected;
    draw();
    let problem;
    if (ref) {
      const request = ++ticket;
      report("Reopening records…", true);
      const result = await reopen(ref, selected, request).catch((error) => ({ warning: error.message }));
      if (request !== ticket) return;
      center = result.page;
      selection = result.selected;
      problem = result.warning;
      state.selected = selection?.card.ref;
      draw();
    }
    if (!selection && state.doc === "reader") state.doc = "search";
    if (state.doc === "search") search(false);
    if (problem) report("Could not reopen record. " + problem);
  }
  return {
    actions,
    nav,
    resume,
    stop() {
      ticket++;
      display.stop();
    },
  };
}
export function threads(root, a, api) {
  const state = sessions.get(api.space) ?? { side: "doc", board: "wall", doc: "search", pos: -1, history: [] };
  sessions.set(api.space, state);
  const ui = frame(root),
    views = {};
  const book = notebook(ui, state, views);
  for (const [key, render] of Object.entries({ wall: threadsWall, reader: threadsReader, case: threadsCase })) {
    views[key] = render(ui.panes[key].firstChild, a, api, state, book.actions);
  }
  mounts.set(api, book.actions);
  const release = shortcuts(root, book.nav, book.actions);
  void book.resume();
  return () => {
    mounts.delete(api);
    book.stop();
    release();
    for (const view of Object.values(views)) view.destroy();
    ui.shell.remove();
  };
}
