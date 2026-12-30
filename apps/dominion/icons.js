// Miniatures on a 64-unit engraving grid. Paint servers belong to the instance:
// the same emblem can appear in the fleet, inspector and build queue at once.
const paints = {
  gold: ["fffac0", "ffc559", "bf5b1b", "ffdb74"],
  shell: ["ffffff", "fff3ce", "d8ae79", "96604a"],
  sea: ["76efde", "119596", "115469", "14283f"],
  silk: ["ff9951", "ee4c2a", "a41e24", "5c162b"],
  opal: ["ffffff", "92fff2", "10dada", "07547b"],
  steel: ["ffffff", "cbe7e9", "789cb0", "304969"],
};
const ink = "#211f31",
  bronze = "#74341c",
  cream = "#fff3b7",
  white = "#fffef1";
const paint = (color) => (paints[color] ? `url(#@${color})` : color);
const rim = (stroke, width) => (stroke ? ` stroke="${paint(stroke)}" stroke-width="${width}"` : "");
const p = (fill, d, stroke, width = 1.6) => `<path d="${d}" fill="${paint(fill)}"${rim(stroke, width)}/>`;
const line = (color, d, width) => p("none", d, color, width);
const dot = (x, y, r, fill, stroke, width = 1.6) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${paint(fill)}"${rim(stroke, width)}/>`;
const group = (transform, art) => `<g transform="${transform}">${art}</g>`;
const both = (art) => art + group("translate(64 0) scale(-1 1)", art);
const at = (x, y, s, art) => group(`translate(${x} ${y}) scale(${s})`, art);
const star = (x, y, r) => at(x, y, r / 10, p(white, "M0 -10 Q1 -1 8 0 Q1 1 0 10 Q-1 1 -8 0 Q-1 -1 0 -10"));
const jewel = (x, y, r) => dot(x, y, r, "opal", ink, 1) + dot(x - r * 0.31, y - r * 0.32, r * 0.21, white);
const art = Object.create(null);

const wing =
  p(
    "gold",
    "M27 24 C16 19 10 20 1 8 Q1 17 6 22 L3 21 Q5 29 12 32 L7 32 Q12 40 22 40 L15 43 Q23 48 30 41 Z",
    bronze,
    1.3,
  ) +
  p(
    "shell",
    "M2 10 Q10 21 25 23 L25 31 Q5 27 2 10 M5 23 Q12 29 26 32 L25 36 Q10 34 5 23 M10 33 L26 37 L25 40 Q14 39 10 33 M18 43 L25 41 L24 44 Z",
  ) +
  line(white, "M3 12 Q11 22 23 23 M6 24 Q12 30 22 31 M12 34 L21 36", 1.1) +
  p("gold", "M26 25 Q16 24 10 20 Q15 26 21 28 L16 28 L24 33 Z", bronze, 0.8);
const sun =
  both(
    p("gold", "M32 1 L36 15 L45 8 L43 20 L55 16 L49 30 L55 43 L43 41 L45 53 L36 47 L32 63 Z", bronze, 1.5) +
      p(cream, "M32 2 L32 17 L29 19 Z M19 9 L26 17 L21 20 Z M28 43 L32 60 L32 44 Z"),
  ) +
  dot(32, 31, 17, "gold", bronze) +
  dot(32, 31, 14, "sea", cream, 1) +
  dot(32, 31, 10.5, "gold", bronze, 1) +
  jewel(32, 31, 8.3) +
  star(28, 27, 5) +
  both(dot(19.6, 31, 1.3, cream)) +
  dot(32, 18.5, 1.3, cream) +
  dot(32, 43.5, 1.3, cream);
art.crest =
  p("silk", "M15 8 H49 V94.5 L32 81 L15 94.5 Z", bronze, 1.8) +
  p("#ff6a37", "M16 12 H22 V87 L16 93 Z M31 49 L35 46 L38 84 L31 79 Z") +
  p("#861f23", "M41 29 L48 25 V93 L41 87 Z") +
  line("gold", "M18 9 V89 L32 77 L46 89 V9 M18 75 L32 64 L46 75", 1.4) +
  p("gold", "M32 65 L35 70 L32 74 L29 70 Z M10 7 H54 L58 10 L54 13 H10 L6 10 Z", bronze, 1) +
  both(wing) +
  sun;
