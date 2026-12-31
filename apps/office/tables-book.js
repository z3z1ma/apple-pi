import { MAX_SHEETS, checkCell, checkSize, checkTotal } from "./tables-limits.js";
export { MAX_ROWS, MAX_COLS, MAX_SHEETS, MAX_CELL, MAX_CHARS } from "./tables-limits.js";
export { parseTable, printTable } from "./tables-delimited.js";

// Sheets are immutable. An edit copies only the touched rows; chart and import
// metadata are owned by the snapshot, never aliases of an editor's scratch state.
function freezeTree(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value)) freezeTree(item);
  }
  return value;
}
function rowSize(row) {
  return row.reduce((size, raw) => size + raw.length, 0);
}
function ownRows(rows) {
  if (!Array.isArray(rows)) throw new Error("Expected rows of cells.");
  checkSize(rows.length, 0);
  let total = 0;
  return Object.freeze(
    Array.from(rows, (row) => {
      if (!Array.isArray(row)) throw new Error("Expected a row of cells.");
      checkSize(0, row.length);
      const cells = Array.from(row, checkCell);
      total += rowSize(cells);
      checkTotal(total);
      return Object.freeze(cells);
    }),
  );
}
function sameRow(a, b) {
  return a.length === b.length && a.every((cell, i) => cell === b[i]);
}
function checkIndex(index) {
  if (!Number.isInteger(index) || index < 0) throw new Error("Invalid cell address.");
}
function editRows(rows, edits) {
  const changed = new Map();
  for (const { r, c, raw } of edits) {
    checkIndex(r);
    checkIndex(c);
    checkSize(r + 1, c + 1);
    checkCell(raw);
    const row = changed.get(r) ?? [...(rows[r] ?? [])];
    if ((row[c] ?? "") === raw) continue;
    while (row.length < c) row.push("");
    row[c] = raw;
    changed.set(r, row);
  }
  return applyRows(rows, changed);
}
function applyRows(rows, changed) {
  const next = rows.slice();
  let cost = 0;
  for (const [r, row] of changed) {
    const old = rows[r] ?? [];
    while (row.length > old.length && row.at(-1) === "") row.pop();
    if (sameRow(old, row)) continue;
    while (next.length < r) next.push(Object.freeze([]));
    next[r] = Object.freeze(row);
    cost += rowSize(old) + rowSize(row) + row.length * 8;
  }
  if (!cost) return null;
  checkTotal(next.reduce((size, row) => size + rowSize(row), 0));
  return { rows: Object.freeze(next), cost };
}
function cleanName(name) {
  const text = name.trim();
  if (!text || text.length > 64 || /\p{Cc}/u.test(text))
    throw new Error("Use 1–64 visible characters for the sheet name.");
  return text;
}
function taken(sheets, name, except) {
  const key = name.normalize().toLowerCase();
  return sheets.some((sheet) => sheet.id !== except && sheet.name.normalize().toLowerCase() === key);
}
function newName(sheets, name) {
  const stem = cleanName(name ?? "Sheet 1");
  let result = stem,
    n = 1;
  while (taken(sheets, result)) {
    const suffix = ` ${++n}`;
    const prefix = name == null ? "Sheet" : stem.slice(0, 64 - suffix.length).toWellFormed();
    result = prefix + suffix;
  }
  return result;
}
function makeSheet(id, name, rows, meta) {
  return Object.freeze({
    id,
    name,
    rows: ownRows(rows),
    meta: freezeTree(structuredClone(meta)),
    charts: Object.freeze([]),
  });
}
function sheetCost(sheet) {
  return (
    sheet.rows.reduce((n, row) => n + rowSize(row) + row.length * 8, 0) +
    JSON.stringify(sheet.meta).length +
    JSON.stringify(sheet.charts).length
  );
}

// A selection is not an edit. History remembers both sides of a transaction,
// so switching tabs between undo and redo still lands on the right sheet.
function history() {
  const past = [],
    future = [];
  function step(from, to) {
    const item = from.pop();
    if (item) to.push(item);
    return item;
  }
  return {
    get canUndo() {
      return !!past.length;
    },
    get canRedo() {
      return !!future.length;
    },
    push(before, after, cost) {
      future.length = 0;
      past.push({ before, after, cost });
      let weight = past.reduce((n, item) => n + item.cost, 0);
      while (past.length > 1 && (past.length > 100 || weight > 12000000)) weight -= past.shift().cost;
    },
    undo: () => step(past, future)?.before,
    redo: () => step(future, past)?.after,
  };
}
export function createBook() {
  let serial = 1;
  const initial = makeSheet("1", "Sheet 1", [], null);
  let current = { sheets: Object.freeze([initial]), sheet: initial };
  const log = history();
  function commit(sheets, sheet, cost) {
    const next = { sheets: Object.freeze(sheets), sheet };
    log.push(current, next, cost);
    current = next;
    return true;
  }
  function change(fields, cost = 0) {
    const next = Object.freeze({ ...current.sheet, ...fields });
    return commit(
      current.sheets.map((sheet) => (sheet === current.sheet ? next : sheet)),
      next,
      cost,
    );
  }
  function restore(snapshot) {
    if (!snapshot) return false;
    current = snapshot;
    return true;
  }
  return Object.freeze({
    get sheets() {
      return current.sheets;
    },
    get sheet() {
      return current.sheet;
    },
    get active() {
      return current.sheet.id;
    },
    get canUndo() {
      return log.canUndo;
    },
    get canRedo() {
      return log.canRedo;
    },
    undo: () => restore(log.undo()),
    redo: () => restore(log.redo()),
    select(id) {
      const sheet = current.sheets.find((s) => s.id === id);
      if (!sheet) throw new Error("Sheet no longer exists.");
      if (sheet === current.sheet) return false;
      current = { ...current, sheet };
      return true;
    },
    add(name, rows = [], meta = null) {
      if (current.sheets.length >= MAX_SHEETS) throw new Error(`Limit: ${MAX_SHEETS} sheets. Remove a sheet first.`);
      const sheet = makeSheet(String(++serial), newName(current.sheets, name), rows, meta);
      return commit([...current.sheets, sheet], sheet, sheetCost(sheet));
    },
    remove() {
      const { sheets, sheet } = current;
      if (sheets.length === 1) throw new Error("Keep at least one sheet.");
      const next = sheets.filter((s) => s !== sheet);
      return commit(next, next[sheets.indexOf(sheet)] ?? next.at(-1), sheetCost(sheet));
    },
    rename(name) {
      const text = cleanName(name);
      if (text === current.sheet.name) return false;
      if (taken(current.sheets, text, current.sheet.id)) throw new Error("Choose a different sheet name.");
      return change({ name: text });
    },
    patch(edits) {
      const update = editRows(current.sheet.rows, edits);
      return update ? change({ rows: update.rows }, update.cost) : false;
    },
    replace(rows, meta = null) {
      const old = current.sheet;
      const next = { rows: ownRows(rows), meta: freezeTree(structuredClone(meta)) };
      if (
        old.meta === meta &&
        old.rows.length === next.rows.length &&
        next.rows.every((row, r) => sameRow(row, old.rows[r]))
      )
        return false;
      return change(next, sheetCost(old) + sheetCost({ ...old, ...next }));
    },
    charts(charts) {
      if (!Array.isArray(charts)) throw new Error("Expected charts.");
      const old = JSON.stringify(current.sheet.charts),
        next = JSON.stringify(charts);
      if (old === next) return false;
      return change({ charts: freezeTree(structuredClone(charts)) }, old.length + next.length);
    },
  });
}
