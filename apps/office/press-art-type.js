export const fonts = [
  { id: "slab", label: "Wood type", family: 'Rockwell, "American Typewriter", Georgia, serif', weight: "900" },
  { id: "roman", label: "Book", family: 'Baskerville, "Times New Roman", serif', weight: "normal" },
  { id: "italic", label: "Italic", family: 'Georgia, "Times New Roman", serif', weight: "italic" },
  { id: "grotesk", label: "Poster", family: 'Impact, "Helvetica Neue", "Arial Black", sans-serif', weight: "900" },
  { id: "mono", label: "Typewriter", family: '"Courier New", monospace', weight: "bold" },
].map((f) => ({ ...f, css: `${f.weight} 24px ${f.family}` }));

// Keep the compositor's spacing (including tracked capitals), explicit line
// breaks and punctuation. Only split an unbroken word as a last resort.
let graphemes;
function breakWord(word, max, measure, lines) {
  graphemes ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
  let part = "";
  for (const { segment } of graphemes.segment(word)) {
    if (part && measure(part + segment).width > max) {
      lines.push(part);
      part = "";
    }
    part += segment;
  }
  return part;
}
function wrap(para, max, measure, lines, split) {
  let line = "";
  for (const chunk of para.match(/[^\s]+\s*/gu) ?? []) {
    if (line && measure((line + chunk).trimEnd()).width > max) {
      lines.push(line.trimEnd());
      line = "";
    }
    if (split && measure(chunk.trimEnd()).width > max) line = breakWord(chunk, max, measure, lines);
    else line += chunk;
  }
  lines.push(line.trimEnd());
}
function plan(measure, b, split) {
  const paras = b.text.split(/\r\n?|\n/u);
  const candidate = (max) => {
    const lines = [];
    for (const p of paras) wrap(p, max, measure, lines, split);
    const rows = lines.map(measure);
    const height = rows[0].up + rows.at(-1).down + (rows.length - 1) * 111;
    const width = Math.max(...rows.map((row) => row.width), 1);
    return { rows, height, width };
  };
  // Search for the narrowest measure that still uses the full line length
  // when the type is scaled to the available height.
  let lo = 0,
    hi = Math.max(100, ...paras.map((p) => measure(p).width));
  let best = candidate(hi);
  for (let k = 0; k < 12; k++) {
    const mid = (lo + hi) / 2;
    const layout = candidate(mid);
    if (layout.height * b.w > mid * b.h) lo = mid;
    else hi = mid;
    if (Math.max(layout.height / b.h, layout.width / b.w) <= Math.max(best.height / b.h, best.width / b.w))
      best = layout;
  }
  return best;
}
function compose(c, b) {
  const cache = new Map();
  const measure = (text) => {
    if (cache.has(text)) return cache.get(text);
    const m = c.measureText(text);
    const row = {
      text,
      left: m.actualBoundingBoxLeft,
      width: m.actualBoundingBoxLeft + m.actualBoundingBoxRight,
      up: Math.max(62, m.actualBoundingBoxAscent),
      down: Math.max(0, m.actualBoundingBoxDescent),
    };
    cache.set(text, row);
    return row;
  };
  const layout = plan(measure, b, false);
  if (layout.width * b.h > layout.height * b.w * 2 && b.text.length >= 16) return plan(measure, b, true);
  return layout;
}
const plans = new Map();
export function typeset(c, b) {
  const f = fonts.find((font) => font.id === b.font) ?? fonts[0];
  c.font = `${f.weight} 100px ${f.family}`;
  c.textAlign = "left";
  c.textBaseline = "alphabetic";
  const key = `${b.font}:${b.w}:${b.h}:${b.text}`;
  if (!plans.has(key)) {
    if (plans.size >= 96) plans.delete(plans.keys().next().value);
    plans.set(key, compose(c, b));
  }
  const { rows, height, width } = plans.get(key);
  const sx = Math.min(b.w / width, b.h / height);
  const sy = Math.min(b.h / height, sx * (f.id === "grotesk" ? 1.48 : 1.12));
  const align = { left: 0, center: 0.5, right: 1 }[b.align] ?? 0.5;
  c.scale(sx, sy);
  let y = rows[0].up - height / 2;
  for (const row of rows) {
    const x = ((align - 0.5) * b.w) / sx - align * row.width + row.left;
    c.fillText(row.text, x, y);
    y += 111;
  }
}
