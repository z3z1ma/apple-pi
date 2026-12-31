import { bounds } from "./voyage-plan.js";
import { shoreline } from "./shore-plan.js";
import { reefs } from "./ocean-reef.js";
import { breakwater, pier } from "./harbor-plan.js";

// A north-up print. One SVG unit is one metre; the coast and reefs,
// pilot track, pointers and the moving boat all share this projection.
const ink = "#0b3944",
  scarlet = "#ce4523",
  paper = "#fff2cf",
  gold = "#ffc564";
function repeat(n, draw) {
  return Array.from({ length: n }, (_, i) => draw(i)).join("");
}
function path(d, fill, stroke = "none", width = 1) {
  return `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`;
}
function line(d, stroke = ink, width = 1) {
  return path(d, "none", stroke, width);
}
function circle(r, fill, stroke = "none", width = 1) {
  return `<circle r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`;
}
function sun(x, y, r) {
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="${gold}" stroke="${ink}" stroke-width=".8"/>`;
}
function group(transform, content) {
  return `<g transform="${transform}">${content}</g>`;
}
function cedar(x, y, s) {
  return group(
    `translate(${x} ${y}) scale(${s})`,
    path("M0 -16L4 -8H2L6 -3H3L7 1H-7L-3 -3H-6L-2 -8H-4Z", "#16504a") +
      path("M0 -15L-1 -8L-3 -7L0 -7L-4 -2L-1 -3L-4 0H0Z", "#7b994c"),
  );
}
function pagoda() {
  return (
    line("M0 -41V9", ink, 1.8) +
    sun(0, -38, 1.8) +
    repeat(5, (i) =>
      group(
        `translate(0 ${-26 + i * 7}) scale(${0.64 + i * 0.095} 1)`,
        path("M-10 0H10V8H-10Z", scarlet, ink) +
          line("M-7 2V6M-3 2V6M3 2V6M7 2V6", gold, 1.7) +
          path("M-17 -2Q-9 1 0 -7Q10 1 17 -2L14 2H-14Z", ink) +
          line("M-16 -2Q-9 1 0 -7Q10 1 16 -2", paper, 0.85),
      ),
    ) +
    path("M-4 5H4V11H-4Z", ink)
  );
}
function torii() {
  return (
    line("M-12 13L-10 -16M12 13L10 -16M-16 -7H16", ink, 5) +
    line("M-12 13L-10 -16M12 13L10 -16M-16 -7H16", scarlet, 3) +
    path("M-21 -20Q0 -16 21 -20L18 -15Q0 -12 -18 -15Z", scarlet, ink) +
    line("M-22 -21Q0 -17 22 -21", ink, 2.5) +
    path("M-3 -16H3V-8H-3Z", gold, ink) +
    line("M-10 -5Q0 2 10 -5", gold, 1.5)
  );
}
function windmill() {
  return (
    path("M-5 -11H5L9 10H-9Z", paper, ink, 1.4) +
    path("M-8 -11L0 -19L8 -11ZM-2 10V3H2V10Z", scarlet, ink) +
    group(
      "translate(0 -10)",
      repeat(4, (i) =>
        group(`rotate(${32 + 90 * i})`, path("M0 0V-17H-5L-3 -5Z", "#44c5ba", ink) + line("M-4 -14H0M-3 -11H0", paper)),
      ) + circle(2, gold, ink),
    )
  );
}
function bell() {
  return (
    path("M-8 -12H8V9H-8Z", paper, ink) +
    path("M-11 -12L0 -24L11 -12ZM-16 1L-12 -4H12L16 1Z", scarlet, ink) +
    path("M-3 9V5A3 3 0 0 1 3 5V9ZM-5 -4V-7A5 5 0 0 1 5 -7V-4Z", ink) +
    path("M-4 -5L-3 -8Q0 -13 3 -8L4 -5Z", gold) +
    line("M0 -24V-28", ink, 1.5)
  );
}
function observatory() {
  return (
    path("M-13 8V-3A13 13 0 1 1 13 -3V8Z", "#b86535", ink, 1.3) +
    line("M-7 -3Q-7 -14 0 -16Q6 -14 7 -3M-12 2H12", gold, 1.5) +
    line("M-14 -3H14M-14 8H14M-6 3V8M0 3V8M6 3V8", ink, 2) +
    group("translate(3 -10) rotate(-38)", path("M0 -2L17 -4V4L0 2Z", gold, ink) + line("M17 -5V5", ink, 3))
  );
}
function ruins() {
  return (
    group(
      "translate(0 -14)",
      circle(14, ink) + circle(12.7, "none", gold, 2) + path("M3 -8A8.5 8.5 0 1 0 8 4A8 8 0 0 1 3 -8", paper),
    ) +
    repeat(5, (i) =>
      group(
        `translate(${i * 8 - 16} 13) scale(1 ${[1, 0.71, 0.33, 0.47, 0.96][i]})`,
        path("M-3 0V-19H-4V-22H4V-19H3V0Z", paper, ink, 1.2) + line("M1 -18V0", "#cb9560", 1.4),
      ),
    ) +
    line("M-23 14H23", ink, 2)
  );
}
function peaks() {
  return (
    path("M-23 9L-8 -26L0 -11L9 -21L23 9Z", "#286057", ink) +
    path("M-8 -25L-7 -2L-1 6H-21ZM9 -20L11 1L4 7H-4Z", "#91a463") +
    path("M-14 -12L-8 -26L-2 -13L-7 -16L-8 -13L-10 -16ZM4 -12L9 -21L15 -8L9 -12L8 -9Z", paper)
  );
}
function falls() {
  return (
    path("M-24 4L-16 -18L-7 -14L-2 -25L14 -21L22 5L15 18H-10Z", "#365b51", ink) +
    line("M-14 -15L-18 2M-9 -9L-12 8M12 -16L17 4", "#8e9d63", 3) +
    path("M-8 -15Q8 -12 3 -21L10 -20Q13 -15 7 -13L9 8L13 17H-8L-4 9L-2 -12Z", "#66dcd3", paper, 1.5) +
    line("M1 -9L-2 11M5 -10L6 13M-11 17H15M-5 20H10", paper, 1.6)
  );
}
const stamps = {
  cedar: pagoda,
  ember: torii,
  glass: windmill,
  bell,
  star: observatory,
  twin: peaks,
  mist: falls,
  moon: ruins,
};

// Irregular, nested blocks of surf, ochre cliffs, sand and canopy. Keep
// the charted pilotage radius intact even where the bays cut inland.
function contour(r, seed) {
  return (
    repeat(48, (i) => {
      const a = (Math.PI * i) / 24,
        rad = r * (0.91 + 0.06 * Math.sin(5 * a + seed) + 0.035 * Math.cos(11 * a - seed) + 0.026 * Math.sin(17 * a));
      return `${i ? "L" : "M"}${(rad * Math.cos(a)).toFixed(1)} ${(rad * Math.sin(a)).toFixed(1)}`;
    }) + "Z"
  );
}
function island({ id, r, x }) {
  const edge = contour(r, x),
    trees = repeat(14, (i) => {
      const a = (i * Math.PI) / 14;
      return cedar(
        Math.round(0.65 * r * Math.cos(a)),
        Math.round(0.52 * r * Math.sin(a * 2)),
        0.36 + 0.26 * Math.sin(i + x) ** 2,
      );
    });
  return `<g stroke-linejoin="round">${line(edge, "#effcd45c", 17)}${line(edge, "#9bdccc", 11)}${line(edge, "#fff8d4", 5)}${group("translate(1 2)", path(edge, "#aa6f42", ink, 1.4))}${path(edge, "#ffda8d", ink, 1.1)}${path(contour(r * 0.85, x), "#94a859")}${path(contour(r * 0.62, x + 3), "#bbc169")}${trees}${stamps[id]()}</g>`;
}
function port({ x, z }) {
  const coast = `M-55 48L${shoreline.map(([a, b]) => `${a} ${b}`).join("L")}L74 48Z`;
  const quays = [...breakwater, ...pier]
    .map(([a, b, c, d]) => path(`M${a} ${c}H${b}V${d}H${a}Z`, "#d29a57", ink))
    .join("");
  const rocks = reefs.map(([a, b, w]) => group(`translate(${a} ${b})`, circle(1.3 * w, "#516461", paper))).join("");
  return group(
    `translate(${-x} ${-z})`,
    line(coast, "#a9dcca", 12) +
      line(coast, paper, 6) +
      path(coast, "#9eaf62", ink) +
      quays +
      rocks +
      cedar(-35, 79, 0.93) +
      cedar(-26, 77, 0.71) +
      cedar(51, 84, 0.9),
  );
}
function whale(calf) {
  const back =
    path(
      "M-15 2Q-14 -8 -1 -5Q10 0 11 -3Q8 -4 8 -9Q12 -9 13 -5Q15 -10 20 -9Q19 -4 14 -3Q8 9 -9 6Q-14 5 -15 2Z",
      "#1b525f",
      "#fff1c7",
      0.9,
    ) +
    line("M-13 3Q-10 5 -4 4L2 7", "#e0e6c4", 1.1) +
    group("translate(-9 .5)", circle(1, paper));
  return (
    `<title>${calf ? "Humpback &amp; calf" : "Humpback feeding ground"}</title>` +
    back +
    line("M-7 -7Q-8 -15 -13 -12M-6 -8Q-3 -16 0 -12", paper, 1.5) +
    (calf ? group("translate(7 8) scale(.52)", back) : line("M-13 8H-6M-3 8H7", paper, 0.8))
  );
}
export function chartMark(mark) {
  const { x, z, id, name, r } = mark;
  return `<g data-land="${id}" tabindex="0" role="button" aria-label="${name}" transform="translate(${x} ${z})">
 ${mark.bank ? group(`scale(${x < 0 ? -1 : 1} 1)`, whale(mark.calf)) : id === "berth" ? port(mark) : island(mark)}
 <circle class="vc-ring" r="${Math.max(22, r + 6)}" fill="transparent"/>
 ${mark.bank ? "" : `<text x="${id === "berth" ? -38 : 0}" y="${id === "berth" ? -23 : r + 16}">${name}</text>`}</g>`;
}
function rose() {
  return group(
    "translate(-193 121)",
    circle(26, "none", ink, 0.8) +
      circle(22, "none", ink, 0.5) +
      repeat(32, (i) => group(`rotate(${i * 11.25})`, line("M0 -22V-26", ink, 0.65))) +
      repeat(8, (i) =>
        group(
          `rotate(${i * 45}) scale(${i % 2 ? 0.61 : 1})`,
          path("M0 -33L5 0H-5Z", i ? ink : scarlet, ink, 0.55) + path("M0 -32V0H-4.5Z", paper),
        ),
      ) +
      circle(3, gold, ink) +
      `<text y="-38">N</text>`,
  );
}
function scale() {
  return group(
    "translate(165 88)",
    path("M-50 0H50V5H-50Z", paper, ink) + path("M-50 0H-25V5H-50ZM0 0H25V5H0Z", ink) + `<text y="-6">100 m</text>`,
  );
}
export function chartSea() {
  const { minX, maxX, minZ, maxZ } = bounds;
  return `<defs>
 <linearGradient id="vc-sea" x2=".2" y2="1"><stop stop-color="#8ecfc0"/><stop offset=".5" stop-color="#71bdb7"/><stop offset="1" stop-color="#5099aa"/></linearGradient>
 <pattern id="vc-grid" width="50" height="50" patternUnits="userSpaceOnUse"><path d="M50 0H0V50" fill="none" stroke="${ink}" stroke-opacity=".35" stroke-width=".85"/></pattern>
 <pattern id="vc-waves" width="89" height="61" patternUnits="userSpaceOnUse">
 ${line("M9 12q4 4 8 0q4 4 8 0M15 16q3 2 6 0M52 45q4 3 8 0q4 3 8 0M55 49h8", "#fff6df73", 0.94)}
 ${line("M5 28h7m4 0h3M40 19h9M63 26h16m-21 2h9M19 50h10M34 37h4M74 7h8", "#154d572b", 0.82)}
 </pattern></defs>
 ${["sea", "grid", "waves"].map((p) => `<rect x="-257" y="55" width="514" height="478" fill="url(#vc-${p})"/>`).join("")}
 ${line(`M${minX} ${minZ}V${maxZ}H${maxX}V${minZ}`, "#164958a6", 1)}
 <g stroke-dasharray="1 9">${line(`M${minX - 4} ${minZ}V${maxZ + 4}H${maxX + 4}V${minZ}`, paper, 4)}</g>
 ${rose()}${scale()}`;
}
