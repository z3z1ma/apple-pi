import { button, el, gesture } from "./panes.js";
import { index, read } from "./mail-data.js";
import { mailList } from "./mail-list.js";
import { mailReader } from "./mail-reader.js";
import "./mail.css";

// Like Chat, keep the work in a Space, out of the window layout and out of
// the host session bookmark. Retain selections and edits, not HTML or results.
const spaces = new Map();
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
function tool(label, path, run, text = "") {
  const b = button("", run, "pm-tool");
  b.setAttribute("aria-label", label);
  b.title = label;
  b.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${path}"/></svg>`;
  if (text) b.append(el("span", "", text));
  return b;
}
function toolbar(bar, actions) {
  const back = tool("Back to message list", "M17 10H3M10 3L3 10L10 17", actions.back, "List");
  const refresh = tool("Refresh Mail", "M17 9A7 7 0 1 0 15 15M17 3V9H11", actions.refresh, "Check Mail");
  const prev = tool("Previous message", "M4 13L10 7L16 13", () => actions.next(-1));
  const next = tool("Next message", "M4 7L10 13L16 7", () => actions.next(1));
  const search = tool("Find in Mail · ⌘ / Ctrl + F", "M14 8A6 6 0 1 1 2 8A6 6 0 0 1 14 8M13 13L18 18", actions.search);
  const drafts = tool("Resume a draft", "M3 17L7 16L18 5L15 2L4 13Z M12 5L15 8M3 18H16", actions.drafts, "Drafts");
  drafts.classList.add("pm-drafts", "private-surface");
  const status = el("span", "pm-time");
  status.title =
    "Recent workspace mail, not a complete history. Search checks names, subjects, previews and references.";
  status.role = "status";
  const nav = el("div", "pm-nav");
  back.classList.add("pm-back");
  refresh.classList.add("pm-refresh");
  nav.append(prev, next);
  bar.append(back, refresh, nav, drafts, status, search);
  return { refresh, prev, next, status, drafts, back };
}
function divider(split, state) {
  const handle = el("div", "pm-divider");
  handle.tabIndex = 0;
  handle.role = "separator";
  handle.setAttribute("aria-orientation", "vertical");
  handle.setAttribute("aria-label", "Resize message list");
  handle.title = "Drag or use arrow keys to resize · Double-click to reset";
  function set(value) {
    const w = split.clientWidth;
    if (w < 735) return;
    const max = w - 359;
    if (value !== undefined) state.part = Math.min(max, Math.max(300, value)) / w;
    const size = Math.round(state.part ? w * state.part : Math.max(360, Math.min(540, w * 0.42)));
    const width = Math.min(max, Math.max(300, size));
    split.style.setProperty("--pm-column", `${width}px`);
    handle.setAttribute("aria-valuenow", Math.round((100 * width) / w));
  }
  gesture(handle, () => {
    const x = handle.offsetLeft;
    return (dx) => set(x + dx);
  });
  handle.ondblclick = () => {
    delete state.part;
    set();
  };
  handle.onkeydown = (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    set(handle.offsetLeft + (e.key === "ArrowRight" ? 16 : -16));
  };
  const observer = new ResizeObserver(() => set());
  observer.observe(split);
  return { handle, stop: () => observer.disconnect() };
}
function frame(root, state, actions) {
  const panel = el("div", "pm-mail"),
    bar = el("div", "pm-toolbar"),
    split = el("div", "pm-split"),
    warning = el("div", "pm-warning");
  const left = el("div", "pm-list"),
    right = el("div", "pm-reader"),
    blank = el("div", "pm-blank"),
    loading = el("div", "pm-loading");
  const { handle, stop } = divider(split, state);
  warning.role = "status";
  loading.role = "status";
  blank.role = "region";
  blank.setAttribute("aria-label", "Mail preview");
  warning.hidden = right.hidden = true;
  split.append(left, handle, right, blank, loading);
  panel.append(bar, warning, split);
  root.append(panel);
  const tools = toolbar(bar, actions);
  return { panel, tools, warning, left, right, blank, loading, stop };
}
function startPage(icon) {
  const home = el("div", "pm-start"),
    mark = el("div", "pm-mark"),
    links = el("div", "pm-picks");
  mark.innerHTML = icon("mail");
  home.append(
    mark,
    el("h2", "", "Workspace Mail"),
    el(
      "p",
      "",
      "Catch up on recent conversations, returned work and decisions. Review the original or draft a follow-up in Chat.",
    ),
    links,
    el("p", "pm-tip", "↑ ↓ Move  ·  Enter Open  ·  F Flag in this Space until reload"),
  );
  function update(list, open) {
    links.replaceChildren();
    for (const [kind, label] of [
      ["thread", "Thread"],
      ["decision", "Decision"],
      ["work", "Return"],
    ]) {
      const item = list.first(kind);
      if (!item) continue;
      const link = button("", () => open(item));
      link.append(el("span", "", label), el("bdi", "", item.title));
      link.title = `${item.name} · ${item.title}`;
      links.append(link);
    }
  }
  return { home, update };
}
function message(container, text, action) {
  container.replaceChildren(el("span", "", text));
  if (action) container.append(button("Retry", action, "pm-tool"));
}
function draftsMenu(panel, reader) {
  const dialog = el("dialog", "pm-sheet private-surface"),
    heading = el("div", "pm-toolbar"),
    list = el("div", "pm-picks");
  dialog.setAttribute("aria-label", "Mail drafts");
  heading.append(
    el("strong", "", "Mail drafts"),
    button("Close", () => dialog.close(), "pm-tool"),
  );
  for (const item of reader.drafts()) {
    const b = button("", () => {
      dialog.close();
      reader.compose(item);
    });
    b.append(el("span", "", item.name), el("bdi", "", item.title));
    b.title = `${item.name} · ${item.title}\n${item.ref}`;
    list.append(b);
  }
  dialog.append(
    heading,
    el("p", "", "Private to this Space until reload. Review in Mail before adding to Chat."),
    list,
  );
  dialog.onclose = () => dialog.remove();
  dialog.onkeydown = (e) => e.stopPropagation();
  panel.append(dialog);
  dialog.showModal();
  list.firstChild?.focus();
}
function shortcut(e, actions, ui) {
  if (e.isComposing || e.defaultPrevented || e.target.closest("dialog")) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
    e.preventDefault();
    e.stopPropagation();
    actions.search();
  } else if (e.key === "Escape" && ui.tools.back.offsetWidth) {
    e.preventDefault();
    e.stopPropagation();
    actions.back();
  }
}
export function mail(root, a, api) {
  if (!spaces.has(api.space)) spaces.set(api.space, { list: {}, reader: {} });
  const state = spaces.get(api.space);
  let closed = false,
    revision = 0,
    loaded = false;
  const actions = {
    open,
    refresh,
    back,
    next,
    status,
    search,
    draftsChanged,
    drafts: () => draftsMenu(ui.panel, reader),
  };
  const ui = frame(root, state, actions);
  const { tools, blank, right, loading, warning } = ui;
  const page = startPage(api.icon);
  blank.append(page.home);
  const list = mailList(ui.left, a, api, state, actions);
  const reader = mailReader(right, a, api, state, actions);
  function draftsChanged() {
    const count = reader.drafts().length;
    tools.drafts.hidden = !count;
    tools.drafts.lastChild.textContent = `Drafts (${count})`;
    tools.drafts.title = `Resume a draft · ${count} in this Space`;
  }
  draftsChanged();
  const pane = root.parentElement;
  const keyboard = (e) => shortcut(e, actions, ui);
  pane.addEventListener("keydown", keyboard);
  function status() {
    tools.prev.disabled = !list.step(-1);
    tools.next.disabled = !list.step(1);
    if (!state.selectedId) page.update(list, open);
  }
  function reveal(reading) {
    state.reading = reading;
    ui.panel.classList.toggle("pm-reading", reading);
  }
  function back() {
    reveal(false);
    list.focus();
  }
  function search() {
    reveal(false);
    list.search();
  }
  function next(delta) {
    const item = list.step(delta);
    if (item) void open(item);
  }
  function clear() {
    revision++;
    reader.clear();
    right.hidden = true;
    blank.hidden = false;
  }
  async function open(item, restoring) {
    if (closed) return;
    clear();
    const ticket = revision;
    state.selectedId = item.id;
    reveal(!restoring || state.reading);
    list.select(item);
    status();
    message(blank, "Opening message…");
    if (!restoring && (!ui.left.offsetWidth || document.activeElement === document.body))
      pane.focus({ preventScroll: true });
    try {
      const detail = await read(item, api);
      if (ticket !== revision) return;
      blank.hidden = true;
      right.hidden = false;
      reader.show(item, detail);
    } catch (error) {
      if (ticket !== revision) return;
      right.hidden = true;
      blank.hidden = false;
      message(blank, error.message || "This message couldn’t be opened.", () => open(item));
    }
  }
  function show(data) {
    const selected = data.items.find((i) => i.id === state.selectedId);
    if (!selected) {
      clear();
      blank.replaceChildren(page.home);
      state.selectedId = null;
      reveal(false);
    }
    list.update(data);
    if (selected) void open(selected, true);
    loading.hidden = true;
    loaded = true;
    warning.textContent = data.warning ?? "";
    warning.hidden = !warning.textContent;
    tools.status.replaceChildren(el("span", "", "Recent · "), clock.format(new Date()));
  }
  function failed(error) {
    const target = loaded ? warning : loading;
    target.hidden = false;
    message(target, error.message || "Mail couldn’t load.", refresh);
    tools.status.textContent = loaded ? "Showing earlier results" : "Check failed";
  }
  async function refresh() {
    if (closed || tools.refresh.disabled) return;
    if (ui.panel.contains(document.activeElement) && !ui.left.contains(document.activeElement))
      pane.focus({ preventScroll: true });
    tools.refresh.disabled = true;
    tools.status.textContent = "Checking…";
    if (!loaded) message(loading, "Checking Mail…");
    try {
      const data = await index(a, api);
      if (!closed) show(data);
    } catch (error) {
      if (!closed) failed(error);
    } finally {
      tools.refresh.disabled = false;
    }
  }
  void refresh();
  return () => {
    closed = true;
    revision++;
    pane.removeEventListener("keydown", keyboard);
    ui.stop();
    list.destroy?.();
    reader.destroy?.();
  };
}
