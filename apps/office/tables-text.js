import { el, button } from "./panes.js";
import { address, calculate } from "./tables-formula.js";
import { MAX_CHARS, MAX_SHEETS, parseTable, printTable } from "./tables-book.js";
import "./tables-text.css";

function wholeSheet(rows) {
  const width = rows.reduce((w, row) => Math.max(w, row.length), 0);
  return { r0: 0, c0: 0, r1: rows.length - 1, c1: width - 1 };
}
function values(model, range) {
  const rows = [];
  let size = 0;
  for (let r = range.r0; r <= range.r1; r++) {
    const row = [];
    for (let c = range.c0; c <= range.c1; c++) {
      const value = String(model.display(r, c));
      size += value.length;
      if (size > MAX_CHARS) throw new Error("Over 2 million characters. Select a smaller range.");
      row.push(value);
    }
    rows.push(row);
  }
  return rows;
}
function sample(table, rows) {
  const width = Math.min(4, wholeSheet(rows).c1 + 1);
  table.replaceChildren();
  const top = rows.slice(0, 3).map((row) => row.slice(0, width));
  const preview = calculate(top);
  for (let r = 0; r < top.length; r++) {
    const tr = table.insertRow();
    for (let c = 0; c < width; c++) {
      const t = tr.insertCell();
      t.textContent = preview.display(r, c).slice(0, 80);
    }
  }
}
function options(title, items) {
  const select = el("select", "");
  select.setAttribute("aria-label", title);
  for (const [value, label] of items) select.add(new Option(label, value));
  return select;
}
function describe(range) {
  return `${address(range.r0, range.c0)}:${address(range.r1, range.c1)}`;
}
function textArea(label) {
  const area = el("textarea", "");
  area.setAttribute("aria-label", label);
  area.spellcheck = false;
  area.autocapitalize = "off";
  area.autocomplete = "off";
  area.wrap = "off";
  return area;
}
export function tablesText(root, a, api, state, actions) {
  const draft = (state.text ??= { text: "", name: "", delimiter: "\t" });
  let model,
    exporting = false;
  const dialog = el("dialog", "tb-text private-surface");
  dialog.setAttribute("aria-label", "Exchange table text");
  dialog.onkeydown = (e) => e.stopPropagation();
  const head = el("header", "");
  const paste = button("Paste text", () => switchTo(false));
  const copy = button("Copy values", () => switchTo(true));
  const format = options("Delimiter", [
    ["\t", "TSV · Tabs"],
    [",", "CSV · Commas"],
  ]);
  format.value = draft.delimiter;
  head.append(paste, copy, format);
  const body = el("div", "tbx-body");
  const scope = options("Copy from", [
    ["sheet", "Entire sheet"],
    ["range", "Selection"],
  ]);
  const name = el("input", "");
  name.placeholder = "New sheet name · Pasted data";
  name.setAttribute("aria-label", "New sheet name");
  name.maxLength = 64;
  name.value = draft.name;
  const input = textArea("Paste table text");
  input.placeholder = "Paste rows here. Choose tabs or commas above.";
  input.value = draft.text;
  const output = textArea("Values to copy");
  output.readOnly = true;
  const sampleTable = el("table", "");
  sampleTable.setAttribute("aria-label", "First three rows and four columns");
  const status = el("div", "tbx-status");
  status.role = "status";
  const note = el("p", "");
  const foot = el("footer", "");
  const accept = button("Add sheet", submit, "tbx-primary");
  foot.append(
    button("Close", () => dialog.close()),
    accept,
  );
  body.append(name, scope, input, output, status, sampleTable, note, foot);
  dialog.append(head, body);
  root.append(dialog);
  function previewImport() {
    note.textContent = "Adds a new sheet. Formulas stay text. Your paste stays in this Space until added or cleared.";
    if (!input.value) return "Ready for CSV or TSV";
    const rows = parseTable(input.value, format.value);
    sample(sampleTable, rows);
    if (model.book.sheets.length >= MAX_SHEETS) throw new Error(`Limit: ${MAX_SHEETS} sheets. Remove a sheet first.`);
    accept.disabled = false;
    return `${rows.length} rows × ${wholeSheet(rows).c1 + 1} columns · Preview`;
  }
  function previewExport() {
    note.textContent =
      "Select the text, then press ⌘C or Ctrl+C. Values only. Formula-like text gets a leading apostrophe.";
    output.value = "";
    const range = scope.value === "range" ? model.range : wholeSheet(model.sheet.rows);
    if (range.r1 < 0 || range.c1 < 0) return "This sheet is empty.";
    const rows = values(model, range);
    output.value = printTable(rows, format.value);
    accept.disabled = !output.value;
    return `${model.sheet.name} · ${describe(range)}`;
  }
  function refresh() {
    accept.disabled = true;
    sampleTable.replaceChildren();
    try {
      status.textContent = exporting ? previewExport() : previewImport();
      status.classList.remove("tbx-error");
    } catch (error) {
      status.textContent = error.message;
      status.classList.add("tbx-error");
    }
  }
  function switchTo(isExport) {
    exporting = isExport;
    paste.setAttribute("aria-pressed", String(!exporting));
    copy.setAttribute("aria-pressed", String(exporting));
    input.hidden = name.hidden = sampleTable.hidden = exporting;
    output.hidden = scope.hidden = !exporting;
    accept.textContent = exporting ? "Select all" : "Add sheet";
    refresh();
    if (exporting) {
      output.focus();
      output.select();
    } else input.focus();
  }
  function submit() {
    if (exporting) {
      output.focus();
      output.select();
      return;
    }
    const rows = parseTable(input.value, format.value);
    if (!actions.addSheet(name.value.trim() || "Pasted data", rows)) {
      status.textContent = "Could not add sheet. Check the name and available sheets.";
      status.classList.add("tbx-error");
      return;
    }
    input.value = name.value = draft.name = draft.text = "";
    dialog.close();
  }
  name.oninput = () => {
    draft.name = name.value;
  };
  input.oninput = () => {
    draft.text = input.value;
    refresh();
  };
  format.onchange = () => {
    draft.delimiter = format.value;
    refresh();
  };
  scope.onchange = refresh;
  return {
    update(next) {
      model = next;
    },
    show() {
      if (dialog.open) return;
      const { range } = model;
      scope.options[1].textContent = `Selection · ${describe(range)}`;
      scope.value = range.r1 !== range.r0 || range.c1 !== range.c0 ? "range" : "sheet";
      dialog.showModal();
      switchTo(false);
    },
    destroy() {
      dialog.close();
      dialog.remove();
    },
  };
}