art.ore =
  p("gold", "M3 44 L9 21 L24 9 L44 13 L53 26 L61 32 L58 49 L41 58 L14 55 Z", ink, 3) +
  p("#fff399", "M4 43 L10 21 L25 10 L44 14 L28 20 L24 31 Z M35 35 L51 26 L60 32 L49 34 L43 40 Z") +
  p("#ffbe39", "M10 21 L24 21 L14 37 L4 43 Z M25 31 L29 20 L44 14 L35 35 Z M35 35 L43 40 L41 55 L29 47 Z") +
  p(
    "#a74918",
    "M44 14 L52 26 L35 35 Z M4 44 L24 31 L16 48 L29 47 L40 57 L14 54 Z M43 40 L49 34 L60 32 L51 46 L41 56 Z",
  ) +
  p("#6b2e24", "M15 54 L29 47 L41 56 Z M51 46 L58 48 L41 57 Z M24 31 L35 35 L29 47 Z") +
  line(cream, "M15 46 L24 31 L35 35 L51 26 M10 21 L25 20 L42 14", 2) +
  star(25, 19, 13) +
  star(48, 35, 6);
art.aether =
  p("sea", "M34 2 L50 21 L48 40 L30 62 L14 42 L16 22 Z", ink, 3) +
  p("#7fffee", "M34 3 L49 21 L39 23 L24 25 L16 22 Z M24 25 L31 43 L30 60 L15 42 Z") +
  p("#00c3d8", "M34 3 L39 23 L24 25 Z M31 43 L39 23 L49 21 L47 40 L30 60 Z") +
  p("#0a729c", "M39 23 L49 21 L47 40 L30 60 L39 39 Z M15 42 L31 43 L30 60 Z") +
  p(white, "M34 3 L24 25 L16 22 Z M24 25 L39 23 L31 43 Z") +
  line("#80fffa", "M34 4 L49 21 L31 43 L30 59 M16 22 L15 42 L31 43 L47 40", 1.8) +
  star(48, 19, 10) +
  star(10, 38, 6);
art.supply =
  both(wing) +
  p("gold", "M32 6 L44 36 L32 56 L20 36 Z", ink, 2.4) +
  p("sea", "M32 14 L39 34 L32 47 L25 34 Z") +
  jewel(32, 31, 6) +
  star(29, 28, 5);

const wheel =
  dot(0, 0, 11, "gold", ink, 1.6) +
  dot(0, 0, 8, "sea", cream, 1) +
  p("steel", "M0 0 Q-6 -4 -2 -8 Q1 -7 0 0 Q5 -6 8 -2 Q7 1 0 0 Q6 4 2 8 Q-1 7 0 0 Q-5 6 -8 2 Q-7 -1 0 0") +
  dot(0, 0, 2.5, "gold", ink, 0.7);
const ship = (drawing) => group("translate(2 2) scale(.94) rotate(36 32 32)", drawing);
const pennant = p("silk", "M25 44 L37 44 L34 65 L30 59 L24 66 Z", bronze, 1);
const prow =
  p("shell", "M32 0 Q44 20 39 47 L32 55 L25 47 Q20 20 32 0 Z", ink, 2) +
  p("gold", "M32 1 L32 21 L24 24 L26 15 Z M24 40 L40 40 L38 49 L32 56 L25 49 Z", bronze, 1) +
  p("sea", "M32 15 Q45 29 32 45 Q19 29 32 15 Z", bronze, 1.1) +
  jewel(32, 27, 5.5) +
  star(30, 24, 4);
art.scout = ship(
  pennant +
    both(
      p("shell", "M28 11 C14 19 8 23 -2 41 L7 39 L3 46 L14 42 L10 49 L28 40 Z", ink, 2) +
        p("sea", "M27 17 Q9 28 3 37 L14 33 L9 40 L27 32 Z") +
        line("gold", "M0 40 L25 30 M9 43 L25 35 M20 19 L15 33", 2) +
        p("silk", "M26 38 L16 55 L28 50 Z", bronze, 1),
    ) +
    prow,
);
const cannon =
  p("steel", "M-2 17 V4 H-3 V0 H3 V4 H2 V17 Z", ink, 0.95) +
  p("gold", "M-3 1 H3 V4 H-3 Z", bronze, 0.5) +
  line(white, "M-1 6 V14", 0.7);
