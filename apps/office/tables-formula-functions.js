import { MAX_CELL } from "./tables-limits.js";
import { fault } from "./tables-formula-parser.js";

const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?%?$/i;
export function finite(n) {
  if (!Number.isFinite(n)) throw fault.num;
  return n === 0 ? 0 : n;
}
function readNumber(s) {
  return s.endsWith("%") ? Number(s.slice(0, -1)) / 100 : Number(s);
}
export function input(raw) {
  if (raw === "") return null;
  if (raw.startsWith("'")) return raw.slice(1);
  const s = raw.trim();
  if (/^true$/i.test(s)) return true;
  if (/^false$/i.test(s)) return false;
  if (!numeric.test(s)) return raw;
  const n = readNumber(s);
  // Don't silently round long identifiers typed or pasted as text.
  if (!Number.isFinite(n) || (/^\d+$/.test(s) && !Number.isSafeInteger(n))) return raw;
  return n;
}
export function print(v) {
  if (v === null) return "";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "symbol") return v.description;
  return String(v);
}
function number(v) {
  if (typeof v !== "string") return Number(v);
  const text = v.trim();
  if (!numeric.test(text)) throw fault.value;
  return finite(readNumber(text));
}
export function truth(v) {
  if (typeof v !== "string") return Boolean(v);
  if (/^true$/i.test(v)) return true;
  if (/^false$/i.test(v)) return false;
  throw fault.value;
}
export function unary(op, v) {
  const n = number(v);
  if (op === "-") return -n;
  if (op === "%") return n / 100;
  return n;
}
function magnitude(v) {
  if (typeof v === "boolean") return 2;
  return typeof v === "string" ? 1 : 0;
}
function comparable(v, other) {
  if (typeof v === "string") return v.toUpperCase();
  if (v !== null) return v;
  if (typeof other === "string") return "";
  if (typeof other === "boolean") return false;
  return 0;
}
function order(a, b) {
  const x = comparable(a, b),
    y = comparable(b, a);
  return ordered(x, y);
}
function ordered(x, y) {
  if (x === y) return 0;
  if (typeof x !== typeof y) return magnitude(x) - magnitude(y);
  return x < y ? -1 : 1;
}
const comparisons = new Map(
  Object.entries({
    "=": (v) => v === 0,
    "<>": (v) => v !== 0,
    "<": (v) => v < 0,
    ">": (v) => v > 0,
    "<=": (v) => v <= 0,
    ">=": (v) => v >= 0,
  }),
);
// A criterion is data, not a nested expression or a regular expression.
// Text is literal (including * and ?); an optional leading comparison
// operator can compare numbers, e.g. ">=25%".
export function criterion(value) {
  const prefix = typeof value === "string" ? /^(?:<>|<=|>=|[=<>])/.exec(value)?.[0] : "";
  const op = prefix || "=";
  const raw = prefix ? value.slice(prefix.length) : value;
  const target = typeof raw === "string" ? input(raw) : raw;
  const text = typeof raw === "string" ? raw.toUpperCase() : raw;
  const literal = op === "=" || op === "<>" || typeof target === "string";
  const test = comparisons.get(op);
  return (current) => {
    if (raw === "" || raw === null) return test(current === null || current === "" ? 0 : 1);
    if (current === null) return false;
    const rhs = literal && typeof current === "string" ? text : target;
    if (typeof current !== typeof rhs) return op === "<>";
    return test(ordered(comparable(current, rhs), rhs));
  };
}
function arithmetic(op, x, y) {
  if (op === "+") return x + y;
  if (op === "-") return x - y;
  if (op === "*") return x * y;
  if (op === "^") {
    if (x === 0 && y < 0) throw fault.zero;
    return x ** y;
  }
  if (y === 0) throw fault.zero;
  return x / y;
}
export function binary(op, a, b) {
  if (op === "&") {
    const s = print(a) + print(b);
    if (s.length > MAX_CELL) throw fault.limit;
    return s;
  }
  const compare = comparisons.get(op);
  if (compare) return compare(order(a, b));
  return finite(arithmetic(op, number(a), number(b)));
}
function exponent(n, places) {
  const [base, exp = "0"] = String(n).split("e");
  return Number(base + "e" + (Number(exp) + places));
}
function round(x, places = 0) {
  if (!Number.isInteger(places) || Math.abs(places) > 308) throw fault.num;
  const n = exponent(Math.abs(x), places);
  if (!Number.isFinite(n)) return x;
  return Math.sign(x) * exponent(Math.round(n), -places);
}
function mod(x, y) {
  if (y === 0) throw fault.zero;
  const rem = x % y;
  return rem && Math.sign(rem) !== Math.sign(y) ? rem + y : rem;
}
const functions = new Map(
  Object.entries({
    ABS: [1, 1, (x) => Math.abs(number(x))],
    SQRT: [1, 1, (x) => Math.sqrt(number(x))],
    ROUND: [1, 2, (x, n) => round(number(x), n === undefined ? 0 : number(n))],
    MOD: [2, 2, (x, y) => mod(number(x), number(y))],
    NOT: [1, 1, (x) => !truth(x)],
    LEN: [1, 1, (x) => Array.from(print(x)).length],
  }),
);
export function scalar(name, values) {
  const fn = functions.get(name);
  if (!fn) throw fault.name;
  const [lo, hi, apply] = fn;
  if (values.length < lo || values.length > hi) throw fault.value;
  const result = apply(...values);
  return typeof result === "number" ? finite(result) : result;
}

// Fold a range in row order without allocating an array of its contents.
// Blank cells, text and booleans are distinct from numeric zero.
export const aggregates = new Set(["SUM", "AVERAGE", "AVG", "COUNT", "COUNTA", "MIN", "MAX", "PRODUCT", "AND", "OR"]);
export function accumulator(name) {
  const logical = name === "AND" || name === "OR";
  let count = 0,
    result;
  function accept(v) {
    if (v === null) return;
    if (name === "COUNTA") {
      count++;
      return;
    }
    if (logical) {
      if (typeof v === "string") return;
      if (name === "AND") result = (result ?? true) && Boolean(v);
      else result = Boolean(result || v);
    } else {
      if (typeof v !== "number") return;
      result = combine(name, result, v);
    }
    count++;
  }
  function finish() {
    if (name === "COUNT" || name === "COUNTA") return count;
    if (name === "AVG" || name === "AVERAGE") {
      if (!count) throw fault.zero;
      return finite(result / count);
    }
    if (logical) {
      if (!count) throw fault.value;
      return result;
    }
    return finite(result ?? 0);
  }
  return { accept, finish };
}
function combine(name, a, b) {
  if (a === undefined) return b;
  if (name === "MIN") return Math.min(a, b);
  if (name === "MAX") return Math.max(a, b);
  if (name === "PRODUCT") return a * b;
  return a + b;
}
