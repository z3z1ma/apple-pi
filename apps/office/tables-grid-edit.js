import { MAX_COLS, MAX_ROWS, MAX_CHARS, parseTable, printTable } from "./tables-book.js";
import { localId } from "./workspace.js";
import { shiftFormula, address } from "./tables-formula.js";

export const bounds = (a, b = a) => ({
  r0: Math.min(a.r, b.r),
  c0: Math.min(a.c, b.c),
  r1: Math.max(a.r, b.r),
  c1: Math.max(a.c, b.c),
});
export const inside = ({ r0, c0, r1, c1 }, r, c) => r >= r0 && r <= r1 && c >= c0 && c <= c1;
const mime = "application/x-apple-pi-tables";
function rectangle({ r0, c0, r1, c1 }, read) {
  return Array.from({ length: r1 - r0 + 1 }, (_, r) =>
    Array.from({ length: c1 - c0 + 1 }, (_, c) => read(r + r0, c + c0)),
  );
}
function edits({ r0, c0, r1, c1 }, read) {
  const cells = [];
  let length = 0;
  for (let r = r0; r <= r1; r++)
    for (let c = c0; c <= c1; c++) {
      const raw = read(r, c);
      if (raw === undefined) continue;
      length += raw.length;
      if (length > MAX_CHARS) return null;
      cells.push({ r, c, raw });
    }
  return cells;
}
function translate(raw, dr, dc) {
  return raw.startsWith("=") ? shiftFormula(raw, dr, dc) : raw;
}
function repeatIndex(value, start, end) {
  const span = end - start + 1;
  return start + ((((value - start) % span) + span) % span);
}
export function rangeText({ r0, c0, r1, c1 }) {
  return r0 === r1 && c0 === c1 ? address(r0, c0) : `${address(r0, c0)}:${address(r1, c1)}`;
}

// Clipboard text is always exported as display values. A matching private ticket
// lets this one workbook recover its own formulas without trusting pasted text.
export function gridEdits(current, store, actions) {
  function patch(batch) {
    if (batch === null) {
      actions.notice("Over 2 million characters. Select a smaller range.");
      return false;
    }
    const { raw } = current();
    return batch.length > 0 && (batch.every((item) => raw(item.r, item.c) === item.raw) || actions.patch(batch));
  }
  function clear() {
    patch(edits(current().range, () => ""));
  }
  function copy(event) {
    const { range, raw, display } = current();
    const clip = { range, rows: rectangle(range, raw) };
    if (event?.clipboardData) {
      const data = event.clipboardData;
      event.preventDefault();
      const values = rectangle(range, display);
      let total = 0;
      for (const row of values) for (const value of row) total += value.length;
      if (total > MAX_CHARS) return actions.notice("Over 2 million characters. Copy a smaller range.");
      data.setData("text/plain", printTable(values));
      clip.id = localId();
      try {
        data.setData(mime, clip.id);
      } catch {
        /* Some web views allow plain text only. */
      }
    }
    store.clip = clip;
    actions.notice(`Copied ${rangeText(range)}${event ? "" : " within Tables"}`);
  }
  function pasteRows(rows, from) {
    const { r0, c0 } = current().range;
    const r1 = r0 + rows.length - 1,
      c1 = c0 + Math.max(...rows.map((row) => row.length)) - 1;
    if (r1 >= MAX_ROWS || c1 >= MAX_COLS)
      return actions.notice("Paste would exceed the sheet. Choose a cell closer to A1.");
    if (r1 < r0 || c1 < c0) return;
    const range = { r0, c0, r1, c1 };
    const batch = edits(range, (r, c) => {
      const raw = rows[r - r0][c - c0] ?? "";
      return from ? translate(raw, r0 - from.r0, c0 - from.c0) : raw;
    });
    if (patch(batch)) actions.select(range, { r: r0, c: c0 });
  }
  function paste(text) {
    if (text === undefined) {
      const clip = store.clip;
      if (!clip) return actions.notice("Copy cells in Tables first, or paste text with ⌘V / Ctrl+V.");
      return pasteRows(clip.rows, clip.range);
    }
    let rows;
    try {
      rows = parseTable(text);
    } catch (error) {
      return actions.notice(error.message);
    }
    pasteRows(rows);
  }
  function pasteEvent(event) {
    const data = event.clipboardData;
    if (!data) return;
    event.preventDefault();
    const id = data.getData(mime);
    if (id && store.clip?.id === id) return paste();
    const text = data.getData("text/plain");
    if (text) paste(text);
    else actions.notice("No text to paste.");
  }
  function extend(target) {
    const { range, raw, active } = current();
    const batch = edits(target, (r, c) => {
      if (inside(range, r, c)) return;
      const sr = repeatIndex(r, range.r0, range.r1),
        sc = repeatIndex(c, range.c0, range.c1);
      return translate(raw(sr, sc), r - sr, c - sc);
    });
    // Keep the anchor on the opposite edge after filling up or left, so
    // Shift+Arrow can continue from the newly filled edge.
    if (patch(batch))
      actions.select(target, {
        r: target.r0 < range.r0 ? range.r1 : target.r1 > range.r1 ? range.r0 : active.r,
        c: target.c0 < range.c0 ? range.c1 : target.c1 > range.c1 ? range.c0 : active.c,
      });
  }
  function fill(direction) {
    const { range, raw } = current(),
      { r0, c0, r1, c1 } = range;
    const down = direction === "down";
    if (down ? r0 === r1 : c0 === c1)
      return actions.notice(`Select at least two ${down ? "rows" : "columns"} to fill ${direction}.`);
    const target = { ...range, r0: r0 + Number(down), c0: c0 + Number(!down) };
    patch(edits(target, (r, c) => (down ? translate(raw(r0, c), r - r0, 0) : translate(raw(r, c0), 0, c - c0))));
  }
  return { clear, copy, paste, pasteEvent, fill, extend };
}