art.frigate = ship(
  pennant +
    both(
      at(23, 3, 1, cannon) +
        p("shell", "M24 13 L13 18 L6 37 L21 51 L27 47 Z", ink) +
        p("silk", "M20 40 L13 53 L24 47 L27 38 Z", ink) +
        at(12, 30, 1.16, wheel),
    ) +
    prow,
);
art.dreadnought = ship(
  pennant +
    p("sea", "M32 -3 L50 12 L57 42 L40 56 H24 L7 42 L14 12 Z", ink, 2) +
    both(
      at(23, 1, 0.9, cannon) +
        at(16, 5, 0.85, cannon) +
        p("gold", "M32 1 L17 12 L13 43 L26 57 L32 56 Z", bronze) +
        at(15, 17, 0.92, wheel) +
        at(12, 39, 1.01, wheel),
    ) +
    p("shell", "M32 0 L42 13 L46 42 L32 54 L18 42 L22 13 Z", ink, 2) +
    p("sea", "M32 7 L40 16 L40 28 L32 35 L24 28 L24 16 Z", bronze) +
    p("silk", "M20 34 L32 40 L44 34 L44 43 L32 51 L20 43 Z", bronze) +
    p("gold", "M32 22 L38 31 L32 44 L26 31 Z", bronze) +
    jewel(32, 31, 4) +
    both(at(28, 3, 0.94, cannon)) +
    star(30, 29, 4),
);
art.tender = group(
  "translate(2 2) scale(.94) rotate(-19 32 32)",
  p("silk", "M19 27 L5 10 L4 26 L9 31 L3 36 V47 L21 39 Z", ink, 2) +
    p("gold", "M16 31 L22 53 L31 58 H43 L54 35 Z", ink, 2) +
    p("sea", "M22 42 L28 53 L42 54 L48 42 Z") +
    p("shell", "M9 30 C9 9 59 0 61 27 C63 51 9 54 9 30 Z", ink, 2) +
    line("#ba7741", "M10 27 Q26 18 61 24 M10 33 Q40 40 61 30", 1) +
    p(
      "sea",
      "M28 12 Q21 29 31 46 L44 45 Q35 27 43 11 Z M18 18 Q13 30 22 43 L17 40 Q10 30 14 21 Z M50 13 Q58 26 51 42 L55 39 Q62 25 55 16 Z",
    ) +
    dot(35, 28, 12, "silk", cream, 2) +
    p(white, "M32 19 H38 V25 H44 V31 H38 V37 H32 V31 H26 V25 H32 Z") +
    star(22, 16, 6),
);

const sword =
  p("gold", "M28 40 H36 V56 L38 59 L32 64 L26 59 L28 56 Z", ink, 2) +
  p("steel", "M32 0 L39 11 L37 40 L32 46 L27 40 L25 11 Z", ink, 2) +
  p(white, "M32 1 V42 L28 39 L26 11 Z") +
  p("gold", "M15 34 L32 39 L49 34 L45 43 L32 46 L19 43 Z", ink, 2) +
  dot(32, 42, 4, "silk", bronze, 1);
art.attack = both(group("rotate(-43 32 32)", sword));
art.move = group(
  "translate(2 2) scale(.94) rotate(42 32 32)",
  p("gold", "M32 -3 L55 53 L32 41 L9 53 Z", ink, 2.5) +
    p("opal", "M32 7 L48 45 L32 36 L16 45 Z", bronze, 1) +
    p(white, "M32 8 V35 L17 44 Z") +
    p("gold", "M14 56 L32 47 L50 56 L32 54 Z"),
);
art.patrol =
  p("gold", "M4 34 Q5 7 35 9 L34 2 L52 15 L34 27 L35 19 Q14 16 4 34", ink, 2) +
  group("rotate(180 32 32)", p("gold", "M4 34 Q5 7 35 9 L34 2 L52 15 L34 27 L35 19 Q14 16 4 34", ink, 2)) +
  jewel(14, 42, 9) +
  jewel(50, 22, 9);
art.stop =
  p("gold", "M20 6 H44 L58 20 V44 L44 58 H20 L6 44 V20 Z", ink, 2.4) +
  p("silk", "M22 11 H42 L53 22 V42 L42 53 H22 L11 42 V22 Z", bronze) +
  p("shell", "M20 20 H44 V44 H20 Z", bronze);
const shield =
  p("gold", "M32 3 Q41 10 57 11 C57 39 49 51 32 61 C15 51 7 39 7 11 Q23 10 32 3 Z", ink, 2.6) +
  p("sea", "M32 10 L50 16 Q50 43 32 54 Q14 43 14 16 Z", bronze) +
  p("#65d3c9", "M16 17 L32 12 V51 Q18 42 16 17 Z");
