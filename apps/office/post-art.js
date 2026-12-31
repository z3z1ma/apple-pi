// A correspondent keeps the same miniature woodcut across the sorting tray,
// the open letter and the stamp book. Nothing in the print denotes status.
const inks = [
  ["#163c4c", "#318891", "#e98b55", "#fcd387"],
  ["#502533", "#b63f36", "#f6a955", "#ffde94"],
  ["#203f37", "#408060", "#e17743", "#eed592"],
  ["#232950", "#63588f", "#ea815b", "#fab391"],
  ["#1b3553", "#427da6", "#d7493b", "#a6d4d3"],
  ["#442238", "#98415e", "#eba046", "#f5bc99"],
];
const cream = "#fff5d8";
function canvas(w, h, scale) {
  const el = document.createElement("canvas");
  el.width = Math.round(w * scale);
  el.height = Math.round(h * scale);
  el.setAttribute("aria-hidden", "true");
  const c = el.getContext("2d");
  c.scale(scale, scale);
  return c;
}
function type(c, text, x, y, font, color) {
  c.fillStyle = color;
  c.font = font;
  c.textAlign = "center";
  c.fillText(text, x, y);
}
function shape(c, d, color, width = 0) {
  const p = new Path2D(d);
  if (!width) {
    c.fillStyle = color;
    c.fill(p);
    return;
  }
  c.lineWidth = width;
  c.strokeStyle = color;
  c.stroke(p);
}
function disc(c, x, y, r, color) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
}
function wave(c, y, color) {
  shape(c, `M0 ${y} q8 -3 16 0 t16 0 t16 0 t16 0 t16 0 t16 0 t16 0 t16 0`, color, 1);
}
function coast(c, [dark, mid, red]) {
  shape(c, "M0 74 Q25 72 54 65 L120 60 V125 H0", mid);
  for (let y = 79; y < 124; y += 5) wave(c, y, cream);
  shape(c, "M0 102 L12 97 25 100 42 84 80 79 106 96 125 98 V128 H0", dark);
  shape(c, "M56 87 L62 44 H77 L84 87Z M59 42 V39 H81 V42Z", cream);
  shape(c, "M61 53 L78 49 79 57 60 62Z M59 69 L80 64 82 72 58 78Z M59 29 L69 20 80 29Z", red);
  shape(c, "M56 43 H83 M61 41 V29 H78 V41 M66 29 V41 M74 29 V41 M69 20 V16 M69 87 V79", dark, 2);
  shape(c, "M67 31 L0 21 V54 L67 38Z", cream + "ba");
  shape(c, "M20 62 q5 -4 9 1 q3 -7 10 -6 M14 55 q3 -3 7 0 q3 -4 7 -4 M85 40 q4 -3 8 1 q2 -5 8 -4", dark, 1.5);
  shape(c, "M37 92 L55 87 M25 107 L43 102 M92 102 L75 94 M83 102 L72 98 M71 105 L65 104 M32 109 L46 106", mid, 2);
}
function alpine(c, [dark, mid, red]) {
  shape(c, "M0 70 L31 33 43 45 66 15 76 34 88 43 94 36 127 80 V126 H0", mid);
  shape(
    c,
    "M17 51 L31 33 43 45 66 15 76 34 88 43 94 36 109 56 94 45 89 50 69 36 73 46 65 39 52 58 60 34 45 53 29 42Z",
    cream,
  );
  shape(c, "M0 62 L44 94 120 55 V130 H0", dark);
  for (let i = 0; i < 7; i++) shape(c, `M${53 + i * 7} ${98 - i * 3} l22 -15 -11 11`, mid, 1.2);
  shape(c, "M0 20 L120 58 M0 23 L120 61 M43 36 L40 47 V53", dark, 2);
  shape(c, "M24 57 Q28 48 40 48 T56 58 V76 Q42 82 24 76Z", red);
  shape(c, "M27 58 H53 V68 H27Z", cream);
  shape(c, "M35 57 V69 M46 57 V69", red, 2);
  for (const [x, y] of [
    [88, 68],
    [100, 46],
    [18, 70],
    [29, 85],
  ])
    shape(c, `M${x} ${y} l8 25 -4 -2 7 16 -4 -2 9 21 h-32 l9 -21 -4 2 7 -16 -4 2Z`, dark);
}
function observatory(c, [dark, mid, accent]) {
  shape(c, "M0 0 H120 V87 H0Z", dark);
  for (let i = 1; i <= 30; i++) disc(c, (i * 31) % 112, (i * 23) % 66, 0.5 + (i % 3) * 0.28, cream);
  disc(c, 33, 38, 19, cream);
  disc(c, 41, 32, 18, dark);
  shape(c, "M0 94 L22 72 42 79 82 58 120 71 V120 H0Z", mid);
  shape(c, "M43 77 A27 27 0 0 1 97 77 V99 H43Z", cream);
  shape(c, "M43 77 A27 27 0 0 1 97 77Z M40 79 H100 V82 H40Z", accent);
  shape(c, "M56 76 Q56 51 69 50 M78 76 Q78 51 69 50 M71 61 L99 34", dark, 3);
  shape(c, "M70 59 L95 33", cream, 6);
  for (let i = 47; i < 96; i += 8) shape(c, `M${i} 86v14`, mid, 4);
  shape(c, "M0 90 Q30 112 65 98 L120 88 V130 H0", dark);
  shape(c, "M25 81 l-5 25 H30Z M16 87 l-5 25 H21Z", dark);
}
function sailing(c, [dark, mid, accent]) {
  shape(c, "M0 70 L28 57 60 71 120 52 V124 H0", mid);
  shape(c, "M0 93 L34 89 60 91 125 83 V125 H0", dark);
  for (let y = 80; y < 114; y += 6) wave(c, y, cream);
  shape(c, "M62 18 V87 M64 25 L22 82", dark, 1.6);
  shape(c, "M59 29 L59 79 24 79Z M66 24 Q90 40 93 75 L66 79Z", cream);
  shape(c, "M66 25 Q88 45 93 75 L78 76 Q85 47 66 25 M61 15 L41 21 61 25Z M29 87 H91 L80 97 H39Z", accent);
  shape(c, "M35 85H88 L84 90H34Z", dark);
  shape(c, "M35 75 L55 43 M71 48 L71 74", mid, 1.2);
}
const plates = [
  [coast, "BEACON"],
  [alpine, "ASCENT"],
  [observatory, "ZENITH"],
  [sailing, "TRADE WIND"],
];
function cut(c) {
  c.globalCompositeOperation = "destination-out";
  for (let x = 5; x < 120; x += 10) {
    disc(c, x, 0, 3.1, cream);
    disc(c, x, 140, 3.1, cream);
  }
  for (let y = 5; y < 140; y += 10) {
    disc(c, 0, y, 3.1, cream);
    disc(c, 120, y, 3.1, cream);
  }
}
export function postage(id, scale = 2) {
  let seed = 0;
  for (const letter of id) seed = (Math.imul(seed, 31) + letter.charCodeAt(0)) >>> 0;
  const [plate, title] = plates[seed % plates.length];
  const colors = inks[(seed >>> 4) % inks.length],
    [dark, , , sky] = colors;
  const c = canvas(120, 140, scale);
  c.fillStyle = cream;
  c.fillRect(0, 0, 120, 140);
  c.fillStyle = dark;
  c.fillRect(8, 8, 104, 124);
  c.save();
  c.beginPath();
  c.rect(11, 11, 98, 101);
  c.clip();
  c.fillStyle = sky;
  c.fillRect(11, 11, 98, 101);
  disc(c, 34 + ((seed >>> 13) % 48), 42, 24, cream);
  plate(c, colors);
  for (let y = 12; y < 112; y += 2) shape(c, `M10 ${y}h100`, dark + "32", 0.6);
  c.restore();
  type(c, title, 60, 125, "bold 11px Georgia", cream);
  disc(c, 24, 99, 11, cream);
  type(c, "π", 24, 104, "bold 19px Georgia", dark);
  cut(c);
  return c.canvas;
}
export function postmark(at) {
  const ink = "#203e48",
    c = canvas(190, 96, 2);
  c.translate(120, 48);
  c.rotate(-0.16);
  for (const r of [43, 40, 30]) shape(c, `M${r} 0a${r} ${r} 0 1 1 -${2 * r} 0a${r} ${r} 0 1 1 ${2 * r} 0`, ink, 1.2);
  for (let y = -18; y <= 18; y += 9) shape(c, `M-121 ${y}q10 -5 20 0t20 0t20 0t20 0`, ink, 1.6);
  shape(c, "M-29 -9h58M-29 9h58", ink, 1);
  type(c, "FORUM", 0, -14, "bold 10px Georgia", ink);
  const date = new Date(at);
  type(
    c,
    date.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }).toUpperCase(),
    0,
    4,
    "bold 12px monospace",
    ink,
  );
  type(c, date.getFullYear(), 0, 22, "bold 12px monospace", ink);
  return c.canvas;
}
