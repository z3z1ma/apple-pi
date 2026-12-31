import { el, button, projectBar, markMatch, matchLabel, fileTarget, pickedRows } from "./finder-project.js";
import { supportsThread } from "./threads-data.js";
import { project, allowed, readFile } from "./files-project.js";
import { date, clip, profile, places, empty, limited, contents, readCard } from "./finder-catalog.js";
import "./finder.css";
import "./finder-project.css";

const pi = window.applePi;
const glyphs = {
  back: "M11 3L4 8l7 5z",
  forward: "M5 3l7 5-7 5z",
  up: "M2 8l6-6 6 6h-4v6H6V8z",
  icons: "M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z",
  list: "M1 2h3v2H1zm5 0h9v2H6zM1 7h3v2H1zm5 0h9v2H6zM1 12h3v2H1zm5 0h9v2H6z",
  refresh: "M13 5V1l-1.8 1.8A6 6 0 1 0 14 9h-2a4 4 0 1 1-2.2-4.6L8 6h5z",
};
const desks = new Map();
function desk(api, a) {
  const key = api.space;
  if (desks.get(key)?.agent !== a.id)
    desks.set(key, { agent: a.id, history: [{}], index: 0, list: false, picks: new Map() });
  return desks.get(key);
}
function draggable(node, api, card) {
  node.draggable = true;
  node.ondragstart = (e) => api.dragCard(e, card);
}
function searchable(item) {
  return [item.title, item.info, item.detail, item.card?.ref, item.card?.body].join(" ").toLowerCase();
}
function countLabel(w, n, total) {
  const cap = limited(w.key) && total === 80 ? " · latest 80" : w.everywhere && total === 100 ? " · top 100" : "";
  return `${n} item${n === 1 ? "" : "s"}${w.query ? " found" : ""}${cap}`;
}
function filtered(w, items, q) {
  if (!q) return items;
  if (w.everywhere) return items.filter((i) => i.file.path.toLowerCase().includes(q));
  return items.filter((i) => searchable(i).includes(q));
}
function emptyMessage(w, q) {
  if (q) return "No matches here.";
  if (w.picked) return "No files selected.";
  if (w.everywhere) return w.partial ? "No visible matches in partial results." : "No visible matches in project.";
  return empty[w.key] || "This folder is empty.";
}
function resultStatus(w, visible, total) {
  if (w.everywhere !== "text") return countLabel(w, visible.length, total);
  const size = new Set(visible.map((i) => i.file.path)).size;
  return `${visible.length} line${visible.length === 1 ? "" : "s"} in ${size} file${size === 1 ? "" : "s"}${w.partial ? " · partial results" : ""}`;
}
function parent(w) {
  if (w.item) return w.from;
  if (w.everywhere || w.picked) return { key: "project" };
  if (w.path) return { key: w.key, root: w.root, path: w.path.split("/").slice(0, -1).join("/") };
  return {};
}
function title(w, a) {
  if (w.picked) return "Selected files";
  if (w.everywhere) return `${w.everywhere === "text" ? "Text" : "Paths"}: ${w.query}`;
  return w.item?.title || w.path?.split("/").at(-1) || places[w.key]?.[0] || a.name;
}
function group(...kids) {
  const g = el("div", "fd-group");
  g.append(...kids);
  return g;
}
function tool(name, label, fn) {
  const b = button(label, fn);
  b.innerHTML = `<svg viewBox="0 0 16 16"><path d="${glyphs[name]}"/></svg>`;
  return b;
}
function moveFocus(e, pane) {
  const b = e.target.closest(".fd-object");
  if (!b) return;
  const buttons = [...pane.querySelectorAll("button.fd-object")];
  const columns = pane.classList.contains("fd-grid") ? getComputedStyle(pane).gridTemplateColumns.split(" ").length : 1;
  const delta = { ArrowUp: -columns, ArrowDown: columns, ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (!delta) return;
  e.preventDefault();
  buttons[buttons.indexOf(b) + delta]?.focus();
}
function look(item) {
  return !!(item.card || item.file);
}
function tile(item, api, open) {
  const b = button(item.title, open, "");
  b.className = "fd-object";
  if (item.match) {
    matchLabel(b, item);
    return b;
  }
  b.innerHTML = api.icon(item.icon);
  b.append(el("span", "", item.title), el("small", "", item.info));
  if (item.detail) b.append(el("small", "fd-detail", item.detail));
  if (item.count > 0) b.append(el("b", "fd-count", item.count));
  if (item.card && !item.card.local) draggable(b, api, item.card);
  b.title = [item.title, item.info, item.detail, item.card?.subtitle].filter(Boolean).join("\n");

  return b;
}
function carryButton(api, card) {
  const carry = button("", () => {
    api.carry(card);
    sync();
  });
  function sync() {
    carry.textContent = api.getBag().some((c) => c.ref === card.ref) ? "Put Away" : "Carry";
    carry.setAttribute("aria-label", carry.textContent);
    carry.title = carry.textContent;
  }
  sync();
  return carry;
}
function original(card, status) {
  const launch = card.ref.startsWith("view:");
  return button(launch ? "Launch current app ↗" : "Open in Apple Pi ↗", async () => {
    try {
      await pi.open(card.ref);
    } catch {
      status.textContent = "Source unavailable";
    }
  });
}
function actions(api, a, w, card) {
  const tools = el("div", "fd-tools");
  const send = (label, target, help) => button(help, () => api.showCard(card, target), label);
  if (w.item.seq)
    tools.append(
      button(
        "Jump to reply in Chat",
        async () => {
          try {
            await api.jumpChat(a.id, w.item.seq);
          } catch (err) {
            api.notice(err.message);
          }
        },
        "Jump",
      ),
    );
  if (/^file:\/[^#\r\n]+@sha256:[a-f0-9]{64}$/.test(card.ref)) {
    const open = button(
      "Read in Files",
      () => api.showCard({ ...card, line: Number(open.dataset.line) || undefined }, "files"),
      "Files",
    );
    open.className = "fd-files";
    tools.append(open);
  }
  if (!card.local && supportsThread(card.ref)) tools.append(send("Threads", "threads", "Trace in Threads"));
  tools.append(send("Sources", "sources", "Read in Sources"));
  if (!card.local) tools.append(send("Cite", "chat", "Cite in Chat draft"));
  tools.append(send("Notes", "notes", "Append to current note"), carryButton(api, card));
  return tools;
}
// Only a range in the verbatim text can become a quote. Captions, action
// labels, app settings and a file link’s note are not the source itself.
function quotable(w) {
  return w.snapshot && (w.item.file || ["notes", "replies"].includes(w.key));
}
function selected(pane, w) {
  if (!quotable(w)) return;
  const selection = window.getSelection();
  if (selection?.rangeCount !== 1 || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (!pane.querySelector("pre")?.contains(range.commonAncestorContainer)) return;
  const text = range.toString();
  if (text.trim() && w.snapshot.body.includes(text)) return text;
}
function quoteButton(api, pane, current, status) {
  const quote = button(
    "Quote selection in Chat draft",
    async () => {
      const text = selected(pane, current());
      if (!text) return;
      try {
        await api.quote(current().snapshot, text);
        window.getSelection()?.removeAllRanges();
      } catch (err) {
        status.textContent = err.message;
      }
    },
    "Quote",
  );
  quote.hidden = true;
  quote.onmousedown = (e) => e.preventDefault();
  function sync() {
    const text = selected(pane, current());
    quote.hidden = !text;
    quote.disabled = text?.length > 4000;
    quote.textContent = quote.disabled ? "Select ≤ 4,000" : "Quote";
  }
  document.addEventListener("selectionchange", sync);
  return { quote, stop: () => document.removeEventListener("selectionchange", sync) };
}
// A single marked passage, not a DOM node per occurrence in a long file.
function findText(pane, status, w, step) {
  const pre = pane.querySelector("pre");
  if (!pre) return;
  const text = w.snapshot.body,
    query = w.query;
  pre.textContent = text || "(empty)";
  fileTarget(pane);
  pane.querySelector(".fd-warning")?.remove();
  if (!query) {
    if (w.item.match) {
      markMatch(pane, w, status);
      const mark = pre.querySelector("mark");
      if (mark) center(pane, mark);
      return;
    }
    status.textContent = readingStatus(w);
    return;
  }
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
  const hits = [...text.matchAll(pattern)];
  if (!hits.length) {
    status.textContent = "No matches in preview";
    return;
  }
  w.hit = ((w.hit ?? 0) + step + hits.length) % hits.length;
  const { index, 0: value } = hits[w.hit];
  const mark = el("mark", "", value);
  pre.replaceChildren(text.slice(0, index), mark, text.slice(index + value.length));
  center(pane, mark);
  if (w.item.file) fileTarget(pane, text.slice(0, index).split(/\r\n?|\n/).length);
  status.textContent = `${w.hit + 1} of ${hits.length} matches · ↵ next · ⇧↵ previous`;
}
function center(pane, mark) {
  const tools = pane.querySelector(".fd-tools");
  pane.scrollTop +=
    mark.getBoundingClientRect().top -
    pane.getBoundingClientRect().top -
    (pane.clientHeight + tools.offsetHeight) * 0.5;
  mark.center = pane.scrollTop;
}
function readingStatus(w) {
  return `${w.at + 1} of ${w.siblings.length} · Read only · Drag title to Dock`;
}
function preview(pane, status, api, a, w) {
  const card = w.snapshot;
  const top = el("div", "fd-top"),
    handle = el("div", "fd-handle");
  handle.innerHTML = api.icon(w.item.icon);
  handle.append(el("div", "", card.title));
  handle.title = "Drag to the Dock";
  if (!card.local) draggable(handle, api, card);
  top.append(handle, el("div", "fd-sub", card.subtitle));
  if (w.key === "documents") top.append(el("small", "", "Link record · not file contents"));
  const ref = el("code", "", card.ref);
  const foot = el("div", "fd-tools fd-origin");
  if (!card.local) foot.append(original(card, status));
  if (w.item.file) {
    const { root, path } = w.item.file;
    foot.append(
      button(
        "Show enclosing folder",
        () => w.reveal({ key: "project", root, path: path.split("/").slice(0, -1).join("/") }),
        "Show folder",
      ),
    );
  }
  if (w.previous && w.previous.ref !== card.ref)
    foot.append(button("Compare previous preview in Sources", () => api.compare(w.previous, card), "Compare changes"));
  pane.replaceChildren(actions(api, a, w, card), top, foot, el("pre", "", card.body || "(empty)"), ref);
  status.textContent = readingStatus(w);
}
// Hidden windows report a zero scroll offset and ignore assignments. Keep
// the last visible offset, and apply it once the shell lays the client out.
function position(node, read, write) {
  const save = () => {
    if (node.clientHeight) write(node.scrollTop);
  };
  const observer = new ResizeObserver(restore);
  function restore() {
    if (!node.clientHeight) {
      observer.observe(node);
      return;
    }
    observer.disconnect();
    node.scrollTop = read() || 0;
  }
  node.addEventListener("scroll", save);
  return {
    save,
    restore,
    stop() {
      save();
      node.removeEventListener("scroll", save);
      observer.disconnect();
    },
  };
}
export function finder(root, a, api) {
  const win = el("div", "fd-window"),
    bar = el("div", "fd-bar"),
    side = el("div", "fd-side"),
    pane = el("div", "fd-pane"),
    status = el("div", "fd-foot"),
    search = el("input"),
    trail = el("div", "fd-trail");

  root.replaceChildren(win);
  const state = desk(api, a),
    history = state.history;
  let seq = 0,
    items = null;
  const current = () => history[state.index];
  const projectUI = projectBar({ state, api, navigate, draw, search, current, submit: projectSearch, pane, status });
  win.append(bar, side, trail, projectUI.scope, pane, projectUI.tray, status);
  state.reveal = navigate;
  const { quote, stop } = quoteButton(api, pane, current, status);
  const placement = position(
    pane,
    () => {
      const w = current();
      if (w.scroll == null && w.item) {
        const mark = pane.querySelector("pre mark");
        if (mark) {
          center(pane, mark);
          return pane.scrollTop;
        }
      }
      return w.scroll;
    },
    (value) => {
      if (pane.firstChild) current().scroll = value;
    },
  );
  const tracking = new ResizeObserver(() => {
    const mark = pane.querySelector("pre mark");
    if (!pane.clientHeight || !mark || mark.center == null) return;
    if (Math.abs(pane.scrollTop - mark.center) > 2) return;
    center(pane, mark);
  });
  tracking.observe(pane);
  const save = placement.save;
  function navigate(to) {
    save();
    history.splice(++state.index, Infinity, to);
    if (history.length > 24) {
      history.shift();
      state.index--;
    }
    void render();
  }
  function move(delta) {
    if (!history[state.index + delta]) return;
    save();
    state.index += delta;
    void render();
  }
  function turn(delta) {
    const w = current(),
      at = w.at + delta;
    if (!w.siblings?.[at]) return;
    history[state.index] = { key: w.key, from: w.from, siblings: w.siblings, at, item: w.siblings[at] };
    void render();
  }
  function closeLook() {
    if (current().from === history[state.index - 1] && state.index) move(-1);
    else navigate({ ...parent(current()) });
  }
  const back = tool("back", "Back", () => move(-1)),
    next = tool("forward", "Forward", () => move(1)),
    up = tool("up", "Enclosing folder", closeLook);
  const icons = tool("icons", "Icon view", () => mode(false)),
    rows = tool("list", "List view", () => mode(true));
  const prev = button("Previous preview", () => turn(-1), "‹"),
    after = button("Next preview", () => turn(1), "›");
  const views = group(icons, rows),
    flip = group(prev, after);
  const refresh = tool("refresh", "Reload", () => {
    const w = current();
    if (!w.item) {
      save();
      delete w.results;
      void render();
      return;
    }
    navigate({ ...w, scroll: undefined, previous: w.snapshot, snapshot: null });
  });
  function mode(value) {
    state.list = value;
    icons.setAttribute("aria-pressed", !value);
    rows.setAttribute("aria-pressed", value);
    draw();
  }
  search.type = "search";
  search.maxLength = 512;
  search.placeholder = "Search";
  search.setAttribute("aria-label", "Search this folder");
  const field = el("label", "fd-search");
  field.append(search);
  bar.append(group(back, next, up), views, flip, group(refresh), field);
  const links = new Map();
  function shortcut(key, label, icon) {
    const b = button(label, () => navigate({ key }), "");
    b.innerHTML = api.icon(icon);
    b.append(el("span", "", label));
    side.append(b);
    links.set(key, b);
  }
  side.append(el("strong", "", "Devices"));
  shortcut("project", ...places.project);
  side.append(el("strong", "", "Places"));
  shortcut(undefined, a.name, "finder");
  for (const key of Object.keys(places).slice(1)) shortcut(key, ...places[key]);
  function crumbs(w) {
    const path = [];
    for (let p = w; p; p = p.key ? parent(p) : null) {
      const dest = p;
      path.unshift(button(title(p, a), () => navigate({ ...dest })));
    }
    trail.replaceChildren(...path);
    trail.scrollLeft = trail.scrollWidth;
  }
  function projectSearch(everywhere) {
    const query = search.value.trim();
    if (!query) return search.focus();
    navigate({ key: "project", everywhere, query, root: current().root });
  }
  function open(item, visible) {
    if (item.app) return api.open(item.app);
    if (item.folder) return navigate({ ...item.folder });
    const from = current(),
      siblings = visible.filter(look);
    from.focus = visible.indexOf(item);
    navigate({ key: from.key, item, from, siblings, at: siblings.indexOf(item) });
    pane.focus({ preventScroll: true });
  }
  function activate(e, item, visible) {
    if (item.file && (e.metaKey || e.ctrlKey || e.shiftKey)) projectUI.toggle(item, e.shiftKey, !e.shiftKey);
    else open(item, visible);
  }
  function draw() {
    const w = current();
    if (w.picked) items = pickedRows(state);
    if (!items) return;
    const q = (w.everywhere ? w.filter || "" : search.value).toLowerCase().trim();
    const visible = filtered(w, items, q);
    pane.className = "fd-pane " + (state.list || w.everywhere || w.picked ? "fd-list" : "fd-grid");
    pane.replaceChildren();
    projectUI.update(w, visible);
    for (const item of visible) {
      const b = tile(item, api, (e) => activate(e, item, visible));
      projectUI.append(item, b);
    }
    projectUI.finish();
    if (!visible.length) pane.append(el("div", "fd-msg", emptyMessage(w, q)));
    status.textContent = resultStatus(w, visible, items.length);
  }
  search.oninput = () => {
    const w = current();
    if (w.item) {
      w.query = search.value;
      w.hit = 0;
      findText(pane, status, w, 0);
      return;
    }
    if (w.everywhere && !search.value) return navigate({ key: "project" });
    if (!w.everywhere) w.query = search.value;
    if (!items) projectUI.setup(w);
    else draw();
  };
  search.onkeydown = (e) => {
    if (e.isComposing) return;
    if (current().item) {
      if (e.key === "Enter") {
        e.preventDefault();
        findText(pane, status, current(), e.shiftKey ? -1 : 1);
      }
      return;
    }
    if (e.key === "Enter" && current().key === "project") projectSearch(e.shiftKey ? "text" : "paths");
    else if (["ArrowDown", "Enter"].includes(e.key)) pane.querySelector(".fd-object")?.focus();
    else return;
    e.preventDefault();
  };
  win.onkeydown = (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.target.matches("input")) return;
    if (e.key === "a" && !projectUI.scope.hidden) projectUI.select();
    else if (e.key === "f") {
      search.focus();
      search.select();
    } else return;
    e.preventDefault();
  };
  pane.tabIndex = -1;
  pane.onkeydown = (e) => {
    if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (!current().item) return moveFocus(e, pane);
    if (e.key === "ArrowLeft") turn(-1);
    else if (e.key === "ArrowRight") turn(1);
    else if (e.key === " " && e.target === pane) closeLook();
    else return;
    e.preventDefault();
  };
  function setup(w) {
    items = null;
    back.disabled = !state.index;
    next.disabled = state.index === history.length - 1;
    up.disabled = !w.key;
    views.hidden = !!w.item || !!w.everywhere || !!w.picked;
    flip.hidden = !w.item;
    prev.disabled = !w.at;
    after.disabled = !w.siblings?.[w.at + 1];
    refresh.disabled = !!w.item && !w.item.file;
    quote.hidden = true;
    search.placeholder = w.item ? "Find" : "Search";
    search.setAttribute("aria-label", w.item ? "Find in preview" : "Search this folder");
    search.value = w.query || "";
    projectUI.setup(w);
    win.classList.toggle("fd-project", w.key === "project");
    win.classList.toggle("private-surface", w.key === "project");
    win.classList.toggle("fd-reading", !!w.item);
    for (const [key, b] of links) b.setAttribute("aria-current", key === w.key);
    crumbs(w);
    pane.className = "fd-pane";
    pane.replaceChildren();
    status.textContent = "Reading…";
  }
  function errorMessage(err, w) {
    return `${w.item ? "No text preview" : "Could not read folder"}. ${pi ? err.message : "Outside Apple Pi"}`;
  }
  function restore(w) {
    if (document.activeElement === pane) pane.querySelectorAll(".fd-object")[w.focus]?.focus({ preventScroll: true });
  }
  function showPreview(w, card) {
    w.snapshot = card;
    preview(pane, status, api, a, { ...w, reveal: navigate });
    pane.querySelector(".fd-tools").append(quote);
    if (w.query) findText(pane, status, w, 0);
    else if (w.item.match) markMatch(pane, w, status);
  }
  async function render() {
    const token = ++seq,
      w = current();
    setup(w);
    try {
      if (w.item) {
        const card = w.snapshot ?? (await readCard(w.item, a.id));
        if (token !== seq) return;
        showPreview(w, card);
      } else {
        const result = w.picked ? [] : await contents(a, api, w);
        if (token !== seq) return;
        items = result;
        draw();
        restore(w);
      }
      placement.restore();
    } catch (err) {
      if (token !== seq) return;
      pane.append(
        el("div", "fd-msg", errorMessage(err, w)),
        button("Try Again", () => {
          delete w.results;
          void render();
        }),
      );
      status.textContent = "Unavailable";
    }
  }
  mode(state.list);
  if (state.pending) navigate(state.pending);
  else void render();
  return () => {
    seq++;
    delete state.reveal;
    stop();
    tracking.disconnect();
    placement.stop();
    win.remove();
  };
}
// A transcript viewer. Only the inputs to the directory reader and SQL
// bindings vary. No command text, past or present, goes to a shell.
const help = `jobs [n]       recent shell activity without command text
history [n]    last n calls (1–80); click to inspect
show ID        command, timing and result status
status         agent state and project
pwd  ls [dir]  click a file or folder to open
cd [dir]       change folder (.. goes up)
cat FILE       read text (first 16k characters)
open FILE      open in Files
reveal [dir]   show folder in Finder
find QUERY     search project paths in Finder
grep TEXT      search project text in Finder
clear          clear this display
↑ ↓            recall viewer commands`;
function resolve(cwd, arg) {
  const parts = arg.startsWith("/") || arg.startsWith("~/") || arg === "~" ? [] : cwd.split("/").filter(Boolean);
  for (const part of arg.replace(/^~(\/|$)/, "").split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}
function checkArg(cmd, arg) {
  if (cmd !== "reveal" && !arg) throw Error(`usage: ${cmd} ${cmd === "open" ? "FILE" : "QUERY"}`);
  if (["grep", "find"].includes(cmd) && arg.length > 512) throw Error("Use up to 512 characters.");
}
function destination(root, path, cmd, arg) {
  if (cmd !== "reveal") return { key: "project", root, everywhere: cmd === "grep" ? "text" : "paths", query: arg };
  if (path && !allowed(path)) throw Error("Choose a visible project directory.");
  return { key: "project", root, path };
}
const calls = `SELECT id,queued_at,started_at,ended_at,state,exit_code,substr(command,1,16001) command FROM commands WHERE trajectory_id=?`;
function outcome(c) {
  return c.exit_code == null ? c.state : `exit ${c.exit_code}`;
}
function details(c) {
  return `#${c.id}  ${outcome(c)}\nQueued   ${date(c.queued_at)}\nStarted  ${c.started_at ? date(c.started_at) : "—"}\nEnded    ${c.ended_at ? date(c.ended_at) : "—"}\n${clip(c.command, 16000)}`;
}
export function terminal(root, a, api) {
  const state = desk(api, a);
  state.mountTerminal ??= terminalViewer(a, state);
  return state.mountTerminal(root, api);
}
// Reuse just this viewer in its Space. A remount must not replay a command
// (even one that only reads), borrow another Space’s cwd or lose a draft.
function terminalViewer(a, state) {
  let active,
    opening = 0;
  const win = el("div", "fd-term"),
    log = el("div", "fd-log"),
    prompt = el("div", "fd-prompt"),
    label = el("span"),
    input = el("input");
  input.setAttribute("aria-label", "Read-only command viewer. Type help for commands");
  input.spellcheck = false;
  input.autocomplete = "off";
  input.autocapitalize = "none";
  input.maxLength = 1024;
  prompt.append(label, input);
  win.append(log, prompt);
  let cwd = "",
    cursor = 0,
    draft = "",
    busy = false,
    scroll = 0;
  const recall = [];
  function print(text, cls) {
    const line = el("div", cls, text);
    log.append(line);
    while (log.childElementCount > 300) log.firstChild.remove();
    return line;
  }
  function bottom() {
    win.scrollTop = win.scrollHeight;
  }
  function inspect(c) {
    const b = button(
      `Inspect #${c.id}`,
      () => {
        if (!busy) void submit(`show ${c.id}`);
      },
      "",
    );
    b.append(
      el("span", "fd-id", `${c.id}  `),
      el("span", c.exit_code === 0 ? "fd-ok" : "fd-result", outcome(c).padEnd(10)),
      el(
        "span",
        "fd-script",
        c.command == null
          ? `${date(c.queued_at)}  ${c.background ? "background" : "foreground"}`
          : c.command.trim().split("\n")[0] || "…",
      ),
    );
    log.append(b);
    while (log.childElementCount > 300) log.firstChild.remove();
  }
  async function history(cmd, arg) {
    if (arg && !/^([1-9]|[1-7]\d|80)$/.test(arg)) return print("usage: history [1–80]", "fd-result");
    const rows = await pi.sql(
      `SELECT id,state,exit_code,queued_at,background,${cmd === "jobs" ? "NULL" : "substr(command,1,200)"} command FROM commands WHERE trajectory_id=? ORDER BY id DESC LIMIT ?`,
      [a.id, Number(arg || 8)],
    );
    if (!rows.length) return print("No shell calls recorded for this agent.");
    for (const row of rows.reverse()) inspect(row);
  }
  async function show(arg) {
    if (!/^\d+$/.test(arg)) return print("usage: show ID", "fd-result");
    const [row] = await pi.sql(calls + " AND id=?", [a.id, Number(arg)]);
    return print(row ? details(row) : "No such command for this agent.");
  }
  async function browse(cmd, arg) {
    if (!arg && cmd === "cat") return print("usage: cat FILE", "fd-result");
    const path = resolve(cwd, cmd === "cd" && !arg ? "~" : arg),
      root = await project(a.id);
    if (path && !allowed(path)) throw Error("Only visible project paths can be read.");
    if (cmd === "cat") return print(clip((await readFile(root, `file:${root}/${path}`)).body, 16000));
    const { entries, total } = await pi.api.codebaseEntries({ root, path, count: cmd === "cd" ? 1 : 500 });
    if (cmd === "cd") {
      cwd = path;
      label.classList.toggle("private-surface", !!cwd);
      return;
    }
    display(
      root,
      entries.filter((r) => allowed(r.path)),
      total,
    );
  }
  function display(root, entries, total) {
    const list = print("");
    list.className = "fd-directory";
    for (const item of entries) {
      const help = `Show ${item.path} in ${item.dir ? "Finder" : "Files"}`;
      const entry = button(
        help,
        (e) => {
          e.stopPropagation();
          if (!busy) inspectPath(root, item);
        },
        item.name + (item.dir ? "/" : ""),
      );
      if (item.dir) entry.className = "fd-dir";
      list.append(entry, "  ");
    }
    if (!total) print("(empty)");
    else if (total > entries.length) print(`Showing ${entries.length} of ${total}.`);
  }
  async function inspectPath(root, item) {
    try {
      await folderAction(item.dir ? "reveal" : "open", "/" + item.path, root);
    } catch (err) {
      print(err.message, "fd-result");
    }
  }
  // Bind the mount before awaiting the project lookup. A close and return
  // to this same Space while waiting must not launch a window on arrival.
  async function folderAction(cmd, arg, expected) {
    const session = active;
    const ticket = ++opening;
    checkArg(cmd, arg);
    const root = await project(a.id);
    if (!session || session !== active || ticket !== opening) return;
    if (expected && root !== expected) throw Error("Project changed. List again.");
    const path = resolve(cwd, arg);
    if (cmd === "open") {
      if (!allowed(path)) throw Error("Choose a visible project file.");
      return session.api.showCard({ ref: `file:${root}/${path}` }, "files");
    }
    const target = destination(root, path, cmd, arg);
    if (state.reveal) state.reveal(target);
    else state.pending = target;
    try {
      session.api.open("finder");
    } finally {
      delete state.pending;
    }
  }
  async function status() {
    const r = await profile(a.id);
    return print(
      `${a.name}  ${r.state}  ${r.model || "default model"}\nCreated ${date(r.created_at)}\nProject: ${r.cwd}`,
    );
  }

  function read(cmd, arg) {
    if (["grep", "find", "open", "reveal"].includes(cmd)) return folderAction(cmd, arg);
    if (["ls", "cd", "cat"].includes(cmd)) return browse(cmd, arg);
    if (["jobs", "history"].includes(cmd)) return history(cmd, arg);
    switch (cmd) {
      case "help":
        return print(help);
      case "clear":
        return log.replaceChildren();
      case "whoami":
        return print(a.name);
      case "pwd":
        return print("/" + cwd + "  (project)");
      case "status":
        return status();
      case "show":
        return show(arg);
      default:
        return print(`${cmd}: not available. Read-only viewer; type help.`, "fd-result");
    }
  }
  const promptText = () => `${a.name}:${cwd ? cwd.split("/").pop() : "~"} $ `;
  async function submit(value) {
    if (busy) return;
    busy = true;
    input.readOnly = true;
    const text = value.trim();
    print(promptText() + text, "fd-echo");
    input.value = "";
    if (text !== "jobs") log.classList.add("private-surface");
    if (text && text !== recall.at(-1)) {
      recall.push(text);
      if (recall.length > 100) recall.shift();
    }
    cursor = recall.length;
    draft = "";
    label.textContent = "Reading…";
    bottom();
    try {
      if (text) {
        const cmd = text.split(/\s/, 1)[0];
        await read(
          cmd,
          text
            .slice(cmd.length)
            .trim()
            .replace(/^(['"])(.*)\1$/, "$2"),
        );
      }
    } catch (err) {
      print(pi ? `Read failed: ${err.message}` : "Outside Apple Pi · no records available.", "fd-result");
    }

    label.textContent = promptText();
    busy = false;
    input.readOnly = false;

    bottom();
  }
  input.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      void submit(input.value);
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      if (cursor === recall.length) draft = input.value;
      cursor = Math.min(recall.length, Math.max(0, cursor + (e.key === "ArrowUp" ? -1 : 1)));
      input.value = recall[cursor] ?? draft;
      input.setSelectionRange(input.value.length, input.value.length);
    } else if (e.ctrlKey && e.key === "l") {
      e.preventDefault();
      log.replaceChildren();
    }
  };
  win.onclick = () => {
    if (!window.getSelection()?.toString()) input.focus();
  };
  print("Apple Pi · read only · history, grep, open or help", "fd-muted");

  void submit("jobs");
  return (root, api) => {
    active = { api };
    root.replaceChildren(win);
    const placement = position(
      win,
      () => scroll,
      (value) => {
        scroll = value;
      },
    );
    placement.restore();
    return () => {
      active = null;
      placement.stop();
      win.remove();
    };
  };
}
