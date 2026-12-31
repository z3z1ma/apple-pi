// One set of line breaks for projection, the editing surface and miniatures.
// Measure at a fixed em and scale the SVG, independent of viewport and zoom.
const sans = '"Helvetica Neue", Arial, sans-serif';
const serif = 'Georgia, "Times New Roman", serif';
const display = {
  folio: `normal 400 100px ${serif}`,
  eclipse: `normal 700 100px ${sans}`,
  tide: `normal 900 100px ${sans}`,
  orchard: `italic 400 100px ${serif}`,
};
const bodyFont = `normal 400 100px ${sans}`;
const labelFont = "normal 600 100px Menlo, monospace";
let pen;
const characters = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function draw(root, tag, attributes) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  root.append(node);
  return node;
}

function measureWith(font) {
  pen ??= document.createElement("canvas").getContext("2d");
  pen.font = font;
  const cache = new Map();
  return (s) => {
    if (!cache.has(s)) cache.set(s, pen.measureText(s).width);
    return cache.get(s);
  };
}

function breakWord(word, width, measure, rows) {
  let part = "";
  for (const { segment } of characters.segment(word)) {
    if (part && measure(part + segment) > width) {
      rows.push(part);
      part = "";
    }
    part += segment;
  }
  return part;
}
function wrap(lines, width, measure, split) {
  const rows = [];
  for (const words of lines) {
    let row = "";
    for (const word of words) {
      const combined = row ? `${row} ${word}` : word;
      if (measure(combined) <= width) {
        row = combined;
        continue;
      }
      if (row) rows.push(row);
      row = split ? breakWord(word, width, measure, rows) : word;
    }
    rows.push(row);
  }
  return rows;
}

// Find the largest face that fits. At that size, balance ragged lines
// rather than leaving a single short word stranded on the last line.
function compose(text, font, width, height, maximum, leading) {
  if (!text) return { height: 0 };
  const measure = measureWith(font);
  const lines = text.split(/\r\n?|\n/).map((p) => p.trim().split(/\s+/u));
  const widest = Math.max(...lines.flat().map(measure), 1);
  const limit = width * 96;
  const split = widest * 25 > limit;
  let low = Math.min(0.1, height / (lines.length * leading)),
    high = split ? maximum : Math.min(maximum, limit / widest);
  let rows = lines.map((words) => words.join(" "));
  for (let pass = 0; pass < 11; pass++) {
    const size = pass === 0 ? high : (low + high) / 2;
    const trial = wrap(lines, limit / size, measure, split);
    if (trial.length * leading * size > height) high = size;
    else {
      low = size;
      rows = trial;
      if (pass === 0) break;
    }
  }
  if (!split && rows.length <= 5) rows = balance(lines, limit / low, measure, rows);
  const size = Math.min(low, limit / Math.max(...rows.map(measure), 1));
  return { font, rows, size, height: rows.length * size * leading, step: size * leading };
}

function balance(lines, width, measure, rows) {
  for (let n = 1; n <= 6; n++) {
    const trial = wrap(lines, width * (1 - n * 0.055), measure, false);
    if (trial.length !== rows.length) break;
    rows = trial;
  }
  return rows;
}

// At miniature sizes bitmap emoji faces can select a different strike in
// SVG than in Canvas, even with the same font declaration.
function words(t, text, measure) {
  t.textContent = text;
  if (/\p{Extended_Pictographic}/u.test(text)) {
    t.setAttribute("textLength", measure(text));
    t.setAttribute("lengthAdjust", "spacingAndGlyphs");
  }
}
function print(root, group, plan, x, y, center) {
  const { font, rows, size, step } = plan;
  const g = draw(root, "g", { class: group, transform: `translate(${x} ${y}) scale(${size / 100})` });
  g.style.font = font;
  const measure = measureWith(font);
  for (const [i, row] of rows.entries()) {
    const t = draw(g, "text", {
      x: 0,
      y: ((i + 0.5) * step * 100) / size + 33,
      "text-anchor": center ? "middle" : "start",
    });
    words(t, row, measure);
  }
}
export function label(root, value, x, y, width, size = 24) {
  const measure = measureWith(labelFont);
  let text = value.replace(/\s+/gu, " ").trim();
  if (measure(text) * size > width * 98) {
    let part = "";
    for (const { segment } of characters.segment(text)) {
      if (measure(`${part}${segment}…`) * size > width * 98) break;
      part += segment;
    }
    text = `${part.trimEnd()}…`;
  }
  const t = draw(root, "text", { transform: `translate(${x} ${y}) scale(${size / 100})` });
  t.style.font = labelFont;
  words(t, text, measure);
}
function blocks(theme, title, body, w, h, center) {
  const gap = title && body ? 37 : 0;
  const share = body ? Math.min(0.67, Math.max(0.31, 0.5 + (title.length * 3 - body.length) / 1100)) : 1;
  const top = compose(title, display[theme], w, (h - gap) * share, center ? 148 : 174, 1.05);
  const bottom = compose(body, bodyFont, w, h - top.height - gap, center ? 50 : 46, 1.28);
  return { top, bottom, gap };
}
export function story(root, theme, box, title, body, center) {
  const [x, y, w, h] = box;
  const { top, bottom, gap } = blocks(theme, title, body, w, h, center);
  const start = y + (h - top.height - gap - bottom.height) / 2;
  const origin = center ? x + w / 2 : x;
  if (title) print(root, "th-slide-title", top, origin, start, center);
  if (body) print(root, "th-slide-body", bottom, origin, start + top.height + gap, center);
}
