import { el } from "./panes.js";
import { createBook } from "./tables-book.js";
import { calculate } from "./tables-formula.js";
import { tablesGrid } from "./tables-grid.js";
import { tablesInspector } from "./tables-inspector.js";
import { tablesImport } from "./tables-import.js";
import { tablesText } from "./tables-text.js";
import { controls } from "./tables-controls.js";
import "./tables.css";

// Layouts can remember the window, never its contents. Like Notes, a book
// survives closing a window or changing desks only in this copy of Office.
const sessions = new Map();
function frame(root) {
  const shell = el("div", "tb-shell private-surface"),
    bar = el("div", "tb-bar"),
    formula = el("div", "tb-formula"),
    split = el("div", "tb-split"),
    foot = el("div", "tb-foot"),
    status = el("div", "tb-status");
  const panes = {};
  for (const [key, title] of [
    ["grid", "Spreadsheet"],
    ["import", "Workspace records"],
    ["inspect", "Charts and review"],
  ]) {
    const pane = el("div", "tb-pane");
    pane.role = "region";
    pane.setAttribute("aria-label", title);
    pane.dataset.view = key;
    pane.append(el("div", "tb-body"));
    split.append(pane);
    panes[key] = pane;
  }
  status.role = "status";
  shell.append(bar, formula, split, foot, status);
  root.append(shell);
  return { shell, bar, formula, panes, foot, status };
}
function layout(ui, model) {
  const { panel, expanded, stacked } = model;
  const full = !!panel && (expanded || stacked);
  ui.formula.hidden = ui.foot.hidden = ui.panes.grid.hidden = full;
  ui.panes.inspect.hidden = panel !== "inspect";
  ui.panes.import.hidden = panel !== "import";
  ui.shell.classList.toggle("tb-full", full);
}
function selection(range = { r0: 0, c0: 0, r1: 0, c1: 0 }, active = { r: range.r0, c: range.c0 }) {
  return { range: { ...range }, active: { ...active } };
}
function models(state) {
  let computed, rows;
  const { book, positions } = state;
  return () => {
    const { sheet } = book;
    if (rows !== sheet.rows) {
      rows = sheet.rows;
      computed = calculate(rows);
    }
    if (!positions.has(sheet.id)) positions.set(sheet.id, selection(sheet.meta?.source?.range));
    return {
      sheet,
      book,
      ...positions.get(sheet.id),
      raw: (r, c) => sheet.rows[r]?.[c] ?? "",
      ...computed,
      ready: true,
      expanded: state.expanded,
      panel: state.panel,
      stacked: state.stacked,
    };
  };
}
function workbook(ui, state, views) {
  const { book, positions } = state;
  const model = models(state);
  let timer,
    closed = false;
  function draw() {
    if (closed) return;
    const current = model();
    layout(ui, current);
    for (const v of Object.values(views)) v.update(current);
  }
  function notice(text) {
    clearTimeout(timer);
    ui.status.textContent = text;
    timer = setTimeout(() => (ui.status.textContent = ""), 5000);
  }
  function change(fn) {
    if (closed) return false;
    let changed;
    try {
      changed = fn();
    } catch (error) {
      notice(error.message);
      return false;
    }
    if (changed) draw();
    return changed;
  }
  function panel(key, expanded = false) {
    state.panel = key;
    state.expanded = !!key && expanded;
    draw();
  }
  function focus() {
    if (ui.panes.grid.hidden) panel(null);
    views.grid.focus();
  }
  function select(range, active) {
    positions.set(book.active, selection(range, active));
    draw();
  }
  function addSheet(name, rows, meta) {
    return change(() => {
      if (!book.add(name, rows, meta)) return false;
      if (state.stacked) state.panel = null;
      state.expanded = false;
      return true;
    });
  }
  const actions = {
    select,
    notice,
    focus,
    addSheet,
    chart(range) {
      select(range);
      panel("inspect");
      views.inspect.show(range);
    },
    patch: (edits) => change(() => book.patch(edits)),
    charts: (items) => change(() => book.charts(items)),
    undo: () => change(book.undo),
    redo: () => change(book.redo),
    import: () => panel("import"),
    inspect: () => panel("inspect"),
    expand: (on) => panel(state.panel, on),
    close() {
      panel(null);
      focus();
    },
    switchSheet(id) {
      change(() => book.select(id));
      focus();
    },
    remove() {
      if (change(() => book.remove())) focus();
    },
    rename: (name) => change(() => book.rename(name)),
  };
  return {
    actions,
    draw,
    stop() {
      closed = true;
      clearTimeout(timer);
    },
  };
}
function watch(root, ui, state, views, draw) {
  const observer = new ResizeObserver(() => {
    const w = ui.shell.clientWidth;
    const stacked = w < 800;
    if (w && state.stacked !== stacked) {
      state.stacked = stacked;
      draw();
    }
  });
  observer.observe(ui.shell);
  // Opening via F4, a Dock icon or the app menu activates the enclosing window.
  // Put keystrokes straight into the grid, without focusing a restored window.
  const pane = root.closest(".os-pane");
  function activate() {
    if (!ui.panes.grid.hidden) views.grid.focus();
  }
  pane?.addEventListener("focus", activate);
  return () => {
    observer.disconnect();
    pane?.removeEventListener("focus", activate);
  };
}
export function tables(root, a, api) {
  const ui = frame(root),
    views = {};
  const stacked = ui.shell.clientWidth < 800;
  const state = sessions.get(api.space) ?? {
    book: createBook(),
    positions: new Map(),
    panel: stacked ? null : "import",
    expanded: false,
  };
  state.stacked = stacked;
  sessions.set(api.space, state);
  const wb = workbook(ui, state, views);
  const { actions } = wb;
  for (const [key, init] of Object.entries({ grid: tablesGrid, import: tablesImport, inspect: tablesInspector })) {
    views[key] = init(ui.panes[key].firstChild, a, api, state, actions);
  }
  views.text = tablesText(ui.shell, a, api, state, actions);
  views.controls = controls(ui, views, actions);
  wb.draw();
  const stop = watch(root, ui, state, views, wb.draw);
  return () => {
    stop();
    wb.stop();
    for (const view of Object.values(views)) view.destroy();
    ui.shell.remove();
  };
}