art.hold = shield + p("shell", "M32 14 L41 30 L32 47 L23 30 Z", bronze) + dot(32, 30, 4, "gold", bronze, 1);
const chevron = p("shell", "M0 -17 L16 10 L0 4 L-16 10 Z", ink, 2) + p("gold", "M0 -16 V4 L-15 9 Z");
art.fleet = at(17, 42, 0.95, chevron) + at(47, 42, 0.95, chevron) + at(32, 24, 1.27, chevron);
art.build = group(
  "translate(2 8) scale(.86) rotate(39 32 32)",
  p("gold", "M27 14 H37 V58 L32 64 L27 58 Z", ink, 2.5) +
    p("silk", "M27 40 L37 35 V54 L27 58 Z", bronze) +
    p("steel", "M6 4 H17 L20 8 H43 L58 19 L43 18 L38 25 H20 L17 29 H6 Z", ink, 2.5) +
    p(white, "M7 5 H16 V11 H7 Z M18 9 H43 L50 15 L18 13 Z") +
    p("gold", "M24 5 H39 V28 H24 Z", bronze) +
    jewel(31.5, 16, 5),
);
art.turbines = at(32, 32, 2.5, wheel) + star(13, 14, 9);
art.plating =
  shield +
  p("steel", "M32 10 L51 16 L50 26 L32 36 L14 26 L13 16 Z M15 31 L32 41 L49 31 L45 40 L32 51 L19 40 Z", ink) +
  p(white, "M15 17 L32 11 V34 L15 25 Z M17 33 L32 42 V49 L20 39 Z") +
  star(16, 16, 9);
art.gunnery =
  group(
    "rotate(37 32 32)",
    at(32, 5, 3.05, cannon) +
      p("gold", "M18 35 H46 V48 L32 59 L18 48 Z", ink, 2) +
      dot(32, 45, 8, "silk", bronze) +
      star(30, 43, 4),
  ) + star(43, 9, 8);

const foundation =
  p("gold", "M11 48 H53 L59 55 V59 Q32 65 5 59 V55 Z", ink, 1.9) +
  p("shell", "M10 50 H54 L57 55 Q32 59 7 55 Z", bronze, 1);
const arch = p("sea", "M26 55 V46 Q26 40 32 38 Q38 40 38 46 V55 Z", bronze) + line("#6cfff4", "M30 49 V45 L32 43", 1.7);
const finial =
  p("silk", "M11 12 Q6 8 2 11 L4 15 L2 18 L11 17 Z", bronze, 1) +
  line("#ffce6b", "M11 11 V26", 1.8) +
  p("shell", "M5 53 L7 31 H16 L19 53 Z", ink) +
  p("sea", "M4 35 L11 18 L19 35 Z", bronze) +
  p("gold", "M4 33 H18 V37 H4 Z", bronze, 1) +
  line(ink, "M11 41 V47", 2.5);
art.citadel =
  both(finial) +
  foundation +
  p("shell", "M15 31 H49 V54 Q32 58 15 54 Z", ink) +
  both(line("#155267", "M21 40 V48", 3) + line(cream, "M17 37 V51", 1.5)) +
  arch +
  p("sea", "M13 32 C14 16 28 19 32 5 C36 19 50 16 51 32 Z", ink) +
  both(line("gold", "M22 32 Q22 23 32 11 M31 32 V12", 1.8)) +
  p("gold", "M10 30 Q32 34 54 30 L51 36 Q32 39 13 36 Z", bronze) +
  at(21, 1, 0.34, both(wing) + sun) +
  star(29, 6, 4);
const sail =
  p("shell", "M30 28 L30 2 H41 L38 20 Z", bronze, 1.3) +
  p("silk", "M31 5 H40 L39 10 H31 Z") +
  line("#ffce75", "M29 2 V31", 2.6);
art.mill =
  p("shell", "M22 27 H42 L51 58 Q32 63 13 58 Z", ink, 2) +
  p("gold", "M13 54 Q32 58 51 54 V59 Q32 63 13 59 Z", bronze, 1.1) +
  arch +
  p("silk", "M16 28 Q16 16 32 9 Q48 16 48 28 Z", ink) +
  p("gold", "M13 27 H51 V32 H13 Z", bronze) +
  [38, 128, 218, 308].map((angle) => group(`rotate(${angle} 32 30)`, sail)).join("") +
  dot(32, 30, 7, "gold", bronze) +
  jewel(32, 30, 4);
