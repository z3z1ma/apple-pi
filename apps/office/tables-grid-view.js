import { MAX_ROWS, MAX_COLS } from "./tables-book.js";
import { label, address } from "./tables-formula.js";
import { inside } from "./tables-grid-edit.js";

const rowHeight = 26,
  gutter = 46;
let serial = 0;
export function div(parent, name, role) {
  const node = document.createElement("div");
  node.className = `tg-${name}`;
  if (role) node.role = role;
  parent.append(node);
  return node;
}
export function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}
const top = (r) => (r + 1) * rowHeight;
function colAt(x, offset) {
  let c = 0;
  while (c < MAX_COLS - 1 && offset[c + 1] <= x) c++;
  return c;
}
function box(node, x, w) {
  node.style.left = x + "px";
  node.style.width = w + "px";
}
function head(row, c, x) {
  const node = div(row, "column", "columnheader");
  node.dataset.col = c;
  node.textContent = label(c);
  node.title = "Select column";
  box(node, x[c], x[c + 1] - x[c]);
  div(node, "resize").title = "Drag to resize · Double-click to fit";
  return node;
}
function importedHeader(model, r, c) {
  return r === 0 && !!model.sheet.meta?.source && !!model.raw(r, c);
}
// Rounding is presentation only, never an edit or the value used for
// charts, review or export. Mark the approximation and retain the full text.
function compact(value, text) {
  if (typeof value !== "number" || Number.isInteger(value) || text.length <= 10) return text;
  const short = "≈" + Number(value.toPrecision(8));
  return short.length < text.length ? short : text;
}
function cell(row, model, r, c, id, x) {
  const node = div(row, "cell", "gridcell");
  node.id = id + address(r, c);
  node.dataset.col = c;
  node.setAttribute("aria-colindex", c + 2);
  const text = model.display(r, c),
    raw = model.raw(r, c);
  const value = model.value(r, c),
    shown = compact(value, text);
  node.textContent = shown;
  if (shown !== text) node.setAttribute("aria-label", text);
  node.title = raw.startsWith("=") ? `${raw}\n${text}` : text;
  node.classList.toggle("tg-number", typeof value === "number");
  node.classList.toggle("tg-error", !!model.error(r, c));
  node.classList.toggle("tg-formula", raw.startsWith("="));
  node.classList.toggle("tg-field", importedHeader(model, r, c));
  box(node, x[c], x[c + 1] - x[c]);
  return node;
}
function highlight(nodes, { range, active }) {
  for (const [node, r, c] of nodes) {
    const selected = inside(range, r ?? range.r0, c ?? range.c0);
    node.classList.toggle("tg-selected", selected);
    if (c !== null && r !== null) node.classList.toggle("tg-active", active.r === r && active.c === c);
    if (node.ariaSelected !== String(selected)) node.ariaSelected = String(selected);
  }
}
function axisScroll(scroll, start, end, margin, size) {
  if (start < scroll + margin || end - start >= size - margin) return start - margin;
  return Math.max(scroll, end - size);
}
function autoWidth(model, c, limit = MAX_ROWS) {
  const context = document.createElement("canvas").getContext("2d");
  context.font = '13px "Helvetica Neue", system-ui';
  let width = 0;
  const rows = Math.min(model.sheet.rows.length, limit);
  for (let r = 0; r < rows; r++) {
    const sample = compact(model.value(r, c), model.display(r, c)).slice(0, 125);
    width = Math.max(width, Math.ceil(context.measureText(sample).width));
  }
  return width + 30;
}
function widths(model) {
  const result = Array(MAX_COLS).fill(112);
  if (model.sheet.meta?.source && model.sheet.rows.length)
    for (let c = 0; c < model.sheet.rows[0].length; c++) result[c] = clamp(autoWidth(model, c, 40), 94, 208);
  return result;
}
export function gridView(port, sizes, current) {
  const id = `tg${++serial}-`,
    plane = div(port, "plane", "presentation"),
    heads = div(plane, "heads", "row"),
    corner = div(heads, "corner", "columnheader"),
    body = div(plane, "body", "rowgroup"),
    selection = div(plane, "selection"),
    handle = div(selection, "handle"),
    guide = div(plane, "guide");
  const input = document.createElement("textarea");
  plane.append(input);
  input.className = "tg-input";
  input.spellcheck = false;
  input.autocapitalize = "off";
  input.hidden = guide.hidden = true;
  corner.title = "Select all cells";
  handle.title = "Drag to repeat cells and adjust formulas";
  heads.setAttribute("aria-rowindex", "1");
  port.setAttribute("aria-colcount", MAX_COLS + 1);
  port.setAttribute("aria-rowcount", MAX_ROWS + 1);
  plane.style.height = top(MAX_ROWS) + "px";
  port.style.setProperty("--tg-row", rowHeight + "px");
  port.style.setProperty("--tg-side", gutter + "px");
  let x, rendered, sheet, tracked;
  function layout() {
    const model = current();
    const columns = (sizes[model.sheet.id] ??= widths(model));
    x = [gutter];
    for (const width of columns) x.push(x.at(-1) + width);
    plane.style.width = x.at(-1) + "px";
    rendered = null;
  }
  function paint({ r0, c0, r1, c1 }) {
    tracked = [];
    heads.replaceChildren(corner);
    body.replaceChildren();
    for (let c = c0; c <= c1; c++) tracked.push([head(heads, c, x), null, c]);
    for (let r = r0; r <= r1; r++) {
      const row = div(body, "row", "row");
      row.dataset.row = r;
      row.setAttribute("aria-rowindex", r + 2);
      row.style.top = top(r) + "px";
      row.classList.toggle("tg-even", r % 2 === 1);
      const number = div(row, "index", "rowheader");
      number.title = "Select row";
      number.textContent = r + 1;
      tracked.push([number, r, null]);
      for (let c = c0; c <= c1; c++) tracked.push([cell(row, current(), r, c, id, x), r, c]);
    }
  }
  // Keep a halo of real DOM cells around the viewport. Selection and editor
  // live outside the recycled rows, so scrolling cannot interrupt an edit.
  function windowRows() {
    const left = port.scrollLeft,
      scroll = port.scrollTop;
    const c0 = colAt(left + gutter, x),
      c1 = colAt(left + port.clientWidth, x);
    const r0 = Math.max(0, Math.floor(scroll / rowHeight)),
      r1 = Math.min(MAX_ROWS - 1, Math.floor((scroll + port.clientHeight) / rowHeight));
    if (rendered && inside(rendered, r0, c0) && inside(rendered, r1, c1)) return false;
    rendered = {
      r0: Math.max(r0 - 8, 0),
      c0: Math.max(c0 - 3, 0),
      r1: Math.min(MAX_ROWS - 1, r1 + 8),
      c1: Math.min(MAX_COLS - 1, c1 + 3),
    };
    paint(rendered);
    return true;
  }
  function outline(node, { r0, c0, r1, c1 }) {
    box(node, x[c0], x[c1 + 1] - x[c0]);
    node.style.top = top(r0) + "px";
    node.style.height = (r1 - r0 + 1) * rowHeight + "px";
  }
  // Native overlay scrollbars can intercept the grip even when invisible.
  // Move it in from the affected edge only while that corner is in view.
  function grip({ r1, c1 }) {
    const bottom = port.scrollTop + port.clientHeight - top(r1 + 1);
    const right = port.scrollLeft + port.clientWidth - x[c1 + 1];
    handle.style.bottom = bottom >= 0 && bottom < 18 ? "9px" : "";
    handle.style.right = right >= 0 && right < 18 ? "9px" : "";
  }
  function refresh() {
    const model = current();
    if (!model) return;
    if (sheet?.id !== model.sheet.id) layout();
    if (sheet?.rows !== model.sheet.rows) rendered = null;
    sheet = model.sheet;
    windowRows();
    highlight(tracked, model);
    outline(selection, model.range);
    grip(model.range);
    const { r, c } = model.active;
    if (inside(rendered, r, c)) port.setAttribute("aria-activedescendant", id + address(r, c));
    else port.removeAttribute("aria-activedescendant");
  }
  function reveal({ r, c }) {
    const left = axisScroll(port.scrollLeft, x[c], x[c + 1], gutter, port.clientWidth);
    const scroll = axisScroll(port.scrollTop, top(r), top(r + 1), rowHeight, port.clientHeight);
    if (left === port.scrollLeft && scroll === port.scrollTop) return;
    port.scrollTo(left, scroll);
    refresh();
  }
  function at(px, py) {
    const rect = port.getBoundingClientRect();
    const dx = px - rect.left,
      dy = py - rect.top;
    const c = colAt(port.scrollLeft + Math.max(gutter, dx), x);
    const r = clamp(Math.floor((port.scrollTop + Math.max(rowHeight, dy) - rowHeight) / rowHeight), 0, MAX_ROWS - 1);
    return { r, c };
  }
  function resize(c, width) {
    sizes[sheet.id][c] = clamp(Math.round(width ?? autoWidth(current(), c)), 54, 480);
    layout();
    refresh();
  }
  function placeInput({ r, c }) {
    const textWidth = Math.min(320, 24 + input.value.length * 8);
    const width = Math.min(Math.max(textWidth, x[c + 1] - x[c]), port.clientWidth - gutter);
    box(input, Math.min(x[c], port.scrollLeft + port.clientWidth - width), width);
    input.style.height = rowHeight + "px";
    const height = clamp(input.scrollHeight + 4, rowHeight, Math.min(144, port.clientHeight - rowHeight));
    input.style.height = height + "px";
    input.style.top = Math.min(top(r), port.scrollTop + port.clientHeight - height) + "px";
  }
  function preview(range, reference = false) {
    guide.classList.toggle("tg-reference", reference);
    guide.hidden = !range;
    if (range) outline(guide, range);
  }
  const observer = new ResizeObserver(() => refresh());
  observer.observe(port);
  port.onscroll = () => {
    if (!sheet) return;
    if (windowRows()) refresh();
    else grip(current().range);
  };
  return {
    refresh,
    reveal,
    at,
    resize,
    preview,
    input,
    placeInput,
    width: (c) => x[c + 1] - x[c],
    page: () => Math.max(1, Math.floor(port.clientHeight / rowHeight) - 1),
    destroy: () => observer.disconnect(),
  };
}
