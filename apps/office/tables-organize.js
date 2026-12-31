import { el, button } from "./panes.js";
import { dialog, field, extent } from "./tables-dialog.js";
import { bounds } from "./tables-grid-edit.js";
import { address, label } from "./tables-formula.js";
import { MAX_CHARS, MAX_CELL } from "./tables-book.js";
import "./tables-organize.css";

function options(items) {
  const node = el("select", "");
  for (const [value, name] of items) node.add(new Option(name, value));
  return node;
}
function used(rows) {
  let r1 = 0,
    c1 = 0;
  for (const [r, row] of rows.entries()) {
    const c = row.findLastIndex(Boolean);
    if (c < 0) continue;
    r1 = r;
    c1 = Math.max(c, c1);
  }
  return { r0: 0, c0: 0, r1, c1 };
}
function columns({ model, range, header }, select, any) {
  const current = select.value;
  select.replaceChildren();
  if (any) select.add(new Option("Any column", ""));
  for (let c = range.c0; c <= range.c1; c++) {
    const text = header ? model.display(range.r0, c) : "";
    const name = text ? `${label(c)} · ${text.slice(0, 60)}` : `Column ${label(c)}`;
    select.add(new Option(name, String(c)));
  }
  if (Array.from(select.options).some((o) => o.value === current)) select.value = current;
}
function compare(a, b) {
  if (typeof a === typeof b) return typeof a === "string" ? a.localeCompare(b) : Number(a) - Number(b);
  if (typeof a === "number") return -1;
  if (typeof b === "number") return 1;
  return typeof a === "string" ? -1 : 1;
}
function order(model, c, direction) {
  return (r, s) => {
    const x = model.value(r, c),
      y = model.value(s, c);
    if (x === "" || y === "") return Number(x === "") - Number(y === "");
    return compare(x, y) * direction;
  };
}
function include(model, r, c, op, test) {
  const value = model.display(r, c).toLowerCase();
  if (op === "contains") return value.includes(test);
  if (op === "equal") return value === test;
  if (op === "empty") return !value;
  const n = model.value(r, c);
  if (typeof n !== "number") return false;
  return op === "above" ? n > Number(test) : n < Number(test);
}
function keep({ model, range, by, op, test }, r) {
  if (!op) return true;
  const first = by === "" ? range.c0 : Number(by),
    last = by === "" ? range.c1 : first;
  for (let c = first; c <= last; c++) if (include(model, r, c, op, test)) return true;
  return false;
}
function matches(spec) {
  const rows = [];
  const { range, header, direction, model, sort } = spec;
  for (let r = range.r0 + Number(header); r <= range.r1; r++) if (keep(spec, r)) rows.push(r);
  if (direction) rows.sort(order(model, sort, direction));
  return rows;
}
// Sorting in place could detach committed chart addresses and record identities
// from their data. Materialize values on a new sheet, without executable input.
function literal(model, r, c) {
  if (model.error(r, c)) throw Error(`Fix or filter out the error at ${address(r, c)} first.`);
  const raw = model.raw(r, c);
  if (!raw.startsWith("=")) return raw;
  const v = model.value(r, c);
  if (typeof v === "string") return "'" + v;
  if (Number.isInteger(v) && !Number.isSafeInteger(v)) return v.toExponential();
  return String(v);
}
function snapshot({ model, range }, rows) {
  let size = 0;
  return rows.map((r) => {
    const cells = [];
    for (let c = range.c0; c <= range.c1; c++) {
      const text = literal(model, r, c);
      size += text.length;
      if (size > MAX_CHARS || text.length > MAX_CELL)
        throw Error("Values exceed the sheet or cell length limit. Choose a smaller range.");
      cells.push(text);
    }
    return cells;
  });
}
function metadata({ model, range, header, sort, direction, op, by }) {
  const { sheet } = model,
    meta = sheet.meta ?? {};
  const source = meta.source;
  const origin = source ? `Originally ${source.label}, ${source.asOf}. ${source.description}` : meta.origin;
  const notes = [`Values from ${JSON.stringify(sheet.name)} ${extent(range)}; not linked.`];
  if (op) notes.push(`Filtered on ${by === "" ? "any column" : label(Number(by))}.`);
  if (direction) notes.push(`Sorted by ${label(sort)} ${direction === 1 ? "ascending" : "descending"}.`);
  if (origin) notes.push(origin);
  return { derived: notes.join(" "), header, origin, overlap: source?.id === "budgets" || !!meta.overlap };
}
function preview(node, { model, range, header }, rows) {
  const table = el("table", "");
  for (const r of rows.slice(0, 5)) {
    const row = table.insertRow();
    if (header && r === range.r0) row.classList.add("tbo-header");
    for (let c = range.c0; c <= range.c1; c++) {
      const cell = row.insertCell();
      cell.textContent = model.display(r, c).slice(0, 180);
    }
  }
  node.replaceChildren(table);
}
function row(...nodes) {
  const box = el("div", "tbo-row");
  box.append(...nodes);
  return box;
}
function controls(body, model) {
  const all = used(model.sheet.rows);
  const scope = options([
    ["sheet", `Sheet · ${extent(all)}`],
    ["selection", `Selection · ${extent(model.range)}`],
  ]);
  const header = el("input", "");
  header.type = "checkbox";
  header.checked = !!(model.sheet.meta?.source || model.sheet.meta?.header);
  const pin = el("label", "tbo-pin");
  pin.append(header, "First row is a header");
  const sort = options([]),
    direction = options([
      ["0", "Original order"],
      ["1", "Ascending"],
      ["-1", "Descending"],
    ]);
  const by = options([]),
    op = options([
      ["", "No filter"],
      ["contains", "Contains"],
      ["equal", "Equals"],
      ["above", "Number >"],
      ["below", "Number <"],
      ["empty", "Is empty"],
    ]);
  const test = el("input", "");
  test.placeholder = "Filter value";
  test.setAttribute("aria-label", "Filter value");
  test.maxLength = 256;
  const keys = row(field("Filter in", by), field("Keep rows where", op));
  body.append(row(field("Copy from", scope), pin), row(field("Sort by", sort), field("Order", direction)), keys, test);
  return { all, scope, header, sort, direction, by, op, test };
}
function prompt(op, test) {
  if (!test.hidden && !test.value) return "Enter a filter value.";
  if (["above", "below"].includes(op.value) && (!test.value.trim() || !Number.isFinite(Number(test.value))))
    return "Enter a number.";
  return "";
}
function results(d, model, actions) {
  const args = controls(d.body, model);
  const { all, scope, header, sort, direction, by, op, test } = args;
  const sample = el("div", "tbo-preview"),
    summary = el("strong", "tbo-title");
  const hint = el("p", "", "A new sheet of values, not formulas. The original stays intact.");
  const save = button("Add Sheet", submit, "tb-primary");
  d.foot.append(save);
  d.body.append(summary, sample, hint);
  let spec, rows;
  function setup() {
    spec = { model, range: scope.value === "sheet" ? all : model.range, header: header.checked };
    columns(spec, sort, false);
    columns(spec, by, true);
    update();
  }
  function update() {
    save.disabled = true;
    d.status.textContent = "";
    test.hidden = !op.value || op.value === "empty";
    const error = prompt(op, test);
    if (error) {
      summary.textContent = error;
      sample.replaceChildren();
      return;
    }
    Object.assign(spec, {
      sort: Number(sort.value),
      direction: Number(direction.value),
      by: by.value,
      op: op.value,
      test: test.value.toLowerCase(),
    });
    rows = matches(spec);
    const n = rows.length;
    save.disabled = !n || !model.sheet.rows.length;
    if (header.checked) rows.unshift(spec.range.r0);
    summary.textContent = save.disabled
      ? "No data rows"
      : `${n} data row${n === 1 ? "" : "s"} · Preview${rows.length > 5 ? " of first 5 rows" : ""}`;
    preview(sample, spec, rows);
  }
  function submit() {
    if (model.sheet !== model.book.sheet) return d.close();
    let values;
    try {
      values = snapshot(spec, rows);
    } catch (error) {
      d.status.textContent = error.message;
      return;
    }
    const name = `${model.sheet.name.slice(0, 54).toWellFormed()} · Copy`;
    if (!actions.addSheet(name, values, metadata(spec))) {
      d.status.textContent = "Couldn’t add sheet. Check sheet limits.";
      return;
    }
    d.close();
    actions.focus();
  }
  for (const node of [sort, direction, by, op]) node.onchange = update;
  header.onchange = setup;
  scope.onchange = () => {
    if (model.sheet.meta?.source || model.sheet.meta?.header)
      header.checked = scope.value === "sheet" || model.range.r0 === 0;
    setup();
  };
  test.oninput = update;
  setup();
}
function search(model, query, formulas) {
  const found = [];
  if (!query) return found;
  for (const [r, row] of model.sheet.rows.entries()) {
    for (let c = 0; c < row.length; c++) {
      const value = formulas ? row[c] : model.display(r, c);
      if (value.toLowerCase().includes(query)) found.push({ r, c });
    }
  }
  return found;
}
function snippet(text, query) {
  const start = Math.max(0, text.toLowerCase().indexOf(query) - 20);
  return (start ? "…" : "") + text.slice(start, start + 180);
}
function find(d, model, actions) {
  const input = el("input", "");
  input.placeholder = "Search this sheet";
  input.setAttribute("aria-label", input.placeholder);
  const mode = options([
    ["values", "Values"],
    ["raw", "Raw cells & formulas"],
  ]);
  mode.setAttribute("aria-label", "Search in");
  const list = el("div", "tbo-found");
  const previous = button("Previous", () => page(-1)),
    next = button("Next", () => page(1));
  const count = el("strong", "tbo-count");
  count.role = "status";
  const pages = row(count, previous, next);
  d.body.append(row(input, mode), list, pages);
  let hits = [],
    query = "",
    offset = 0;
  function go(cell) {
    if (!cell || model.sheet !== model.book.sheet) return;
    d.close();
    actions.select(bounds(cell));
    actions.focus();
  }
  function page(delta) {
    offset += delta * 25;
    const group = hits.slice(offset, offset + 25);
    previous.disabled = offset === 0;
    next.disabled = offset + 25 >= hits.length;
    count.textContent = hits.length ? `${offset + 1}–${offset + group.length} of ${hits.length}` : "No matches";
    list.replaceChildren();
    list.scrollTop = 0;
    for (const cell of group) {
      const { r, c } = cell;
      const b = button("", () => go(cell));
      const text = mode.value === "raw" ? model.raw(r, c) : model.display(r, c);
      b.append(el("b", "", address(r, c)), el("bdi", "", snippet(text, query)));
      list.append(b);
    }
  }
  function update() {
    offset = 0;
    query = input.value.toLowerCase();
    hits = search(model, query, mode.value === "raw");
    page(0);
    if (!query) count.textContent = "Type to find a cell";
  }
  input.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) go(hits[offset]);
  };
  mode.onchange = input.oninput = update;
  update();
  input.focus();
}
export function organize(ui, actions, model, searching = false) {
  const d = dialog(ui, "organize", "Organize");
  d.box.classList.add("tbo");
  const sort = button("Sort & Filter", () => mode(false)),
    lookup = button("Find", () => mode(true));
  const nav = row(sort, lookup);
  d.box.insertBefore(nav, d.body);
  function mode(useSearch) {
    sort.setAttribute("aria-pressed", String(!useSearch));
    lookup.setAttribute("aria-pressed", String(useSearch));
    d.body.replaceChildren();
    d.foot.replaceChildren(d.cancel);
    d.status.textContent = "";
    if (useSearch) find(d, model, actions);
    else results(d, model, actions);
  }
  d.show();
  mode(searching);
}
