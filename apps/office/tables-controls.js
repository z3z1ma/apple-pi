import { el, button } from "./panes.js";
import { address } from "./tables-formula.js";
import { organize } from "./tables-organize.js";
import { mark } from "./tables-art.js";
import { guide, tools, extent, readRange, sheetOptions, functionPicker } from "./tables-dialog.js";

function tool(id, label, detail, fn) {
  const b = button("", fn, "tb-tool");
  b.title = detail;
  b.dataset.id = id;
  b.append(mark(id), el("span", "", label));
  return b;
}
function group(cls, ...nodes) {
  const g = el("div", `tb-group ${cls}`);
  g.append(...nodes);
  return g;
}
function toolbar(ui, views, actions, current) {
  const { grid, inspect } = views;
  const after = (fn) => () => {
    fn();
    actions.focus();
  };
  const undo = tool("undo", "Undo", "Undo last edit · ⌘Z", after(actions.undo));
  const redo = tool("redo", "Redo", "Redo last edit · ⇧⌘Z", after(actions.redo));
  const records = tool("import", "Import", "Import Apple Pi records or compare a snapshot", () => {
    if (current().panel === "import") actions.close();
    else actions.import();
  });
  const text = tool("text", "CSV / TSV", "Paste or copy table text", () => views.text.show());
  const charts = tool("charts", "Charts", "Create or inspect a chart", () => {
    actions.inspect();
    inspect.show();
  });
  const review = tool("review", "Review", "Review selected cells for an unsent Chat draft", () => {
    actions.inspect();
    inspect.review();
  });
  const home = tool("grid", "Grid", "Return to the spreadsheet", actions.close);
  const edit = [
    tool("copy", "Copy", "Copy within Tables, keeping formulas", after(grid.copy)),
    tool("paste", "Paste", "Paste cells copied in Tables, adjusting references", after(grid.paste)),
    tool(
      "down",
      "Fill Down",
      "Fill selection from the top row · ⌘D",
      after(() => grid.fill("down")),
    ),
    tool(
      "right",
      "Fill Right",
      "Fill selection from the left column · ⌘R",
      after(() => grid.fill("right")),
    ),
    tool("sum", "Function", "Insert a function using selected cells", () => functionPicker(ui, actions, current())),
  ];
  const sort = tool("organize", "Organize", "Sort, filter or find cells · ⌘F", () => organize(ui, actions, current()));
  const help = tool("help", "Help", "Tables guide and session limits", () => guide(ui));
  const more = tool("more", "Tools", "Editing tools and help", () => tools(ui, [undo, redo, ...edit, sort, help]));
  ui.bar.append(
    home,
    group("tb-history", undo, redo),
    group("tb-key", records, text),
    group("tb-edit", ...edit),
    group("tb-key", sort, charts, review),
    help,
    more,
  );
  return ({ book, panel }) => {
    undo.disabled = !book.canUndo;
    redo.disabled = !book.canRedo;
    records.setAttribute("aria-pressed", String(panel === "import"));
    charts.setAttribute("aria-pressed", String(panel === "inspect"));
  };
}
function addressBox(actions, current) {
  const field = el("input", "tb-address");
  field.title = "Jump to a cell or range, e.g. B2:C10";
  field.setAttribute("aria-label", field.title);
  field.spellcheck = false;
  const reset = () => {
    field.value = extent(current().range);
  };
  field.onfocus = () => field.select();
  field.onblur = reset;
  field.onkeydown = (e) => {
    if (e.isComposing || !["Escape", "Enter"].includes(e.key)) return;
    e.stopPropagation();
    e.preventDefault();
    if (e.key === "Enter") {
      const range = readRange(field.value);
      if (!range) return actions.notice("Enter a cell or range within A1:AZ1000.");
      actions.select(range);
    }
    actions.focus();
  };
  return { field, reset };
}
function formulaBar(ui, actions, current) {
  const jump = addressBox(actions, current);
  const fn = button("ƒx", () => functionPicker(ui, actions, current()), "tb-fx");
  fn.title = "Insert a function";
  fn.setAttribute("aria-label", fn.title);
  const entry = el("textarea", "tb-entry");
  entry.placeholder = "Enter a value or start a formula with =";
  entry.rows = 1;
  entry.wrap = "off";
  entry.spellcheck = false;
  entry.autocapitalize = "off";
  const grow = button(
    "▾",
    () => {
      const expanded = entry.classList.toggle("tb-large");
      entry.wrap = expanded ? "soft" : "off";
      grow.textContent = expanded ? "▴" : "▾";
      grow.setAttribute("aria-expanded", String(expanded));
      entry.focus({ preventScroll: true });
    },
    "tb-grow",
  );
  grow.title = "Expand or collapse the formula bar";
  grow.setAttribute("aria-label", grow.title);
  grow.setAttribute("aria-expanded", "false");
  grow.onmousedown = (e) => e.preventDefault();
  ui.formula.append(jump.field, fn, entry, grow);
  let edit;
  entry.onfocus = () => {
    const { sheet, active } = current();
    edit = { sheet, active, start: entry.value };
  };
  function commit() {
    const prior = edit;
    edit = null;
    if (!prior || entry.value === prior.start) return;
    if (prior.sheet !== current().sheet) return actions.notice("Sheet changed. The formula wasn’t applied.");
    if (!actions.patch([{ ...prior.active, raw: entry.value }])) entry.value = prior.start;
  }
  entry.onblur = commit;
  entry.onkeydown = (e) => {
    if (e.isComposing || !["Escape", "Enter"].includes(e.key)) return;
    if (e.shiftKey && e.key === "Enter") return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") {
      entry.value = edit.start;
      edit = null;
    }
    actions.focus();
  };
  return (model) => {
    const { r, c } = model.active;
    if (document.activeElement !== jump.field) jump.reset();
    if (!edit) entry.value = model.raw(r, c);
    entry.setAttribute("aria-label", `Value or formula for ${address(r, c)}`);
    entry.title = `${address(r, c)} · Enter to apply · Shift-Enter for a new line · Esc to cancel`;
  };
}
function sheetTabs(ui, actions, current) {
  const tabs = el("div", "tb-tabs");
  const add = button(
    "+",
    () => {
      if (actions.addSheet()) actions.focus();
    },
    "tb-add",
  );
  add.title = "Add sheet";
  add.setAttribute("aria-label", add.title);
  const manage = button("•••", () => sheetOptions(ui, actions, current()), "tb-manage");
  manage.title = "Rename or delete this sheet";
  manage.setAttribute("aria-label", manage.title);
  ui.foot.append(add, manage, tabs);
  let prior, active;
  return ({ book, sheet }) => {
    if (book.sheets === prior && sheet.id === active) return;
    prior = book.sheets;
    const changed = sheet.id !== active;
    active = sheet.id;
    let selected;
    for (const [i, s] of prior.entries()) {
      let b = tabs.children[i];
      if (!b) {
        b = button("", () => actions.switchSheet(b.dataset.sheet));
        tabs.append(b);
      }
      b.dataset.sheet = s.id;
      b.textContent = s.name;
      b.title = s.name;
      b.setAttribute("aria-pressed", String(s === sheet));
      if (s === sheet) selected = b;
    }
    while (tabs.children.length > prior.length) tabs.lastChild.remove();
    if (changed) requestAnimationFrame(() => selected.scrollIntoView({ block: "nearest", inline: "nearest" }));
  };
}
function metrics(model) {
  const { r0, c0, r1, c1 } = model.range;
  const columns = new Set();
  let numbers = 0,
    errors = 0,
    sum = 0;
  for (let r = r0; r <= r1; r++)
    for (let c = c0; c <= c1; c++) {
      const value = model.value(r, c);
      if (model.error(r, c)) errors++;
      if (typeof value === "number") {
        sum += value;
        numbers++;
        columns.add(c);
      }
    }
  return { numbers, errors, sum, columns: columns.size };
}
function concise(n) {
  if (!Number.isFinite(n)) return "out of range";
  const short = Number(n.toPrecision(9));
  return short === n ? String(n) : "≈" + short;
}
function overlap(meta) {
  return meta?.source?.id === "budgets" || meta?.overlap;
}
function footer(ui, actions, current) {
  const tabs = sheetTabs(ui, actions, current);
  const stats = button("", () => functionPicker(ui, actions, current()), "tb-stats");
  const lock = button("", () => guide(ui), "tb-local");
  lock.append(mark("lock"), el("span", "", "This Space · unsaved"));
  lock.title = "Private to this Space · Not saved when Office closes";
  lock.setAttribute("aria-label", lock.title);
  ui.foot.append(stats, lock);
  return (model) => {
    tabs(model);
    const { numbers, errors, sum, columns } = metrics(model);
    stats.classList.toggle("tb-error", !!errors);
    if (errors) stats.textContent = `${errors} error${errors === 1 ? "" : "s"} · ${numbers} numeric`;
    else if (overlap(model.sheet.meta)) stats.textContent = "Subtrees may overlap · Don’t sum";
    else if (columns > 1 && model.sheet.meta) stats.textContent = `${numbers} numbers · ${columns} columns`;
    else if (numbers) stats.textContent = `Sum ${concise(sum)}    Avg ${concise(sum / numbers)}    Count ${numbers}`;
    else stats.textContent = "Enter to edit  ·  Shift to select";
    stats.title = `${stats.textContent} · Insert a function`;
  };
}
export function controls(ui, views, actions) {
  let model;
  const current = () => model;
  ui.shell.onkeydown = (event) => {
    if (event.defaultPrevented || event.isComposing || event.target.closest("dialog,textarea,input")) return;
    if ((event.metaKey || event.ctrlKey) && event.code === "KeyF") {
      event.preventDefault();
      event.stopPropagation();
      organize(ui, actions, current(), true);
    }
  };
  const parts = [toolbar(ui, views, actions, current), formulaBar(ui, actions, current), footer(ui, actions, current)];
  return {
    update(next) {
      model = next;
      for (const sync of parts) sync(next);
    },
    destroy() {
      for (const dialog of ui.shell.querySelectorAll("dialog.tb-dialog")) dialog.close();
    },
  };
}
