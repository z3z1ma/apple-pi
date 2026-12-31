import { button, el, gesture } from "./panes.js";
import { index, read } from "./projects-data.js";
import { projectsTree } from "./projects-tree.js";
import { projectsPeople } from "./projects-people.js";
import { projectsReader } from "./projects-reader.js";
import { projectsBrief } from "./projects-brief.js";
import "./projects.css";

// The work in each Space survives closing a window, not closing Office.
// Never include the brief, history or query in a layout or host bookmark.
const sessions = new Map();
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
function tool(text, d, fn, label = "") {
  const b = button("", fn, "pj-tool");
  b.innerHTML = `<svg aria-hidden="true" viewBox="0 0 20 20"><path d="${d}"/></svg>`;
  b.title = text;
  b.setAttribute("aria-label", text);
  if (label) b.append(el("span", "", label));
  return b;
}
function divider(split, state) {
  const handle = el("div", "pj-divider");
  handle.role = "separator";
  handle.tabIndex = 0;
  handle.setAttribute("aria-orientation", "vertical");
  handle.setAttribute("aria-label", "Resize project navigator");
  handle.title = "Drag or use arrow keys to resize · Double-click to reset";
  function set(value) {
    const w = split.clientWidth;
    if (w < 695) return;
    const max = Math.min(w - 386, 520);
    if (value !== undefined) state.width = Math.min(max, Math.max(280, value));
    const width = Math.min(max, Math.max(280, state.width ?? Math.min(360, Math.round(w * 0.323))));
    split.style.setProperty("--pj-nav", `${width}px`);
    handle.setAttribute("aria-valuenow", Math.round((100 * width) / w));
  }
  gesture(handle, () => {
    const x = handle.offsetLeft;
    return (dx) => set(x + dx);
  });
  handle.ondblclick = () => {
    delete state.width;
    set();
  };
  handle.onkeydown = (e) => {
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    set(handle.offsetLeft + (e.key === "ArrowRight" ? 16 : -16));
  };
  const resize = new ResizeObserver(() => set());
  resize.observe(split);
  return { handle, stop: () => resize.disconnect() };
}
const modes = {
  tree: ["Tasks", "M2 5h6l2 2h8v10H2ZM2 9h16"],
  people: [
    "People",
    "M11 6a3.4 3.4 0 1 1-6.8 0 3.4 3.4 0 1 1 6.8 0ZM1 17c0-8 13-8 13 0ZM14 4q5 3 0 6M16 12q3 1 3 5h-2",
  ],
  reader: ["Inspector", "M13 8a5.4 5.4 0 1 1-10.8 0 5.4 5.4 0 1 1 10.8 0ZM12 12l5.5 5.5"],
  brief: ["Shift Brief", "M7 4H4v14h12V4h-3M7 2h6v4H7zM7 10h6M7 14h4"],
};
function frame(root, state) {
  const panel = el("div", "pj-shell"),
    bar = el("div", "pj-bar"),
    path = el("div", "pj-path"),
    split = el("div", "pj-split");
  const warning = el("div", "pj-warning"),
    lcd = el("div", "pj-lcd"),
    name = el("strong", ""),
    info = el("span", "");
  warning.role = "status";
  lcd.role = "status";
  lcd.append(name, info);
  const views = {},
    buttons = {},
    badge = el("small", "pj-badge private-surface");
  const { handle, stop } = divider(split, state);
  function group(side) {
    const row = el("div", "pj-segments");
    for (const key of side === "nav" ? ["tree", "people"] : ["reader", "brief"]) {
      const [text, d] = modes[key];
      const b = tool(text, d, () => choose(key), text);
      const view = el("div", "pj-view pj-" + side);
      view.role = "region";
      view.setAttribute("aria-label", text);
      if (key === "brief") {
        b.append(badge);
        view.classList.add("private-surface");
      }
      view.append(el("div", ""));
      split.append(view);
      views[key] = view;
      buttons[key] = b;
      row.append(b);
    }
    return row;
  }
  function sync() {
    panel.dataset.side = state.side;
    for (const key of Object.keys(views)) {
      views[key].hidden = key !== state.nav && key !== state.doc;
      const active = !views[key].hidden && !!views[key].offsetWidth;
      buttons[key].setAttribute("aria-pressed", String(active));
    }
  }
  function choose(key) {
    state.side = ["tree", "people"].includes(key) ? "nav" : "doc";
    state[state.side] = key;
    sync();
  }
  bar.append(group("nav"), lcd, group("doc"));
  split.insertBefore(handle, views.reader);
  panel.append(bar, path, warning, split);
  root.append(panel);
  const observer = new ResizeObserver(sync);
  observer.observe(panel);
  sync();
  return {
    panel,
    path,
    views,
    choose,
    warning,
    lcd,
    name,
    info,
    badge,
    destroy() {
      observer.disconnect();
      stop();
    },
  };
}
function route(node, task, tasks, open) {
  const crumbs = [],
    seen = new Set();
  for (let t = task; t && !seen.has(t.id); t = tasks.get(t.parentId)) {
    seen.add(t.id);
    const item = t;
    const crumb = button(item.title, () => open(item), "pj-crumb");
    crumb.title = `#${item.id} · ${item.title}`;
    crumb.prepend(el("b", "", `#${item.id} `));
    crumbs.unshift(crumb);
  }
  node.replaceChildren(...crumbs);
  node.scrollLeft = node.scrollWidth;
}
function navigation(ui, state, actions) {
  const { history } = state;
  const prev = tool("Previous task · ⌥ ←", "M12 4l-6 6 6 6", () => step(-1));
  const next = tool("Next task · ⌥ →", "M8 4l6 6-6 6", () => step(1));
  const reload = tool("Refresh Projects", "M17 9A7 7 0 1 0 15 15M17 3V9H11", actions.refresh);
  const trail = el("div", "pj-trail"),
    stamp = el("span", "pj-stamp");
  ui.path.append(prev, next, trail, stamp, reload);
  function step(delta) {
    const pos = state.pos + delta;
    if (history[pos] != null) actions.open({ id: history[pos] }, pos);
  }
  function show(task, tasks, pos) {
    if (pos !== undefined) state.pos = pos;
    else if (task && history[state.pos] !== task.id) {
      history.splice(state.pos + 1, history.length, task.id);
      if (history.length > 64) history.shift();
      state.pos = history.length - 1;
    }
    prev.disabled = state.pos < 1;
    next.disabled = state.pos >= history.length - 1;
    ui.name.textContent = task?.title ?? "Workspace Projects";
    ui.name.title = ui.name.textContent;
    ui.lcd.dataset.status = task?.status ?? "";
    route(trail, task, tasks, actions.open);
  }
  function busy(value, failed = false) {
    reload.disabled = value;
    stamp.textContent = value ? "Loading…" : failed ? "Check failed" : `Checked ${time.format(new Date())}`;
  }
  return { show, busy, pending: () => reload.disabled };
}
function historyKey(e) {
  return (
    e.altKey && ["ArrowLeft", "ArrowRight"].includes(e.key) && !e.target.closest("input,textarea,[contenteditable]")
  );
}
function shortcuts(root, state, ui, views) {
  function key(e) {
    if (e.defaultPrevented || e.isComposing || e.target.closest("dialog")) return;
    if ((e.metaKey || e.ctrlKey) && e.code === "KeyF") {
      ui.choose(state.nav);
      views[state.nav].search?.();
    } else if (historyKey(e)) {
      ui.path.children[e.key === "ArrowLeft" ? 0 : 1].click();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }
  const pane = root.closest(".os-pane") ?? root;
  pane.addEventListener("keydown", key);
  return () => pane.removeEventListener("keydown", key);
}
function documents(components, state, ui, actions) {
  const blank = el("div", "pj-empty");
  const reader = ui.views.reader.firstChild;

  ui.views.reader.append(blank);
  function placeholder(message) {
    reader.hidden = !!message;
    blank.hidden = !message;
    blank.replaceChildren(el("strong", "", message));
  }

  let token = 0,
    tasks = new Map(),
    indexWarning = "",
    indexedId,
    ready = false;
  const nav = navigation(ui, state, actions);
  function clear() {
    for (const part of [components.reader, components.people, components.brief]) part.clear();
  }
  function ingest(data) {
    tasks = new Map(data.tasks.map((t) => [t.id, t]));
    indexWarning = data.warning;
    indexedId = data.focusId;
    for (const part of Object.values(components)) part.update(data);
  }
  function select(task, pos) {
    state.selectedId = task?.id ?? null;
    nav.show(task, tasks, pos);
    if (!task) return;
    components.tree.select(task);
    components.people.select(task);
  }
  function report(text) {
    ui.warning.textContent = text ?? "";
    ui.warning.title = ui.warning.textContent;
  }
  function indexed(id) {
    if (!tasks.has(id)) return false;
    if (id === indexedId) return true;
    const count = tasks.get(id).childCount;
    return !count || [...tasks.values()].filter((t) => t.parentId === id).length >= count;
  }
  async function resolve(request, agent, id, refresh) {
    if (!refresh && indexed(id)) return tasks.get(id);
    const data = await index(agent, id);
    if (request !== token) return;
    const target = id ?? data.focusId ?? data.tasks[0]?.id;
    if (target != null && !data.tasks.some((t) => t.id === target))
      throw Error(`Task #${target} is unavailable. Choose another task or refresh.`);
    ingest(data);
    return tasks.get(target);
  }
  function present(detail) {
    const current = detail.task;
    nav.show(current, tasks);
    const n = detail.people.length,
      m = detail.changes.length;
    ui.info.textContent = `#${current.id}  ·  ${current.status}  ·  ${n} ${n === 1 ? "person" : "people"}  ·  ${m} ${m === 1 ? "record" : "records"}`;
    placeholder("");
    for (const part of [components.reader, components.people, components.brief]) part.show(current, detail);
    ready = true;
  }
  async function load(agent, id, pos, refresh) {
    const request = ++token;
    let failed = false;
    nav.busy(true);
    report("");
    ui.info.textContent = "Reading workspace…";
    if (!ready) placeholder("Loading projects…");
    try {
      const task = await resolve(request, agent, id, refresh);
      if (request !== token) return;
      ready = false;
      clear();
      select(task, pos);
      report(indexWarning);
      if (!task) {
        ui.info.textContent = "No tasks available";
        placeholder("No tasks in this workspace.");
        return;
      }
      ui.info.textContent = `#${task.id} · Reading records…`;
      placeholder("Reading records…");
      const detail = await read(task);
      if (request === token) present(detail);
    } catch (error) {
      if (request !== token) return;
      failed = true;
      if (!ready) {
        clear();
        placeholder("Couldn’t load records. Refresh to retry.");
      }
      ui.info.textContent = ready ? "Showing previous records" : "Couldn’t load · Refresh to retry";
      report(error.message);
    } finally {
      if (request === token) nav.busy(false, failed);
    }
  }
  return {
    load,
    current(id) {
      return ready && id === state.selectedId && !nav.pending();
    },
    stop() {
      token++;
    },
  };
}
export function projects(root, a, api) {
  const state = sessions.get(api.space) ?? {
    selectedId: null,
    nav: "tree",
    doc: "reader",
    side: "nav",
    history: [],
    pos: -1,
  };
  sessions.set(api.space, state);
  const ui = frame(root, state),
    views = {};
  const status = () => {
    const n = views.brief?.count() ?? 0;
    ui.badge.textContent = n ? String(n) : "";
  };
  const actions = {
    status,
    refresh: () => records.load(a, state.selectedId, undefined, true),
    open(task, pos) {
      ui.choose("reader");
      if (!records.current(task.id)) return records.load(a, task.id, pos, false);
    },
    trace(change) {
      ui.choose("reader");
      views.reader.focus(change.id, true);
    },
    change(change) {
      ui.choose("reader");
      views.reader.focus(change.id);
    },
    person(id) {
      ui.choose("people");
      views.people.focus(id);
    },
    brief(item) {
      ui.choose("brief");
      views.brief.add(item);
      status();
    },
    address(person) {
      ui.choose("brief");
      views.brief.address(person);
      status();
    },
  };
  for (const [k, render] of Object.entries({
    tree: projectsTree,
    people: projectsPeople,
    reader: projectsReader,
    brief: projectsBrief,
  }))
    views[k] = render(ui.views[k].firstChild, a, api, state, actions);
  const records = documents(views, state, ui, actions);
  const stop = shortcuts(root, state, ui, views);
  status();
  void actions.refresh();
  return () => {
    records.stop();
    stop();
    ui.destroy();
    for (const v of Object.values(views)) v.destroy?.();
  };
}
