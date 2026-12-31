// User strings only ever go into text nodes. The palette, path geometry and
// paint references are local; simultaneous chart previews need distinct IDs.
export const colors = [
  "#0978ce",
  "#008868",
  "#d4601b",
  "#8055ba",
  "#be3860",
  "#158799",
  "#ab7700",
  "#5266a5",
  "#74880f",
  "#ae4940",
  "#18635d",
  "#775966",
];
let paletteId = 0;
export function html(tag, cls, text = "") {
  const element = document.createElement(tag);
  element.className = cls;
  element.textContent = text;
  return element;
}
function svg(tag, attrs, text = "") {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  if (text) element.textContent = text;
  return element;
}
function surface(w, h) {
  return svg("svg", { width: w, height: h, viewBox: `0 0 ${w} ${h}`, class: "tbc-paper" });
}
function enamel(paper, color, radius = 0) {
  const id = `tb-enamel-${++paletteId}`;
  const gradient = radius
    ? svg("radialGradient", { id, gradientUnits: "userSpaceOnUse", cx: 0, cy: 0, r: radius })
    : svg("linearGradient", { id, x2: 0, y2: 1 });
  const stops = radius
    ? [
        [0, "#111", 0.36],
        [0.52, "#111", 0.16],
        [0.56, "#fff", 0.18],
        [0.95, "#fff", 0],
        [1, "#111", 0.12],
      ]
    : [
        [0, "#fff", 0.25],
        [0.05, "#fff", 0.14],
        [0.65, "#fff", 0],
        [1, "#111", 0.16],
      ];
  for (const [offset, top, fraction] of stops) {
    const tint = `color-mix(in srgb, ${top} ${fraction * 100}%, ${color})`;
    gradient.append(svg("stop", { offset, "stop-color": tint }));
  }
  paper.append(gradient);
  return `url(#${id})`;
}
function short(value) {
  if (value === 0) return "0";
  if (Math.abs(value) < 0.001 || Math.abs(value) >= 1e6)
    return value
      .toExponential(2)
      .replace(/\.?0+e\+?/, "e")
      .replace("e+", "e");
  return String(+value.toPrecision(5));
}
// Scale in units of the largest magnitude. With mixed-sign data the span of
// finite values can exceed Number.MAX_VALUE even though every point is valid.
function axis(values, h) {
  const size = Math.max(...values.map(Math.abs)) || 1;
  const lower = Math.min(0, ...values) / size,
    upper = Math.max(0, ...values) / size;
  const step = interval(size, h, upper - lower);
  const start = Math.floor(lower / step + 1e-10),
    end = Math.ceil(upper / step - 1e-10) || (!start ? 1 : 0);
  const y = (ratio) => 11 + ((h - 44) * (end - ratio / step)) / (end - start);
  const ticks = axisTicks(start, end, y, step, size);
  return { ticks, at: (value) => y(value / size) };
}
function interval(size, h, span) {
  if (size > Number.MAX_VALUE / 2) return 0.5;
  if (size < 1e-307) return 1;
  const count = Math.max(2, Math.min(7, Math.floor((h - 44) / 26)));
  const power = 10 ** Math.floor(Math.log10(size));
  const unit = (power || Number.MIN_VALUE) / size;
  const multiple = [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10].find((n) => n * unit >= (span || 1) / count);
  return (multiple ?? 10) * unit;
}
function axisTicks(start, end, y, step, size) {
  const ticks = [];
  for (let i = start; i <= end; i++) {
    const value = i * step * size;
    if (!Number.isFinite(value) || (value === 0 && i !== 0)) continue;
    const label = short(value);
    if (ticks.at(-1)?.label !== label) ticks.push({ y: y(i * step), label, zero: i === 0 });
  }
  return ticks;
}
let ruler;
function clip(text, width) {
  ruler ??= document.createElement("canvas").getContext("2d");
  ruler.font = '11px "Lucida Grande",system-ui,sans-serif';
  if (ruler.measureText(text).width <= width) return text;
  const chars = Array.from(text);
  let low = 0,
    high = chars.length;
  while (low + 1 < high) {
    const mid = (low + high) >> 1;
    if (ruler.measureText(chars.slice(0, mid).join("") + "…").width <= width) low = mid;
    else high = mid;
  }
  return chars.slice(0, low).join("") + "…";
}
function label(x, y, text, width, align = "middle") {
  const node = svg("text", { x, y, "text-anchor": align }, align === "end" ? text : clip(text, width));
  node.append(svg("title", {}, text));
  return node;
}
function frame(spec, plot) {
  const { ticks, at } = plot.scale;
  for (const tick of ticks) {
    plot.left.append(label(plot.margin - 6, tick.y + 4, tick.label, plot.margin - 6, "end"));
    plot.paper.append(
      svg("line", { x1: 0, x2: plot.w, y1: tick.y, y2: tick.y, stroke: tick.zero ? "#8096a8" : "#dbe5ed" }),
    );
  }
  const stride = Math.ceil(40 / plot.step);
  spec.labels.forEach((name, row) => {
    const x = (row + 0.5) * plot.step;
    if (row % stride === 0) {
      const available = Math.min(2 * x, 2 * (plot.w - x), plot.step * stride) - 4;
      plot.paper.append(label(x, plot.h - 14, name, available));
    }
  });
  plot.zero = at(0);
}
function bar(plot, x, y, width, color, fill, value) {
  const top = Math.min(y, plot.zero),
    height = Math.abs(y - plot.zero);
  const mark = svg("g", { class: "tbc-point" });
  mark.append(svg("rect", { x: x - width / 2, y: top - 4, width, height: height + 8, fill: "transparent" }));
  if (value === 0)
    mark.append(svg("circle", { cx: x, cy: y, r: 2.7, fill: "#fff", stroke: color, "stroke-width": 1.7 }));
  else if (!height)
    mark.append(svg("line", { x1: x - width / 2, x2: x + width / 2, y1: y, y2: y, stroke: color, "stroke-width": 2 }));
  else
    mark.append(
      svg("rect", {
        x: x - width / 2,
        y: top,
        width,
        height,
        fill,
        stroke: color,
        "stroke-width": 0.65,
        rx: Math.min(2, height / 4),
      }),
    );
  return mark;
}
const symbols = [
  "M4 0A4 4 0 1 1 -4 0A4 4 0 1 1 4 0Z",
  "M-4 -4H4V4H-4Z",
  "M0 -5L5 0L0 5L-5 0Z",
  "M0 -5L5 4H-5Z",
  "M-5 -3H5L0 5Z",
];
function dot(x, y, series) {
  const mark = svg("g", { class: "tbc-point", transform: `translate(${x} ${y})` });
  mark.append(
    svg("circle", { r: 8, fill: "transparent" }),
    svg("path", { d: symbols[series], fill: colors[series], stroke: "white", "stroke-width": 1.4 }),
  );
  return mark;
}
function drawSeries(spec, plot, series, values) {
  const n = spec.series.length,
    color = colors[series],
    line = spec.type === "line";
  const width = Math.min(68, (plot.step * 0.8) / n);
  const fill = line ? null : enamel(plot.paper, color);
  let path = "",
    pen = "M";
  values.forEach((value, row) => {
    if (!Number.isFinite(value)) {
      pen = "M";
      return;
    }
    const x = (row + 0.5) * plot.step + (line ? 0 : width * (series - (n - 1) / 2)),
      y = plot.scale.at(value);
    path += `${pen}${x} ${y}`;
    pen = "L";
    const point = line ? dot(x, y, series) : bar(plot, x, y, width - 1, color, fill, value);
    plot.point(point, row, series);
    plot.marks.append(point);
  });
  if (line)
    plot.paper.append(
      svg("path", { d: path, fill: "none", stroke: color, "stroke-width": 2.5, "stroke-linejoin": "round" }),
    );
}
export function cartesian(root, spec, point, values) {
  const h = root.clientHeight - 13,
    scale = axis(values, h);
  const margin = 12 + Math.max(...scale.ticks.map((t) => t.label.length)) * 7;
  const n = spec.labels.length;
  const step = Math.max(
    spec.type === "line" ? 23 : Math.max(26, 13 * spec.series.length),
    (root.clientWidth - margin - 10) / n,
  );
  const w = step * n;
  const left = surface(margin, h),
    paper = surface(w, h),
    marks = svg("g", {});
  const plot = { scale, margin, left, paper, marks, point, w, h, step };
  frame(spec, plot);
  spec.series.forEach(({ values }, i) => drawSeries(spec, plot, i, values));
  paper.append(marks);
  const scroll = html("div", "tbc-scroll");
  scroll.append(paper);
  root.append(left, scroll);
  return scroll;
}
function sector(a, b, r) {
  const inner = r * 0.56,
    large = b - a > Math.PI ? 1 : 0;
  const coord = (rad, t) => `${rad * Math.cos(t)} ${rad * Math.sin(t)}`;
  return `M${coord(r, a)}A${r} ${r} 0 ${large} 1 ${coord(r, b)}L${coord(inner, b)}A${inner} ${inner} 0 ${large} 0 ${coord(inner, a)}Z`;
}
function percent(share, value) {
  if (value > 0 && share < 0.001) return "<0.1%";
  if (share < 1 && share > 0.999) return ">99.9%";
  return `${+(share * 100).toFixed(1)}%`;
}
export function ring(root, spec, point) {
  root.classList.add("tbc-ring");
  const values = spec.series[0].values,
    max = Math.max(...values.filter(Number.isFinite));
  const divisor = values.reduce((s, v) => s + v / max, 0);
  const size = Math.floor(Math.min(root.clientWidth * 0.54, root.clientHeight - 8)),
    r = size / 2 - 6;
  const paper = surface(size, size),
    wheel = svg("g", { transform: `translate(${size / 2} ${size / 2})` });
  const list = html("div", "tbc-slices");
  let angle = -Math.PI / 2;
  values.forEach((value, i) => {
    if (value === null) return;
    const share = value / max / divisor,
      end = angle + Math.min(share, 0.99999999) * Math.PI * 2;
    const key = html("div", "tbc-slice");
    const legend = html("bdi", "tbc-label", spec.labels[i]);
    legend.title = spec.labels[i];
    key.style.setProperty("--tbc-color", colors[i]);
    key.dataset.share = percent(share, value);
    key.append(legend, html("span", "", key.dataset.share));
    point(key, i, 0);
    list.append(key);
    if (value > 0) {
      const part = svg("path", {
        class: "tbc-point",
        d: sector(angle, end, r),
        fill: enamel(paper, colors[i], r),
        stroke: "#fff",
        "stroke-width": 1.35,
      });
      point(part, i, 0, key);
      wheel.append(part);
    }
    angle = end;
  });
  paper.append(wheel);
  // Values may represent overlapping scopes. Count plotted entries, not
  // a purported combined total; percentages refer only to this selection.
  const center = size / 2,
    count = list.childElementCount;
  const caption = svg(
    "text",
    { x: center, y: center + 5, "text-anchor": "middle", class: "tbc-center" },
    `${count} ${count === 1 ? "value" : "values"}`,
  );
  caption.dataset.rest = caption.textContent;
  caption.style.fontSize = `${Math.min(22, Math.floor(r / 5))}px`;
  paper.append(caption);
  root.append(paper, list);
  return list;
}
