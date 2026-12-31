import { address, label } from "./tables-formula.js";
import { extent } from "./tables-dialog.js";
export function infer({ value }, range) {
  const { r0, c0, r1, c1 } = range;
  const text = (r, c) => typeof value(r, c) === "string" && value(r, c) !== "";
  const labels = c1 > c0 && text(r1, c0) && (text(r0, c0) || r1 > r0);
  const headers = r1 > r0 && text(r0, c0 + Number(labels));
  return { range, headers, labels };
}
function bounds({ range, headers, labels, type }) {
  const { r0, c0, r1, c1 } = range;
  const rows = r1 - r0 + 1 - Number(headers),
    cols = c1 - c0 + 1 - Number(labels);
  if (rows < 1 || cols < 1) return "Include at least one data row and one numeric column beyond the labels.";
  if (type === "donut" && (cols !== 1 || rows > 12)) return "For a donut, use one numeric series and up to 12 rows.";
  if (rows > 50 || cols > 5) return "Choose up to 50 rows and five numeric columns, plus optional headers and labels.";
  return "";
}
function caption(model, r, c, fallback) {
  if (model.error(r, c)) throw Error(`Fix ${model.error(r, c)} at ${address(r, c)} before charting.`);
  return String(model.display(r, c)) || fallback;
}
function readNumber(model, r, c, donut) {
  const value = model.value(r, c);
  if (model.error(r, c)) throw Error(`Fix ${model.error(r, c)} at ${address(r, c)} before charting.`);
  if (value === "") return null;
  if (!Number.isFinite(value)) throw Error(`${address(r, c)} is not a number. Use text only for headers or labels.`);
  if (donut && value < 0) throw Error(`Donut slices can’t be negative. Check ${address(r, c)} or choose Bar.`);
  return value;
}
function seriesFor(model, chart, c) {
  const { range, headers, type } = chart;
  const fallback = `Column ${label(c)}`;
  const name = headers ? caption(model, range.r0, c, fallback) : fallback;
  const values = [];
  for (let r = range.r0 + Number(headers); r <= range.r1; r++) values.push(readNumber(model, r, c, type === "donut"));
  if (values.every((v) => v === null))
    throw Error(`Select numbers to plot in column ${label(c)}. Blank cells make gaps.`);
  if (type === "donut" && !values.some((v) => v > 0)) throw Error("Include a positive value to draw a donut.");
  return { name, values };
}
export function plotData(model, chart) {
  const error = bounds(chart);
  if (error) return { error };
  const { range, headers, type, title } = chart;
  const { r0, r1, c0, c1 } = range;
  const labels = [],
    series = [];
  try {
    for (let r = r0 + Number(headers); r <= r1; r++) {
      const fallback = `Row ${r + 1}`;
      labels.push(chart.labels ? caption(model, r, c0, fallback) : fallback);
    }
    for (let c = c0 + Number(chart.labels); c <= c1; c++) series.push(seriesFor(model, chart, c));
  } catch (e) {
    return { error: e.message };
  }
  return { spec: { type, title: title.trim() || model.sheet.name, labels, series } };
}

// Preserve types and embedded line breaks without letting cell contents become
// instructions or fabricated headings in the Chat message.
function quote(value) {
  return JSON.stringify(value).replace(
    /[\u0085\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/gu,
    (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"),
  );
}
function importStatus(sheet, rows, { r0, c0, r1, c1 }) {
  for (let r = r0; r <= r1; r++) {
    if (!rows[r] || c1 >= rows[r].length) return "range extends beyond import";
    for (let c = c0; c <= c1; c++) {
      if ((sheet.rows[r]?.[c] ?? "") !== rows[r][c]) return "range differs from import";
    }
  }
  return "range matches import";
}
function header(sheet, range) {
  const source = sheet.meta?.source;
  const base = `Tables · ${quote(sheet.name)} · ${extent(range)} · local snapshot`;
  if (!source) {
    const derived = sheet.meta?.derived;
    return derived ? `${base}\nValues snapshot: ${quote(derived)}; local edits possible.` : base;
  }
  return `${base}\nSheet imported from ${quote(source.label)} at ${quote(source.asOf)}; ${importStatus(sheet, source.rows, range)}.\nImport scope: ${quote(source.description ?? source.label)}`;
}
function cells(model, r, { c0, c1 }) {
  const row = [];
  for (let c = c0; c <= c1; c++) {
    const error = model.error(r, c);
    row.push(error ? { error } : model.value(r, c));
  }
  return row;
}
function line(scope, r, model) {
  const { chart, spec, range } = scope;
  if (!spec) return cells(model, r, range);
  const i = r - range.r0 - Number(chart.headers);
  return [spec.labels[i], ...spec.series.map((s) => s.values[i])];
}
export function snapshot(model, chart, spec) {
  const range = chart?.range ?? model.range;
  let text = header(model.sheet, range);
  if (spec) {
    text += `\n${spec.type} chart · ${quote(spec.title)} · null = gap\n> ${quote(["Label", ...spec.series.map((s) => s.name)])}`;
  } else text += "\nCell values by row · formulas not included";
  const first = range.r0 + Number(!!chart?.headers);
  for (let r = first; r <= range.r1; r++) {
    text += `\n> ${r + 1}: ${quote(line({ chart, spec, range }, r, model))}`;
    if (text.length > 32000) throw Error("Over 32,000 characters. Review a smaller range.");
  }
  return text;
}
