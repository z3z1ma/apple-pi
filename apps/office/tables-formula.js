import { MAX_COLS, MAX_ROWS, MAX_CHARS } from "./tables-limits.js";
import { parse, inside, fault } from "./tables-formula-parser.js";
import {
  input,
  finite,
  print,
  unary,
  binary,
  truth,
  scalar,
  aggregates,
  accumulator,
  criterion,
} from "./tables-formula-functions.js";
export { address, label, parseAddress, shiftFormula } from "./tables-formula-parser.js";

function checked(value) {
  if (typeof value === "symbol") throw value;
  return value;
}
function rectangle({ kind, start, end = start }) {
  if (kind !== "range" && kind !== "ref") throw fault.value;
  if (start < 0 || end < 0) throw fault.ref;
  const a = start % MAX_COLS,
    b = end % MAX_COLS;
  const r = Math.floor(start / MAX_COLS),
    s = Math.floor(end / MAX_COLS);
  return { first: Math.min(r, s) * MAX_COLS + Math.min(a, b), width: Math.abs(a - b) + 1, height: Math.abs(r - s) + 1 };
}
function* range({ first, width, height }, ctx, accept, filter) {
  for (let r = 0; r < height; r++) {
    const base = first + r * MAX_COLS;
    for (let id = base; id < base + width; id++) {
      if (--ctx.visits < 0) throw fault.limit;
      const v = ctx.cells[id];
      const value = checked(v === undefined ? yield id : v);
      if (filter) yield* matching(filter, ctx, id, value, accept);
      else accept(value);
    }
  }
}
function* matching({ test, count, offset }, ctx, id, value, accept) {
  if (!test(result(value, ctx))) return;
  if (count) return accept(1);
  const v = ctx.cells[id + offset];
  accept(checked(v === undefined ? yield id + offset : v));
}
function* filtered(op, args, ctx) {
  const count = op === "COUNTIF";
  if (args.length < 2 || args.length > (count ? 2 : 3)) throw fault.value;
  const area = rectangle(args[0]);
  const target = args[2] ? rectangle(args[2]) : area;
  if (area.width !== target.width || area.height !== target.height) throw fault.value;
  const condition = yield* evaluate(args[1], ctx);
  const key = JSON.stringify([op, area.first, area.width, area.height, target.first, condition]);
  if (ctx.folds.has(key)) return ctx.folds.get(key);
  const test = criterion(condition);
  const { accept, finish } = accumulator("SUM");
  yield* range(area, ctx, accept, { test, count, offset: target.first - area.first });
  const total = finish();
  ctx.folds.set(key, total);
  return total;
}
// A copied formula often has the same anchored summary range in every row.
// Cache only completed folds: a cycle or interrupted fold is not a value.
function* fold(op, args, ctx) {
  const area = args.length === 1 && args[0].kind === "range" ? args[0] : null;
  const key = area && `${op}:${area.start}:${area.end}`;
  if (key && ctx.folds.has(key)) return ctx.folds.get(key);
  const { accept, finish } = accumulator(op);
  for (const arg of args) {
    if (arg.kind === "range") yield* range(rectangle(arg), ctx, accept);
    else accept(yield* evaluate(arg, ctx));
  }
  const result = finish();
  if (key) ctx.folds.set(key, result);
  return result;
}
function* conditional(args, ctx) {
  if (args.length < 2 || args.length > 3) throw fault.value;
  const when = truth(yield* evaluate(args[0], ctx));
  const branch = args[when ? 1 : 2];
  return branch ? yield* evaluate(branch, ctx) : false;
}
function* fallback(args, ctx) {
  if (args.length !== 2) throw fault.value;
  try {
    return yield* evaluate(args[0], ctx);
  } catch (err) {
    if (typeof err !== "symbol" || err === fault.cycle || err === fault.limit) throw err;
    return yield* evaluate(args[1], ctx);
  }
}
function* apply({ kind, op, args }, ctx) {
  if (op === "IF") return yield* conditional(args, ctx);
  if (op === "IFERROR") return yield* fallback(args, ctx);
  if (op === "COUNTIF" || op === "SUMIF") return yield* filtered(op, args, ctx);
  if (aggregates.has(op)) return yield* fold(op, args, ctx);
  const values = [];
  for (const arg of args) values.push(yield* evaluate(arg, ctx));
  if (kind === "binary") return binary(op, values[0], values[1]);
  return scalar(op, values);
}
function* evaluate(node, ctx) {
  let v;
  if (node.kind === "unknown") throw fault.name;
  if (node.kind === "literal") v = node.value;
  else if (node.kind === "unary") v = unary(node.op, yield* evaluate(node.args[0], ctx));
  else if (node.kind === "ref") {
    if (node.start < 0) throw fault.ref;
    v = ctx.cells[node.start];
    if (v === undefined) v = yield node.start;
  } else if (node.kind === "range") throw fault.value;
  else v = yield* apply(node, ctx);
  return result(v, ctx);
}
function result(v, ctx) {
  if (typeof v === "string") {
    ctx.text -= v.length;
    if (ctx.text < 0) throw fault.limit;
  }
  return typeof v === "number" ? finite(v) : checked(v);
}
function* formula(raw, ctx) {
  let depth = 0;
  try {
    const root = parse(raw);
    depth = 1 + (root.height ?? 0);
    ctx.depth += depth;
    if (ctx.depth > 16384) throw fault.limit;
    return (yield* evaluate(root, ctx)) ?? 0;
  } catch (err) {
    if (typeof err !== "symbol") throw err;
    return err;
  } finally {
    ctx.depth -= depth;
  }
}
// Each formula yields only when it actually needs an uncomputed dependency.
// Suspend that cell, not the JavaScript stack; cycle detection follows the
// active branch of IF rather than every reference in the source string.
function push(ctx, id) {
  const raw = ctx.rows[Math.floor(id / MAX_COLS)][id % MAX_COLS];
  ctx.cells[id] = fault.cycle;
  ctx.stack.push({ id, run: formula(raw, ctx) });
}
function solve(ctx, id) {
  push(ctx, id);
  let result;
  while (ctx.stack.length) {
    const current = ctx.stack.at(-1);
    const { value, done } = current.run.next(result);
    if (done) {
      ctx.stack.pop();
      result = ctx.cells[current.id] = value;
    } else if (ctx.stack.length >= 4096) result = fault.limit;
    else push(ctx, value);
  }
}
function load(rows, cells) {
  const formulas = [];
  for (const [r, row] of rows.entries()) {
    for (const [c, raw] of row.entries()) {
      const id = r * MAX_COLS + c;
      if (raw.startsWith("=")) {
        formulas.push(id);
        cells[id] = undefined;
      } else cells[id] = input(raw);
    }
  }
  return formulas;
}
const blank = Array.from({ length: MAX_ROWS * MAX_COLS }, () => null);
export function calculate(rows) {
  const cells = blank.slice();
  // Bound multiplicative work (overlapping ranges and expanding strings),
  // in addition to the workbook's own input limits.
  const ctx = { rows, cells, stack: [], depth: 0, folds: new Map(), visits: 8000000, text: MAX_CHARS * 8 };
  for (const id of load(rows, cells)) if (cells[id] === undefined) solve(ctx, id);
  const get = (r, c) => (inside(r, c) ? cells[r * MAX_COLS + c] : fault.ref);
  return {
    value(r, c) {
      const v = get(r, c);
      return typeof v === "symbol" ? "" : (v ?? "");
    },
    error(r, c) {
      const v = get(r, c);
      return typeof v === "symbol" ? v.description : "";
    },
    display(r, c) {
      return print(get(r, c));
    },
  };
}
