import { MAX_CHARS, checkSize, checkTotal, checkCell, checkLength } from "./tables-limits.js";

function checkDelimiter(delimiter) {
  if (delimiter !== "," && delimiter !== "\t") throw new Error("Choose CSV or TSV.");
}
function quoted(text, start) {
  let value = "",
    i = start + 1;
  while (i < text.length) {
    checkLength(value.length);
    const end = text.indexOf('"', i);
    if (end === -1) break;
    value += text.slice(i, end);
    if (text[end + 1] !== '"') return { value, at: end + 1 };
    value += '"';
    i = end + 2;
  }
  throw new Error("Unclosed quoted field. Double quotes inside a quoted field.");
}
function separator(ch, delimiter) {
  return ch === delimiter || ch === "\n" || ch === "\r";
}
function field(text, start, delimiter) {
  if (text[start] === '"') return quoted(text, start);
  let at = start;
  while (at < text.length && !separator(text[at], delimiter)) at++;
  return { value: text.slice(start, at), at };
}
// External text is never a formula by default. Escape an incoming apostrophe
// as well: otherwise the formula engine would eat the first character.
function input(value, allowFormulas) {
  return checkCell(allowFormulas !== true && /^\s*[=']/u.test(value) ? `'${value}` : value);
}
function advance(text, at) {
  return text[at] === "\r" && text[at + 1] === "\n" ? at + 2 : at + 1;
}
export function parseTable(text, delimiter = "\t", allowFormulas = false) {
  checkDelimiter(delimiter);
  if (text.length > MAX_CHARS * 3) throw new Error("Input too large. Paste a smaller table.");
  const rows = [[]];
  let pos = text.startsWith("\uFEFF") ? 1 : 0,
    total = 0;
  for (;;) {
    const row = rows.at(-1);
    checkSize(rows.length, row.length + 1);
    const { value, at } = field(text, pos, delimiter);
    const raw = input(value, allowFormulas);
    total += raw.length;
    checkTotal(total);
    row.push(raw);
    if (at === text.length) break;
    if (!separator(text[at], delimiter)) throw new Error(`Unexpected text after closing quote in row ${rows.length}.`);
    pos = advance(text, at);
    if (text[at] === delimiter) continue;
    if (pos === text.length) break;
    rows.push([]);
  }
  return rows;
}

// Export displayed values, not formulas. CSV quoting alone does not stop
// spreadsheet programs from interpreting formula-looking text on open.
function protectedText(value) {
  const text = String(value ?? "");
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?%?$/i.test(text)) return text;
  return /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]/u.test(text) ? `'${text}` : text;
}
function encode(value, delimiter) {
  const text = protectedText(value);
  return text.includes(delimiter) || /["\r\n\uFEFF]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
export function printTable(rows, delimiter = "\t") {
  checkDelimiter(delimiter);
  return rows.map((row) => row.map((value) => encode(value, delimiter)).join(delimiter) || '""').join("\r\n");
}