art.spire =
  foundation +
  at(12, 1, 0.64, art.aether) +
  both(
    p("shell", "M13 5 Q10 31 32 38 L32 54 H15 C26 41 1 30 13 5 Z", ink, 2) +
      p("gold", "M12 10 Q12 30 32 38 L32 51 Q5 32 12 10 Z", bronze, 1),
  ) +
  p("sea", "M32 33 L42 43 L39 56 H25 L22 43 Z", ink) +
  jewel(32, 43, 6) +
  star(39, 12, 4);
art.tower =
  foundation +
  p("shell", "M17 52 L21 28 H43 L47 52 Q32 56 17 52 Z", ink, 2) +
  both(line("#155267", "M25 39 V48", 3)) +
  p("gold", "M32 32 L38 42 L32 53 L26 42 Z", bronze) +
  group("rotate(32 32 26)", both(at(25, 5, 1.65, cannon))) +
  p("sea", "M9 17 H18 V23 H27 V17 H37 V23 H46 V17 H55 L52 31 L42 36 H22 L12 31 Z", ink, 2) +
  p("gold", "M11 28 Q32 32 53 28 L51 34 Q32 39 13 34 Z", bronze) +
  jewel(32, 29, 5);
art.shipyard =
  foundation +
  both(
    p("gold", "M7 52 Q4 10 32 6 V12 Q14 17 16 52 Z", ink, 2) +
      line(cream, "M10 32 Q13 13 30 9", 1.4) +
      line("#e2ac56", "M21 14 V39", 2.2),
  ) +
  p("silk", "M31 4 C42 1 44 10 56 4 L51 11 L54 17 Q43 20 31 14 Z", bronze) +
  line("#ffdd75", "M31 3 V36", 2.6) +
  p("shell", "M30 15 Q18 24 15 34 L30 30 Z M34 18 Q46 25 49 32 L34 30 Z", ink) +
  p("#9b4931", "M3 28 Q33 40 61 25 L50 44 Q32 56 16 45 Z", ink, 2) +
  p("gold", "M3 27 Q33 38 61 24 L57 32 Q34 45 8 34 Z", bronze) +
  both(dot(20, 41, 2, cream)) +
  jewel(32, 39, 5);
art.academy =
  both(p("shell", "M11 51 L12 32 H18 L19 51 Z M23 51 V32 H29 V51 Z", ink)) +
  foundation +
  p("sea", "M4 32 L32 16 L60 32 V36 H4 Z", ink) +
  dot(32, 18, 15, "none", "gold", 3.5) +
  jewel(32, 18, 8) +
  `<ellipse transform="rotate(-26 32 18)" cx="32" cy="18" rx="23" ry="6" fill="none" stroke="#ffc255" stroke-width="3"/>` +
  p("gold", "M4 32 H60 L57 37 H7 Z", bronze) +
  star(19, 10, 8);
art.beacon =
  foundation +
  p("shell", "M32 3 L41 14 L46 51 Q32 57 18 51 L23 14 Z", ink, 2) +
  p("gold", "M32 4 V53 L45 50 L40 14 Z") +
  p("sea", "M32 13 L38 21 L32 48 L26 21 Z", ink) +
  p("gold", "M22 18 C-17 27 21 45 55 32 C68 26 54 20 42 18 V21 C73 27 33 35 14 29 Q3 25 22 21 Z", bronze, 1) +
  jewel(32, 22, 6) +
  star(29, 20, 5);

// Define only the paints used by each drawing.
function gradient(name, stops) {
  const radial = name === "opal";
  const tag = radial ? "radialGradient" : "linearGradient";
  const direction = radial ? 'cx="35%" cy="30%" r="73%"' : 'x2="26%" y2="100%"';
  return `<${tag} id="@${name}" ${direction}>${stops.map((color, i) => `<stop offset="${i / 3}" stop-color="#${color}"/>`).join("")}</${tag}>`;
}
for (const [name, drawing] of Object.entries(art)) {
  const defs = Object.entries(paints)
    .filter(([key]) => drawing.includes(`@${key}`))
    .map(([key, colors]) => gradient(key, colors))
    .join("");
  art[name] = `<defs>${defs}</defs>${drawing}`;
}
let serial = 0;
export function icon(name, size = 24) {
  const h = name === "crest" ? 96 : 64;
  const body = (art[name] ?? art.supply).replaceAll("@", `dom${++serial}-`);
  return `<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" width="${size}" height="${(size * h) / 64}" viewBox="0 0 64 ${h}" stroke-linejoin="round" stroke-linecap="round">${body}</svg>`;
}
