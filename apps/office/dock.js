import { threadsIcon } from "./threads-art.js";
import { names } from "./workspace.js";
import "./dock.css";

// Use the computer’s local date, like the menu clock, not a UTC slice.
const monthNames = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ");
function calendarPage() {
  const today = new Date();
  return { month: monthNames[today.getMonth()], day: String(today.getDate()) };
}
export function refreshDaybookIcons(root) {
  const page = calendarPage();
  for (const label of root.querySelectorAll(".os-icon text[data-daybook-date]")) {
    const value = page[label.dataset.daybookDate];
    if (label.textContent !== value) label.textContent = value;
  }
}

// Each drawing owns its paint servers, including when the same item appears
// on the desktop, in a window title and on the shelf at once.
let serial = 0;
const repeat = (n, draw) => Array.from({ length: n }, (_, i) => draw(i)).join("");
export function icon(id) {
  if (id === "threads") return threadsIcon();
  const prefix = `os-art-${++serial}-`;
  let defs = "",
    paint = 0;
  function shade(colors, axis = "down") {
    const name = prefix + paint++;
    const radial = axis === "glow";
    const type = radial ? "radialGradient" : "linearGradient";
    const coords = radial
      ? 'cy="78%" r="80%"'
      : axis === "down"
        ? 'x2="0" y2="1"'
        : axis === "across"
          ? ""
          : 'x2="1" y2="1"';
    const stops = colors.split(" ");
    defs += `<${type} id="${name}" ${coords}>${stops.map((c, i) => `<stop offset="${i / (stops.length - 1)}" stop-color="#${c}"/>`).join("")}</${type}>`;
    return `url(#${name})`;
  }
  const edge = (stroke, w) => (stroke ? ` stroke="${stroke}" stroke-width="${w}"` : "");
  const path = (d, fill, stroke, w = 1) => `<path d="${d}" fill="${fill}"${edge(stroke, w)}/>`;
  const box = (x, y, width, height, r, fill, stroke, w = 1) =>
    `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${r}" fill="${fill}"${edge(stroke, w)}/>`;
  const oval = (x, y, rx, ry, fill, stroke, w = 1) =>
    `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}"${edge(stroke, w)}/>`;
  const group = (transform, content) => `<g transform="${transform}">${content}</g>`;
  const gloss = () => shade("ffffffee ffffff44");
  const steel = () => shade("ffffff c2c8d1 717880 e5e7e9 919499", "slant");
  const chrome = () => shade("535961 e5ebf0 ffffff c4cdd3 7c8792 59636d e6eef7 444850", "across");
  function folder() {
    return (
      path("M10 82 3 21Q3 16 8 16H34L41 22H86Q91 22 91 27L88 82Z", shade("86d4ff 4289c6 184679"), "#23547c", 1.6) +
      path("M5 21Q5 18 9 18H33L40 24H87", "none", "#cef4ff", 2) +
      group("rotate(-4 50 50)", box(10, 28, 76, 47, 2, "#dde6ea", "#547797")) +
      box(12, 29, 76, 47, 2, "white", "#8cabc1") +
      path(
        "M6 38Q6 34 10 34H94Q98 34 97 39L90 84Q89 88 85 88H13Q9 88 9 84Z",
        shade("bceaff 75c6fd 499de3 347ec6"),
        "#195184",
        1.8,
      ) +
      path("M11 83L8 39Q8 36 11 36H93Q96 36 95 39L89 81", "none", "#edffffa6", 2) +
      path("M10 84Q11 86 15 86H83Q87 86 89 83", "none", "#86c6fa", 1.4) +
      (id === "files"
        ? group(
            "translate(51 60) skewX(-4)",
            oval(0, 1, 17, 17, "none", "#b5e8ff", 2) +
              oval(0, -1, 17, 17, "none", "#2672b4", 2) +
              path("M11 -12L5 4 -11 12 -5 -4Z", "#2674b9") +
              path("M11 -12L5 4 -5 -4Z", "#d9faff"),
          )
        : "")
    );
  }
  function chat() {
    return (
      path(
        "M77 45C102 52 102 75 87 82L94 95Q79 94 73 88C57 91 42 83 41 70Z",
        shade("d6ff75 7acb23 248306", "glow"),
        "#276d13",
        1.7,
      ) +
      path("M89 57Q101 73 85 81L90 92", "none", "#eaff8b", 2) +
      path(
        "M22 68C-14 49 6 8 45 8C100 8 105 75 45 75Q34 86 12 89Q25 75 22 68Z",
        shade("96ffff 0ac8ff 007ce9 0042b1", "glow"),
        "#042f7e",
        1.7,
      ) +
      path("M6 43C3 4 76 -5 85 38M82 53Q73 73 44 73Q35 83 18 86", "none", "#86eaff", 2) +
      oval(45, 27, 34, 16, gloss()) +
      repeat(
        3,
        (i) => oval(24 + 21 * i, 45, 6.8, 7, "#004398a3") + oval(24 + 21 * i, 43, 6.6, 6.5, shade("ffffff e3f7ff")),
      )
    );
  }
  function sources() {
    // Clothbound index, thumb tabs, inset gold rule and a brass loupe.
    const brass = shade("93501c ffe99a b8702e ffe297", "slant");
    const tabs = ["#ffcc55", "#49c9b8", "#7391e6"];
    return (
      group(
        "rotate(-9 48 50)",
        box(11, 10, 68, 80, 5, shade("752322 481724"), "#381519", 1.5) +
          box(13, 14, 64, 73, 4, shade("fffbde f5daa9 e8c796"), "#693b22") +
          repeat(2, (i) => path(`M16 ${82 + i * 2}H75`, "none", "#b88757")) +
          repeat(3, (i) => box(72, 16 + i * 19, 10, 16, 2, tabs[i], "#6a231580")) +
          box(11, 6, 65, 74, 5, shade("fa8163 b73933 851827", "slant"), "#641c1d", 1.5) +
          box(22, 10, 49, 65, 2, "none", brass, 1.5) +
          box(12, 7, 9, 73, 3, shade("9e3430 fb9775 702221", "across")) +
          repeat(4, (i) => path(`M29 ${22 + i * 6}H${i === 3 ? 48 : 63}`, "none", brass, 2.8)) +
          path("M26 81V96L32 91L38 96V81Z", shade("3d78ab 60cefe"), "#1a517d"),
      ) +
      group(
        "rotate(-38 68 60)",
        box(64, 74, 9, 28, 4, shade("522620 d58749 311a18", "across"), "#28130f", 1.5) +
          box(62, 74, 13, 8, 2, brass, "#713612") +
          oval(68, 57, 22, 22, brass, "#633210", 1.5) +
          oval(68, 57, 18, 18, shade("efffff 8fcee7 3974a4", "glow"), "#583521", 1.5) +
          oval(67, 51, 14, 9, gloss()) +
          path("M54 58Q56 70 68 71", "none", "#fff9", 2),
      )
    );
  }
  function terminal() {
    return (
      box(3, 10, 94, 80, 7, shade("ffffff a5a7ab 888d92 5d6064"), "#343539", 1.5) +
      box(5, 12, 90, 75, 5, "#121519", "#e3e3e3", 1.5) +
      box(8, 15, 84, 69, 3, shade("07080b 1c2024"), "#000", 2) +
      path("M8 64V18Q8 15 11 15H89Q92 15 92 18V34Q57 36 8 64", shade("ffffff50 ffffff07")) +
      path("M21 29L35 41 21 53M44 56H64", "none", "#fff", 5)
    );
  }
  function notes() {
    return (
      group(
        "rotate(-5 46 50)",
        box(13, 9, 70, 83, 3, "#c39239", "#654218", 2) +
          box(13, 8, 70, 81, 2, "#fff8b2", "#bb8637") +
          path("M13 15H83V69Q82 78 61 86H13Z", shade("ffcf47 fff996 fffebe"), "#b9872b") +
          repeat(7, (i) => path(`M14 ${31 + i * 8}H${i === 6 ? 63 : 82}`, "none", "#81aedb", 0.95)) +
          path("M26 18V86", "none", "#f19c7d") +
          path("M61 86Q66 83 65 70Q78 73 83 68Q75 82 61 86", shade("c1942d ffffe0 b87c20", "slant")) +
          box(12, 7, 72, 16, 3, shade("ad6940 783718 522307"), "#431f11", 1.6) +
          `<path d="M16 12H81M16 19H81" stroke="#ffc579" stroke-dasharray="3 2"/>`,
      ) +
      group(
        "rotate(37 69 55)",
        box(62, 10, 15, 69, 3, "#29191150") +
          box(59, 9, 14, 68, 3, shade("a52d22 ffaca2 c04746", "across"), "#803520") +
          path("M59 75H73L66 93Z", "#ffdfa5", "#78421e") +
          path("M63 86H69L66 94Z", "#2e2633") +
          box(59, 23, 14, 53, 0, shade("db7114 ffe757 ffaf06 da5005 96380d", "across"), "#a65010") +
          box(59, 17, 14, 10, 1, chrome(), "#555") +
          path("M59 20H73M59 24H73", "none", "#0006"),
      )
    );
  }
  function photos() {
    const frame = box(14, 10, 73, 81, 1, shade("ffffff e1e1de"), "#656769", 1.2);
    const petal = shade("fff340 ffb900 eb5510");
    return (
      group("rotate(-13 50 50)", frame + box(19, 15, 63, 65, 0, shade("283791 fa86aa ffd864"))) +
      group(
        "rotate(9 50 50)",
        frame +
          box(19, 15, 63, 65, 0, shade("0044be 51afff b4efff"), "#848388") +
          path("M20 79Q22 67 43 74Q29 66 30 54Q45 55 51 73Q68 57 82 58V80H19Z", shade("bad821 196511")) +
          group(
            "translate(51 47)",
            repeat(16, (i) => group(`rotate(${22.5 * i})`, oval(0, -17, 5.2, 13, petal, "#e88700", 0.55))) +
              oval(0, 0, 13, 13, shade("2e0c00 652109 c45d04", "glow"), "#ef8900", 2) +
              repeat(16, (i) => group(`rotate(${22.5 * i})`, oval(0, -10, 0.9, 1, "#ffc751"))),
          ),
      )
    );
  }
  function settings() {
    // Cut both bevels of the cog from one silhouette.
    const gear =
      repeat(12, (i) =>
        [
          [-15, 28],
          [-8, 28],
          [-6, 36],
          [6, 36],
          [8, 28],
        ]
          .map(([a, r], j) => {
            const angle = ((a + i * 30) * Math.PI) / 180;
            return `${i + j ? "L" : "M"}${(50 + Math.sin(angle) * r).toFixed(1)} ${(50 - Math.cos(angle) * r).toFixed(1)}`;
          })
          .join(""),
      ) + "Z";
    const grille = prefix + "mesh";
    defs += `<pattern id="${grille}" width="5" height="5" patternUnits="userSpaceOnUse">${oval(2, 2.6, 1.65, 1.65, "#646975") + oval(2, 2, 1.65, 1.65, "#030306")}</pattern>`;
    return (
      box(6, 6, 88, 88, 10, shade("fefeff 9fa5b0 7b828e 606671"), "#252730", 1.5) +
      box(8, 8, 84, 82, 9, "none", "#f3f5f9") +
      box(11, 11, 78, 78, 6, "#27292f", "#464853", 2) +
      box(11, 11, 78, 78, 6, `url(#${grille})`) +
      group("translate(0 3)", path(gear, "#15151b", "#08090c", 3)) +
      path(gear, steel(), shade("ffffff 666973"), 1.7) +
      oval(50, 50, 23, 23, shade("040610 545960"), "#e3e6eb", 1.8) +
      repeat(5, (i) =>
        group(`rotate(${i * 72} 50 50)`, path("M45 24H55L53 47H47Z", shade("484c57 ffffff bbc0c5 686c70", "across"))),
      ) +
      oval(50, 50, 12, 12, steel(), "#404146", 1.2) +
      oval(50, 50, 6, 6, "#252730", "#fffe", 1.4) +
      repeat(4, (i) =>
        group(`rotate(${i * 90} 50 50)`, oval(16, 16, 3, 3, steel(), "#444") + path("M14 17L18 15", "none", "#444")),
      )
    );
  }
  function trash() {
    const metal = chrome(),
      mesh = prefix + "basket";
    defs += `<pattern id="${mesh}" width="7" height="8" patternUnits="userSpaceOnUse"><path d="M0 4L3.5 0 7 4 3.5 8Z" fill="none" stroke="#f3f8ff" stroke-width="1.5"/></pattern>`;
    const bowl = "M15 17Q50 36 85 17L77 84C75 96 25 96 23 84Z";
    return (
      oval(50, 84, 27, 10, metal, "#353941", 1.5) +
      path("M15 17Q50 -1 85 17L77 84C75 70 25 70 23 84Z", shade("484e59 c5ccd6 6b747e 2f353b", "across")) +
      path(bowl, shade("666b77 f7fafe 88939d 313d49 929ca5", "across"), "#565962", 2) +
      path(bowl, `url(#${mesh})`) +
      path("M21 79Q50 95 79 79L78 86C73 96 27 96 22 86Z", metal, "#515863") +
      oval(50, 19, 37, 12, metal, "#575963", 1.5) +
      oval(50, 16, 37, 11, "#c7cfd7", "white", 2) +
      oval(50, 16, 33, 8.5, shade("272830 959fac"), "#6b737c", 1.5) +
      path("M19 17Q50 7 81 17Q50 31 19 17", "#636a75")
    );
  }
  function paper() {
    return (
      path("M16 4H64L85 25V96H16Z", shade("ffffff ffffff cfd5d9"), "#606770", 1.6) +
      path("M64 4L63 27 85 25Z", steel(), "#899097") +
      repeat(8, (i) => path(`M26 ${33 + i * 6}H${i % 3 === 2 ? 62 : 74}`, "none", "#96a1ae", 1.6))
    );
  }
  function disk() {
    return (
      path("M6 72H94V88H6Z", chrome(), "#393f46", 1.5) +
      path("M16 11H84L94 73H6Z", steel(), "#3f444d", 2) +
      path("M18 14H82L91 71H9Z", "none", "#fffd", 2) +
      oval(47, 40, 27, 22, steel(), "#747779") +
      oval(47, 40, 24, 19, shade("7c8a9d d1ecff ffffff 8193ad 617283", "slant"), "#585f68") +
      oval(47, 40, 18, 14, "none", "#f5ffff88") +
      oval(47, 40, 8, 6, chrome(), "#fff") +
      oval(47, 40, 3, 2, "#4b535c") +
      path("M73 63L55 51L58 47L82 54Z", steel(), "#454c53", 1.5) +
      oval(77, 58, 8, 7, chrome(), "#fff") +
      oval(77, 58, 4, 3, "#414955") +
      [
        [23, 18],
        [77, 18],
        [16, 66],
        [84, 66],
      ]
        .map(([x, y]) => oval(x, y, 2, 2, "#464b55", "#fff"))
        .join("") +
      box(14, 78, 37, 4, 2, "#26313e") +
      oval(84, 80, 3, 3, "#baff4c", "#285100")
    );
  }
  function app() {
    return (
      box(7, 6, 86, 88, 20, shade("0045ba 0bbaff 65f9ff"), "#023081", 2) +
      box(10, 9, 80, 40, 18, gloss()) +
      group(
        "rotate(-39 50 50)",
        box(41, 15, 18, 72, 2, shade("e9f1f5 ffffff a2bbd8", "across"), "#315c8b", 1.7) +
          repeat(10, (i) => path(`M42 ${20 + i * 7}h${i % 2 ? 4 : 8}`, "none", "#434e66", 1.6)),
      ) +
      group(
        "rotate(39 50 50)",
        box(45, 35, 12, 57, 6, "#16345355") +
          path(
            "M50 10C53 20 64 23 56 34L44 34Q40 25 46 20Z",
            shade("6c3619 f2ba72 4d2016 401010", "across"),
            "#461d17",
            1.5,
          ) +
          path("M44 40H56L53 85Q50 97 47 85Z", shade("af2e1a ff9e54 e72908 880f04", "across"), "#6d1204", 1.4) +
          box(43, 32, 14, 13, 1, chrome(), "#444"),
      )
    );
  }
  function finder() {
    const navy = "#102950";
    return (
      box(6, 7, 88, 86, 12, shade("abedff 41a3ee 1767b3"), "#163e67", 2) +
      path(
        "M57 8H82Q93 8 93 20V81Q93 92 81 92H56Q49 72 51 55H39Q39 33 57 8Z",
        shade("fffefc bdd6ed 8fb1d9"),
        "#3c679a",
        1.4,
      ) +
      path("M9 38V20Q9 10 18 10H82Q91 10 91 20V35Q52 48 9 38", gloss()) +
      repeat(2, (i) => box(25 + 43 * i, 29, 5, 15, 2.5, navy)) +
      path("M19 59Q47 81 81 58", "none", navy, 3) +
      path("M11 79Q11 89 20 89H77", "none", "#b0f0ff88", 2)
    );
  }
  function mail() {
    // An alpine postcard in a striped airmail envelope.
    const sky = shade("0e518f 3199dd 98e9ff fff9cd");
    const fold = shade("ffffff dce6f9 a9bddc");
    const stripes = repeat(7, (i) => path(`M${12 * i + 9} 83l4 -7h6l-4 7Z`, i % 2 ? "#1453a0" : "#d32b38"));
    return group(
      "rotate(-8 50 50)",
      path("M5 38L50 6L95 38V86H5Z", shade("8398bc 213762"), "#233361", 1.5) +
        box(13, 10, 74, 55, 1, "#fffdf3", "#69718d") +
        box(16, 13, 68, 49, 0, sky) +
        oval(67, 26, 8, 8, "#fff5b6") +
        path("M16 48L38 20L55 40L62 32L84 52V61H16Z", shade("84bacc 285796 1b3471")) +
        path("M38 20L51 35L41 30L38 35L35 30L26 35Z M62 32L72 41L63 38L60 41L57 38Z", "#fff") +
        path("M5 38L51 67L95 38V84Q95 87 92 87H8Q5 87 5 84Z", fold, "#8294b7", 1.5) +
        path("M6 83L47 54Q50 52 53 54L94 83V85H6Z", shade("b9cfe7 ffffff e6eeff"), "#839bbd") +
        path("M8 83L48 55Q50 54 52 55L92 83", "none", "#fff", 1.8) +
        stripes,
    );
  }
  function projects() {
    // An architect’s drawing board with a rolling rule and brass-pivot dividers.
    const board = group(
      "rotate(-6 50 50)",
      box(8, 7, 81, 84, 4, shade("fcfff8 bac9dd 546f99"), "#2a3446", 1.5) +
        box(10, 9, 77, 79, 2, shade("58b7fb 1565c1 163885", "slant"), "#ffffff") +
        repeat(9, (i) => path(`M${16 + i * 8} 10V87 M11 ${16 + i * 8}H86`, "none", "#c2f4ff5c", 0.8)) +
        box(16, 16, 65, 65, 0, "none", "#d7f8ff", 1.4) +
        oval(48, 48, 24, 24, "none", "#e8ffff", 2) +
        path("M19 48H78M48 19V78 M32 31L65 65 M25 77L47 34L73 77Z", "none", "#bcecff", 1.4) +
        path("M11 47V10H86V20Q37 26 11 47", shade("ffffff4d ffffff03")),
    );
    const rule = group(
      "rotate(28 50 50)",
      box(26, 11, 14, 88, 2, "#13274177") +
        box(24, 8, 14, 88, 2, shade("fff4af fbc24c d88014", "across"), "#8c520f", 1.3) +
        repeat(19, (i) => path(`M25 ${12 + i * 4.4}h${i % 4 === 0 ? 8 : 4}`, "none", "#592d11", 1.2)),
    );
    const leg =
      path("M58 30L60 77L65 93L69 77L68 30Z", chrome(), "#243145", 1.4) + box(57, 70, 13, 8, 1, steel(), "#313b46");
    return (
      board +
      rule +
      path("M63 23L89 88L88 95L64 51L42 94L40 82Z", "#09154666") +
      group("rotate(24 63 30)", leg) +
      group("rotate(-24 63 30)", leg) +
      box(59, 8, 8, 20, 2, chrome(), "#253449") +
      oval(63, 30, 12, 12, steel(), "#17243b", 2) +
      oval(63, 30, 7, 7, shade("ffffec fccc5a 994715"), "#73471a") +
      path("M59 33L67 27", "none", "#77410d", 2)
    );
  }
  function tables() {
    // A gilt-edged ledger with a ruled worksheet and three cut-glass columns.
    const ledger = group(
      "rotate(-8 44 48)",
      box(9, 9, 70, 82, 4, shade("186544 104335 082d26"), "#062d23", 1.6) +
        box(12, 12, 65, 75, 2, shade("fff5a5 b36a19 ffd35a", "slant"), "#4d3913") +
        box(9, 6, 70, 79, 3, shade("72eb9d 1a9463 046045", "slant"), "#124f37", 1.5) +
        box(10, 7, 8, 77, 2, shade("15875b 79ffb8 065b3c", "across")) +
        box(19, 9, 57, 72, 1, "none", shade("fff5bd f4b14a fff8af", "slant"), 1.5) +
        box(22, 13, 50, 65, 1, shade("ffffff f3fffb b7d8d3"), "#0a5948") +
        box(22, 13, 50, 10, 0, shade("2ab583 086942")) +
        repeat(5, (i) => path(`M22 ${23 + i * 11}H72`, "none", "#749e94", 1.1)) +
        path("M39 13V78M56 13V78", "none", "#749e94", 1.1) +
        repeat(3, (i) => path(`M${25 + i * 17} 18h9`, "none", "#ebfff3", 2.3)),
    );
    function column(x, y, face, side, cap) {
      return group(
        `translate(${x} ${y})`,
        path(`M-5 0L13 -4V${89 - y}H-5Z`, "#16393e4d") +
          path(`M0 0H15V${94 - y}H0Z`, shade(face, "across"), side, 1.5) +
          path(`M15 0L21 -5V${89 - y}L15 ${94 - y}Z`, side, side, 1.5) +
          path("M0 0L6 -5H21L15 0Z", cap, side, 1.3) +
          path(`M2 ${91 - y}V1H15L20 -4`, "none", "#fff9", 1.6) +
          path(`M2 ${92 - y}H14`, "none", cap, 1.2),
      );
    }
    return (
      ledger +
      column(28, 65, "e68711 fff755 ffaf02 ef7211", "#a3480b", "#fff99a") +
      column(51, 48, "097bc2 55ebff 149ffa 174dc1", "#103988", "#b2ffff") +
      column(74, 28, "108552 a8ff64 4fe42a 0caa44", "#086337", "#d5ff93")
    );
  }
  function daybook() {
    // Polished steel rings, red enamel and a stack of tear-off pages.
    const page = calendarPage();
    const metal = chrome();
    const ring =
      oval(0, 19, 5.4, 4.4, "#571016", "#ffa07d", 1.3) +
      oval(0, 18, 4, 3.5, "#301319") +
      box(-2.9, 3, 5.8, 17, 2.8, metal, "#343339", 1) +
      path("M-1 6V16", "none", "#fff", 1.1);
    return (
      '<g font-family="Helvetica Neue, Arial, sans-serif" text-anchor="middle" font-weight="bold">' +
      box(8, 11, 84, 85, 6, shade("616872 e8e9ef 7e858e"), "#2a2c33", 1.5) +
      box(9, 14, 82, 79, 4, "#eeedea", "#5b6167") +
      path("M9 28H91V74Q89 91 69 90H14Q9 90 9 85Z", shade("c0c3c5 fffefa ffffff fffefa e3e6ea"), "#707579", 1) +
      path("M70 90Q78 88 77 77Q88 79 91 73Q90 86 70 90Z", shade("787979 fffefe b2b5bd", "slant"), "#92979f") +
      path("M8 36V15Q8 9 14 9H86Q92 9 92 15V36Z", shade("ff8571 f94530 e62016 ba0914 8f0712"), "#73111c", 1.5) +
      path("M10 22V15Q10 11 15 11H85Q90 11 90 15V21Q47 26 10 22", shade("ffffff85 ffffff0a")) +
      path("M9 37H91", "none", "#52070888", 2) +
      group("translate(19 0)", ring) +
      group("translate(81 0)", ring) +
      `<text data-daybook-date="month" x="50" y="30" font-size="17" fill="#fff">${page.month}</text>` +
      `<text data-daybook-date="day" x="50" y="81" font-size="55" fill="${shade("48515d 141920 040608")}">${page.day}</text></g>`
    );
  }
  const draw = {
    daybook,
    tables,
    projects,
    finder,
    mail,
    chat,
    files: folder,
    sources,
    terminal,
    notes,
    photos,
    settings,
    trash,
    folder,
    paper,
    disk,
    app,
  };
  const body = Object.hasOwn(draw, id) ? draw[id]() : app();
  return `<svg class="os-icon" aria-hidden="true" viewBox="0 0 100 100" width="100%" height="100%" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg"><defs>${defs}</defs>${body}</svg>`;
}

export function dock(root, open) {
  root.classList.add("os-dock");
  const shelf = document.createElement("div");
  shelf.className = "os-glass-tray";
  root.replaceChildren(shelf);
  const buttons = Object.entries(names).map(([id, title]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.launch = id;
    b.setAttribute("aria-label", title);
    b.innerHTML = icon(id) + `<span aria-hidden="true">${title}</span>`;
    b.onclick = () => open(id);
    shelf.append(b);
    return [id, b];
  });
  shelf.style.setProperty("--launchers", String(buttons.length));
  return (windows, activeId) => {
    for (const [id, b] of buttons) {
      b.classList.toggle("os-running", !!windows[id]);
      b.classList.toggle("os-minimized", !!windows[id]?.min);
      b.setAttribute("aria-current", String(id === activeId));
    }
  };
}
