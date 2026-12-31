export const MAX_ROWS = 1000,
  MAX_COLS = 52,
  MAX_SHEETS = 20,
  MAX_CELL = 8192,
  MAX_CHARS = 2000000;

export function checkSize(rows, cols) {
  if (rows > MAX_ROWS || cols > MAX_COLS)
    throw new Error(`A sheet can hold up to ${MAX_ROWS} rows × ${MAX_COLS} columns.`);
}
export function checkLength(length) {
  if (length > MAX_CELL) throw new Error(`Each cell can hold up to ${MAX_CELL} characters.`);
}
export function checkCell(raw) {
  if (typeof raw !== "string") throw new Error("Cell input must be text.");
  checkLength(raw.length);
  if (raw.includes("\0")) throw new Error("Remove null characters before importing.");
  return raw;
}
export function checkTotal(total) {
  if (total > MAX_CHARS) throw new Error("A sheet can hold up to 2 million characters.");
}
