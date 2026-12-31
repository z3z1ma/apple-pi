import { MAX_COLS, MAX_ROWS, MAX_CELL } from "./tables-limits.js";

// Faults live outside the cell value domain: even the text '#REF!' can be data.
export const fault = Object.freeze({
  ref: Symbol("#REF!"),
  parse: Symbol("#PARSE!"),
  name: Symbol("#NAME?"),
  value: Symbol("#VALUE!"),
  num: Symbol("#NUM!"),
  zero: Symbol("#DIV/0!"),
  cycle: Symbol("#CYCLE!"),
  limit: Symbol("#LIMIT!"),
});
export function inside(r, c) {
  return Number.isInteger(r) && Number.isInteger(c) && r >= 0 && c >= 0 && r < MAX_ROWS && c < MAX_COLS;
}
export function label(c) {
  if (!inside(0, c)) return "#REF!";
  let s = "";
  do {
    s = String.fromCharCode(65 + (c % 26)) + s;
    c = Math.floor(c / 26) - 1;
  } while (c >= 0);
  return s;
}
export function address(r, c) {
  return inside(r, c) ? label(c) + (r + 1) : "#REF!";
}
const refPattern = /^(\$?)([A-Z]+)(\$?)([0-9]+)$/i;
function reference(m) {
  if (m[4].startsWith("0")) return null;
  let c = 0;
  for (const ch of m[2].toUpperCase()) c = 26 * c + ch.charCodeAt(0) - 64;
  const r = Number(m[4]) - 1;
  return inside(r, c - 1) ? { r, c: c - 1 } : null;
}
export function parseAddress(text) {
  if (typeof text !== "string") return null;
  const m = refPattern.exec(text.trim());
  return m ? reference(m) : null;
}

const token =
  /\s+|"(?:[^"]|"")*"|#REF!|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|[a-z_$][a-z0-9_.$]*|<>|<=|>=|[+\-*/^%&=<>:,()]/iy;
function* scan(raw) {
  let at = 1;
  while (at < raw.length) {
    token.lastIndex = at;
    const found = token.exec(raw);
    if (!found) throw fault.parse;
    const text = found[0];
    if (text.trim()) yield { at, text };
    at += text.length;
  }
}
function shifted(m, dr, dc) {
  const ref = reference(m);
  if (!ref) return "#REF!";
  const r = ref.r + (m[3] ? 0 : dr),
    c = ref.c + (m[1] ? 0 : dc);
  if (!inside(r, c)) return "#REF!";
  const col = m[2] === m[2].toLowerCase() ? label(c).toLowerCase() : label(c);
  return m[1] + col + m[3] + (r + 1);
}
// Rewrite only reference tokens, leaving literal strings, exponents, whitespace
// and dollar anchors intact. Never partially rewrite a lexically invalid input.
export function shiftFormula(raw, dr, dc) {
  if (!raw.startsWith("=") || (!dr && !dc)) return raw;
  let copy = "",
    last = 0;
  try {
    for (const { at, text } of scan(raw)) {
      const m = refPattern.exec(text);
      if (!m) continue;
      const end = at + text.length;
      if (/^\s*\(/.test(raw.slice(end))) continue;
      copy += raw.slice(last, at) + shifted(m, dr, dc);
      last = end;
    }
  } catch (err) {
    if (err === fault.parse) return raw;
    throw err;
  }
  return copy + raw.slice(last);
}
const precedence = new Map(
  Object.entries({
    "=": 1,
    "<>": 1,
    "<": 1,
    ">": 1,
    "<=": 1,
    ">=": 1,
    "&": 2,
    "+": 3,
    "-": 3,
    "*": 4,
    "/": 4,
    "^": 6,
    "%": 7,
  }),
);
function literal(text) {
  if (text.startsWith('"')) return { kind: "literal", value: text.slice(1, -1).replaceAll('""', '"') };
  if (/^[0-9.]/.test(text)) return { kind: "literal", value: Number(text) };
  const word = text.toUpperCase();
  if (word === "TRUE" || word === "FALSE") return { kind: "literal", value: word === "TRUE" };
  if (/^[a-z_]/i.test(text)) return { kind: "unknown" };
  throw fault.parse;
}
function cell(text) {
  const p = parseAddress(text);
  return p ? p.r * MAX_COLS + p.c : -1;
}
function isCell(text = "") {
  return text.toUpperCase() === "#REF!" || refPattern.test(text);
}
function branch(kind, op, args) {
  let height = 1;
  for (const arg of args) height = Math.max(height, (arg.height ?? 0) + 1);
  if (height > 80) throw fault.limit;
  return { kind, op, args, height };
}
// Closed expression grammar. Calls carry a name, not a JS property or source
// string; ranges are two cell addresses, not arbitrary expressions.
export function parse(raw) {
  if (raw.length > MAX_CELL) throw fault.limit;
  const parts = [];
  for (const { text } of scan(raw)) {
    if (parts.length >= 512) throw fault.limit;
    parts.push(text);
  }
  let pos = 0;
  function take(expected) {
    if (parts[pos] !== expected) return false;
    pos++;
    return true;
  }
  function mustClose() {
    if (!take(")")) throw fault.parse;
  }
  function call(name, depth) {
    const args = [];
    if (!take(")")) {
      do {
        args.push(expression(0, depth + 1));
      } while (take(","));
      mustClose();
    }
    return branch("call", name.toUpperCase(), args);
  }
  function atom(depth) {
    const text = parts[pos++];
    if (!text) throw fault.parse;
    if (text === "+" || text === "-") return branch("unary", text, [expression(5, depth + 1)]);
    if (text === "(") {
      const value = expression(0, depth + 1);
      mustClose();
      return value;
    }
    if (/^[a-z_]/i.test(text) && take("(")) return call(text, depth);
    if (!isCell(text)) return literal(text);
    const start = cell(text);
    if (!take(":")) return { kind: "ref", start };
    if (!isCell(parts[pos])) throw fault.parse;
    return { kind: "range", start, end: cell(parts[pos++]) };
  }
  function expression(min, depth) {
    if (depth > 80) throw fault.limit;
    let left = atom(depth);
    while (precedence.get(parts[pos]) >= min) {
      const op = parts[pos++];
      if (op === "%") left = branch("unary", op, [left]);
      else {
        const right = expression(precedence.get(op) + (op === "^" ? 0 : 1), depth + 1);
        left = branch("binary", op, [left, right]);
      }
    }
    return left;
  }
  const root = expression(0, 0);
  if (pos !== parts.length) throw fault.parse;
  return root;
}
