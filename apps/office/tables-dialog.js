import { el, button } from "./panes.js";
import { mark } from "./tables-art.js";
import { bounds, inside, rangeText as extent } from "./tables-grid-edit.js";
import { address, parseAddress } from "./tables-formula.js";
import { MAX_ROWS, MAX_COLS } from "./tables-book.js";

export { extent };
export function readRange(value) {
  const refs = value.split(":").map(parseAddress);
  if (refs.length > 2 || refs.includes(null)) return null;
  return bounds(...refs);
}
export function dialog(ui, id, title) {
  const box = el("dialog", "tb-dialog private-surface");
  box.setAttribute("aria-label", title);
  const header = el("header", "");
  header.append(mark(id), el("strong", "", title));
  const body = el("div", "tb-content");
  const status = el("div", "tb-fault");
  status.role = "alert";
  const close = () => box.close();
  const foot = el("footer", "");
  const cancel = button("Cancel", close);
  foot.append(cancel);
  box.append(header, body, status, foot);
  box.onkeydown = (e) => e.stopPropagation();
  box.onclose = () => box.remove();
  ui.shell.append(box);
  function show() {
    box.showModal();
  }
  return { box, body, status, cancel, foot, close, show };
}
function removeSheet(ui, actions, model) {
  const d = dialog(ui, "grid", "Delete sheet?");
  d.body.append(el("p", "", `Remove “${model.sheet.name}” and its charts from this book? You can undo this change.`));
  d.foot.append(
    button(
      "Delete",
      () => {
        if (model.sheet.id !== model.book.active) return d.close();
        d.close();
        actions.remove();
      },
      "tb-delete",
    ),
  );
  d.show();
}
export function sheetOptions(ui, actions, model) {
  const { sheet, book } = model;
  const d = dialog(ui, "grid", "Sheet options");
  const name = el("input", "");
  name.maxLength = 64;
  name.value = sheet.name;
  name.setAttribute("aria-label", "Sheet name");
  const save = button(
    "Rename",
    () => {
      if (sheet.id !== book.active) return d.close();
      if (!actions.rename(name.value)) {
        d.status.textContent = "Use a unique name of 1–64 visible characters.";
        return;
      }
      d.close();
      actions.focus();
    },
    "tb-primary",
  );
  name.oninput = () => {
    save.disabled = !name.value.trim() || name.value.trim() === sheet.name;
  };
  name.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) save.click();
  };
  const remove = button(
    "Delete…",
    () => {
      d.close();
      removeSheet(ui, actions, model);
    },
    "tb-delete",
  );
  remove.disabled = book.sheets.length < 2;
  save.disabled = true;
  d.body.append(name, el("p", "", `${book.sheets.length} of 20 sheets · Changes last only while this Office is open.`));
  d.foot.prepend(remove);
  d.foot.append(save);
  d.show();
  name.select();
}
function destination({ range, raw }) {
  const { r0, c0, r1, c1 } = range;
  if (r1 + 1 < MAX_ROWS && !raw(r1 + 1, c0)) return address(r1 + 1, c0);
  if (c1 + 1 < MAX_COLS && !raw(r0, c1 + 1)) return address(r0, c1 + 1);
  return "";
}
export function field(title, node) {
  const label = el("label", "", title);
  label.append(node);
  return label;
}
function insert(model, actions, formula, to) {
  if (model.book.active !== model.sheet.id) return "The active sheet changed. Close and try again.";
  const cell = parseAddress(to);
  if (!cell) return "Enter a destination from A1 to AZ1000.";
  if (inside(model.range, cell.r, cell.c)) return "Choose a destination outside the selected range.";
  if (model.raw(cell.r, cell.c)) return "Choose an empty cell. Nothing was overwritten.";
  if (!actions.patch([{ ...cell, raw: formula }])) return "Couldn’t add this formula. Check sheet limits.";
  actions.select(bounds(cell));
  return "";
}
export function functionPicker(ui, actions, model) {
  const d = dialog(ui, "sum", "Insert a function");
  const menu = el("select", "");
  for (const name of ["SUM", "AVERAGE", "MIN", "MAX", "PRODUCT", "COUNT", "COUNTA"]) menu.add(new Option(name));
  const to = el("input", "");
  to.value = destination(model);
  to.placeholder = "Empty cell";
  const preview = el("code", "");
  const row = el("div", "tb-fields");
  row.append(field("Function", menu), field("Result cell", to));
  function display() {
    preview.textContent = `=${menu.value}(${extent(model.range)})`;
  }
  menu.onchange = display;
  display();
  d.body.append(
    row,
    preview,
    el("p", "", "Select cells before opening this tool. The result updates as you edit those cells."),
  );
  const source = model.sheet.meta?.source;
  if (source) d.body.append(el("p", "", source.description));
  const save = button(
    "Insert",
    () => {
      d.status.textContent = insert(model, actions, preview.textContent, to.value);
      if (!d.status.textContent) {
        d.close();
        actions.focus();
      }
    },
    "tb-primary",
  );
  to.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) save.click();
  };
  d.foot.append(save);
  d.show();
}
export function guide(ui) {
  const d = dialog(ui, "lock", "Working in Tables");
  for (const [heading, text] of [
    [
      "This Space only",
      "Your work survives closing this window, not reloading or closing Office. Use CSV / TSV to copy values out. Import makes snapshots, never writes back. Review prepares a draft, not a sent message.",
    ],
    [
      "Grid",
      "Type to replace. Enter or double-click to edit, Escape to cancel. Tab moves right. Drag or hold Shift to select. Jump by typing a cell or range into the address box.",
    ],
    [
      "Formulas",
      `Start with = or use an apostrophe for literal text. After = or an operator, click a cell or drag over a range to insert its address. References stay on this sheet. Use $ to pin a row or column, as in =ROUND(B3*$C$1,2). Text in formulas uses double quotes.`,
    ],
    [
      "Functions",
      "SUM, AVERAGE, PRODUCT, COUNT, COUNTA, MIN, MAX, ROUND, MOD, SQRT, ABS, LEN, IF, IFERROR, AND, OR, NOT. Try =IF(A2>0,B2/A2,0).",
    ],
    [
      "Task spend examples",
      'On a Task spend import, enter =COUNTIF(H2:H101,"closed") to count closed tasks. Try =SUMIF(H2:H101,"closed",B2:B101) for their known direct USD, excluding unpriced responses. Use equal-sized ranges; criteria ignore case and support comparisons such as ">0".',
    ],
    [
      "Organize",
      "Find cells with ⌘/Ctrl F. Sort & Filter previews a new sheet of values. Text matches ignore case. Empty cells sort last. Formulas don’t transfer and the copy is not linked to the original.",
    ],
    [
      "Copy & fill",
      "Toolbar Copy and Paste keep formulas within this book. External text pastes as data. Select source and destination together, then fill from the top row (⌘/Ctrl D) or left column (⌘/Ctrl R). Undo with ⌘/Ctrl Z.",
    ],
    [
      "Limits",
      "20 sheets · 1,000 rows × 52 columns per sheet · 8,192 characters per cell · 2 million per sheet. Large calculations can reach #LIMIT!.",
    ],
  ])
    d.body.append(el("strong", "", heading), el("p", "", text));
  d.cancel.textContent = "Done";
  d.show();
}
export function tools(ui, buttons) {
  const d = dialog(ui, "more", "Tools");
  d.body.classList.add("tb-chooser");
  for (const b of buttons) {
    const pick = button("", () => {
      d.close();
      b.click();
    });
    pick.disabled = b.disabled;
    pick.append(mark(b.dataset.id), b.textContent);
    pick.title = b.title;
    d.body.append(pick);
  }
  d.show();
}
