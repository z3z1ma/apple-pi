import {
  bean,
  box,
  oval,
  paint,
  text,
  gradient,
  ink,
  jade,
  paper,
  chrome,
  brass,
  wood,
  screw,
  shadow,
  walnut,
  spoon,
  linen,
} from "./coffee-art-paint.js";

// The back wall, housings and warming shelf don't move. Print them once;
// only the crank, grounds, pressure, lever, cup and pour need fresh paint.
function tile(c) {
  for (let j = 0; j < 8; j++) {
    for (let i = -1; i < 10; i++) {
      const x = i * 92 + (j % 2) * 46,
        y = 60 * j;
      box(c, x, y, 92, 60, 0, "#a1613c");
      box(c, x + 1, y + 1, 89, 57, 6, gradient(c, x, y, x + 22, y + 52, ["#ffe1a1", "#e6a167", "#df9255"]));
      box(c, x + 6, y + 3, 67, 2, 1, "#fff3c5b0");
      if ((i + j) % 5 === 0) paint(c, `M${x + 46} ${y + 12}l10 18 -10 18 -10 -18Z`, "#a5442636");
    }
  }
  box(c, 0, 418, 800, 33, 2, gradient(c, 0, 418, 0, 451, wood));
  paint(c, "M153 0H400L87 435H0V205Z M437 0H510L196 435H128Z", "#fff8b837");
}
function groupHead(c) {
  const steel = gradient(c, 402, 0, 602, 0, chrome);
  box(c, 446, 250, 114, 33, 12, steel, ink);
  box(c, 472, 270, 60, 15, 3, gradient(c, 472, 270, 530, 270, brass), ink);
  for (const x of [476, 510]) box(c, x, 281, 17, 16, 4, gradient(c, x, 0, x + 17, 0, chrome), ink);
  box(c, 563, 245, 95, 21, 8, gradient(c, 0, 245, 0, 268, brass), ink);
  c.save();
  c.translate(615, 245);
  c.rotate(0.14);
  box(c, 0, -6, 133, 29, 13, gradient(c, 0, -6, 0, 23, ["#1b1615", "#756350", "#504038", "#25181a", "#170f12"]), ink);
  box(c, 13, -3, 106, 3, 2, "#fff7c152");
  for (const x of [4, 9, 112]) box(c, x, -6, 4, 29, 2, gradient(c, 0, -6, 0, 23, brass));
  c.restore();
  box(c, 409, 229, 184, 37, 14, steel, ink);
  box(c, 402, 215, 199, 27, 5, gradient(c, 402, 0, 601, 0, brass), ink);
  box(c, 409, 218, 185, 3, 1, "#fff2b6");
  for (let i = 0; i < 26; i++) box(c, 413 + i * 7, 226, 2, 10, 0, "#391c19a6");
  box(c, 409, 251, 184, 7, 3, "#352730b5");
  paint(c, "M426 244H448L439 261H417Z M453 244H461L452 261H445Z M577 244H583L574 261H568Z", "#fffbce73");
}
function chassis(c) {
  shadow(c, 520, 515, 337, 53, 0.99);
  const enamel = gradient(c, 271, 0, 764, 0, ["#16433d", "#488375", "#113631", "#1f504b", "#09252d", "#285c53"]);
  box(c, 281, 134, 473, 359, 24, enamel, ink, 4);
  box(
    c,
    304,
    207,
    426,
    258,
    21,
    gradient(c, 398, 213, 398, 467, ["#10161e", "#213637", "#295653", "#40746a", "#10292d"]),
    ink,
  );
  for (let i = 0; i < 22; i++) box(c, 345 + i * 16, 225, 4, 217, 2, "#1023284a");
  box(c, 288, 204, 9, 226, 4, "#bae8bc78");
  box(c, 305, 216, 424, 49, 14, gradient(c, 0, 215, 0, 265, ["#241316c4", "#13070e00"]));
  for (const x of [290, 704]) box(c, x, 490, 47, 34, 10, gradient(c, x, 0, x + 47, 0, [ink, "#4d3d38", ink]), ink);
  box(c, 266, 461, 503, 50, 16, gradient(c, 0, 463, 0, 510, chrome), ink, 3);
  box(c, 271, 476, 492, 26, 8, gradient(c, 0, 476, 0, 504, ["#d45430", "#8b221b", "#4e1a20"]), ink);
  box(c, 280, 481, 474, 2, 0, "#ffdb7e");
  for (const x of [293, 739]) screw(c, x, 490);
  box(c, 264, 432, 505, 41, 10, gradient(c, 0, 432, 0, 473, chrome), ink, 3);
  for (let i = 0; i < 34; i++) box(c, 276 + i * 14.15, 438, 8.4, 23, 4, ink);
  paint(c, "M327 229V302Q327 317 345 324L365 331Q378 336 378 353V386", null, ink, 20);
  paint(c, "M327 229V302Q327 317 345 324L365 331Q378 336 378 353V386", null, gradient(c, 317, 0, 386, 0, chrome), 15);
  box(c, 319, 250, 16, 49, 4, gradient(c, 319, 0, 336, 0, wood), ink);
  box(c, 365, 369, 25, 29, 6, gradient(c, 366, 0, 390, 0, brass), ink);
  paint(c, "M326 227H407L319 390Z M590 225H705L711 412Z", "#f9c47f0e");
  groupHead(c);
}
function warmers(c) {
  box(c, 313, 47, 395, 34, 11, gradient(c, 0, 48, 0, 82, chrome), ink);
  for (let i = 0; i < 4; i++) {
    const x = 366 + i * 96;
    oval(c, x + 34, 41, 19, 14, null, "#693e26", 12);
    oval(c, x + 34, 41, 19, 14, null, "#ffdfaa", 8);
    box(c, x - 34, 21, 68, 51, 16, gradient(c, x - 35, 0, x + 34, 0, ["#e6b485", "#fffbe3", paper, "#b88263"]), ink);
    box(c, x - 23, 14, 46, 10, 4, paper, ink);
    box(c, x - 33, 54, 67, 5, 2, jade);
    box(c, x - 31, 48, 63, 2, 1, "#a7562d");
  }
  box(c, 298, 58, 430, 19, 8, gradient(c, 0, 58, 0, 77, brass), ink);
}
function fascia(c) {
  const red = gradient(c, 0, 67, 0, 219, ["#ffb957", "#f24927", "#de311f", "#ab201e", "#85171b", "#52121a"]);
  box(c, 255, 69, 522, 153, 33, red, ink, 4);
  box(c, 262, 76, 508, 139, 27, null, "#ffde8e", 2);
  box(c, 268, 81, 494, 129, 23, null, "#551a1b", 1);
  box(c, 282, 75, 407, 3, 2, "#ffefc4");
  paint(c, "M283 88H386L303 190H275V106Q275 88 283 88M410 88H438L356 190H331Z", "#ffdb9724");
  box(c, 275, 186, 491, 13, 6, gradient(c, 0, 186, 0, 199, brass), ink, 1.25);
  for (const x of [280, 746]) screw(c, x, 99, 5);
  for (const x of [395, 623]) {
    for (let i = 0; i < 3; i++) box(c, x + i * 2, 121 + i * 8, 19 - i * 2, 3, 2, paper);
  }
  text(c, "Koharu", 518, 149, "italic bold 50px Georgia,serif", "#66151c");
  text(c, "Koharu", 516, 146, "italic bold 50px Georgia,serif", paper);
  text(c, "小 春   •   喫 茶", 515, 170, "bold 14px sans-serif", paper);
  box(c, 675, 90, 50, 153, 22, gradient(c, 674, 0, 725, 0, brass), ink);
  box(c, 686, 102, 28, 129, 14, ink, "#ffda8a");
  oval(c, 343, 135, 45, 45, gradient(c, 304, 85, 381, 184, brass), ink, 3);
  oval(c, 343, 135, 38, 38, paper, ink, 2);
  c.save();
  c.translate(343, 135);
  c.rotate(-2.35);
  for (let i = 0; i < 25; i++) {
    box(c, -1.2, -34, 2.4, i % 4 ? 5 : 9, 1, i > 18 ? "#d2331e" : ink);
    c.rotate(4.7 / 24);
  }
  c.restore();
  text(c, "BAR", 343, 156, "bold 10px monospace", ink);
  text(c, "9", 343, 120, "bold 11px serif", ink);
}
function hopper(c, roast) {
  shadow(c, 157, 517, 166, 39, 0.88);
  const funnel = "M65 56Q64 132 115 159H205Q250 126 255 56Z";
  paint(c, funnel, gradient(c, 65, 0, 254, 0, ["#7a4429", "#ffcb7d", "#d69d58"]), ink, 3);
  c.save();
  c.clip(new Path2D(funnel));
  for (let i = 0; i < 89; i++)
    bean(c, 70 + ((i * 41.9) % 190), 78 + ((i * 33.9) % 84), 0.63 + 0.15 * Math.sin(i), i * 2.36);
  if (roast !== "house") paint(c, funnel, roast === "bright" ? "#f5984259" : "#210b1090");
  paint(c, "M85 50L98 150H122L103 50Z M112 50L131 150H137L119 50Z M207 50L197 150H216L242 50Z", "#fffad583");
  c.restore();
  box(c, 60, 44, 200, 18, 8, gradient(c, 0, 44, 0, 62, brass), ink);
  paint(c, "M70 44Q94 13 160 19Q224 13 250 44Z", gradient(c, 0, 19, 0, 44, wood), ink);
  oval(c, 160, 17, 17, 10, gradient(c, 0, 7, 0, 27, brass), ink);
  box(c, 55, 167, 210, 252, 37, gradient(c, 51, 0, 264, 0, ["#142c30", "#4e9990", jade, "#122c30", "#275453"]), ink, 3);
  box(c, 49, 364, 224, 145, 8, gradient(c, 48, 0, 274, 0, wood), ink, 3);
  box(c, 62, 379, 196, 113, 9, gradient(c, 0, 375, 0, 500, ["#ce7034", "#74311d", "#58251f"]), ink, 4);
  box(c, 39, 493, 243, 28, 8, gradient(c, 0, 493, 0, 521, wood), ink, 3);
  box(c, 43, 495, 234, 5, 2, "#da9645");
  box(c, 104, 443, 112, 28, 7, gradient(c, 0, 442, 0, 471, brass), ink);
  for (const x of [115, 205]) screw(c, x, 457, 4);
  box(c, 128, 449, 64, 17, 7, gradient(c, 0, 450, 0, 467, wood), ink);
  box(c, 95, 306, 130, 38, 10, gradient(c, 95, 0, 225, 0, chrome), ink);
  box(c, 81, 342, 158, 90, 14, gradient(c, 80, 0, 240, 0, brass), ink);
  box(c, 89, 349, 142, 74, 9, "#271519", ink);
}
function orderSlip(c) {
  c.save();
  c.translate(97, 501);
  c.rotate(-0.13);
  shadow(c, 87, 77, 132, 75, 0.68);
  box(c, 0, 0, 179, 93, 3, paper, "#734624", 1.3);
  box(c, 6, 6, 167, 81, 3, null, "#b64325", 1);
  text(c, "K O H A R U", 90, 25, "bold 16px Georgia,serif", jade);
  box(c, 20, 30, 139, 1.7, 0, "#bc4f2b");
  for (let i = 0; i < 3; i++) box(c, 75, 46 + i * 13, 32 + i * 3, 1.5, 0, "#ae8459");
  oval(c, 137, 59, 19, 19, null, "#ce4528", 2);
  text(c, "小春", 137, 63, "bold 14px sans-serif", "#ce4528");
  c.restore();
}
export function counter(c, roast) {
  tile(c);
  walnut(c, 447);
  linen(c, 565, 489, 292, 158, 0.13);
  chassis(c);
  warmers(c);
  fascia(c);
  hopper(c, roast);
  orderSlip(c);
  spoon(c, 636, 553, 0.81, -1.37);
  for (const [x, y, a] of [
    [324, 562, 0.26],
    [351, 539, 2],
    [45, 571, 1],
    [67, 544, -0.3],
    [463, 550, 0.5],
  ])
    bean(c, x, y, 1, a);
}
function grounds(c, { grind, roast, stage, flow, time, reduced }) {
  const color = { bright: "#ce803c", house: "#a75b30", dark: "#773722" }[roast];
  c.save();
  const glass = new Path2D();
  glass.roundRect(90, 350, 140, 72, 9);
  c.clip(glass);
  if (stage === "grind" && flow > 0 && !reduced) {
    for (let i = 0; i < 24; i++)
      oval(c, 160 + Math.sin(i * 5.71) * (13 + i), 345 + ((i * 13 + time * 235) % 80), 2, 2.8, color);
  }
  c.translate(0, 425 - grind * 57);
  paint(c, "M88 12Q150 -20 229 12V72H88Z", gradient(c, 0, -3, 0, 60, [color, "#451c14"]));
  for (let i = 0; i < 170; i++)
    oval(c, 93 + ((i * 31.6) % 139), 3 + (i % 12) * 5 + Math.sin(i) * 3, 1.6, 0.95, i % 2 ? "#ffdc8080" : "#33171892");
  c.restore();
  paint(c, "M98 351l9 70h17l-9 -70zM122 351l9 70h5l-9 -70Z", "#ffefcd3d");
  for (let i = 0; i < 5; i++) box(c, i % 2 ? 212 : 201, 356 + i * 14, i % 2 ? 13 : 24, 2, 1, paper);
}
function handle(c, x, y, r, target) {
  c.save();
  c.translate(x, y);
  shadow(c, 7, 11, r * 1.4, r * 1.4, 0.98);
  oval(c, 0, 0, r + 3, r + 3, gradient(c, -r, -r, r, r, brass), ink, 2);
  const enamel = c.createRadialGradient(-r * 0.4, -r * 0.5, 1, -r * 0.05, 0, r);
  for (const [stop, col] of [
    [0, "#ffbf69"],
    [0.22, "#ff6c36"],
    [0.53, "#e3381b"],
    [0.8, "#941d19"],
    [0.95, "#5d1b20"],
    [1, "#e55029"],
  ])
    enamel.addColorStop(stop, col);
  oval(c, 0, 0, r, r, enamel, ink, 2);
  oval(c, -r * 0.32, -r * 0.5, r * 0.29, r * 0.14, "#fffcce");
  oval(c, r * 0.13, -r * 0.49, r * 0.08, r * 0.08, "#fff5c9");
  if (target) {
    oval(c, 0, 0, r + 5, r + 5, null, "#fffad1", 3);
    oval(c, 0, 0, r + 9, r + 9, null, "#ffd451d9", 3);
  }
  c.restore();
}
function crank(c, { angle, stage, grind }) {
  const gilded = gradient(c, 57, 104, 246, 305, brass);
  const center = gradient(c, 74, 110, 227, 327, ["#4f9981", "#24433f", "#285f54", "#103434", "#152530"]);
  oval(c, 162, 226, 117, 117, "#1f101c91");
  oval(c, 160, 220, 115, 115, gilded, ink, 4);
  oval(c, 160, 220, 106, 106, center, ink, 3);
  oval(c, 160, 220, 95, 95, null, "#0d252e", 9);
  oval(c, 160, 220, 94, 94, null, gilded, 5);
  oval(c, 160, 220, 84, 84, null, "#eeca707a", 2);
  if (stage === "grind" && grind > 0) {
    const progress = new Path2D();
    progress.arc(160, 220, 110, -Math.PI / 2, 2 * Math.PI * grind - Math.PI / 2);
    paint(c, progress, null, "#fff6be", 6);
  }
  for (let i = 0; i < 60; i++) {
    const a = (i * Math.PI) / 30;
    oval(c, 160 + Math.cos(a) * 74, 220 + Math.sin(a) * 74, i % 5 ? 1 : 3, i % 5 ? 1 : 3, paper);
  }
  c.save();
  c.translate(160, 220);
  c.rotate(angle);
  for (let i = 0; i < 6; i++) {
    const rib = "M10 -12 Q61 -1 91 -11 V11 Q60 1 10 12Z";
    paint(c, rib, i ? "#518a74" : gradient(c, 0, -12, 0, 12, brass), ink);
    box(c, 19, -5, 66, 2, 1, "#ffdfaa87");
    c.rotate(Math.PI / 3);
  }
  c.restore();
  oval(c, 160, 220, 38, 38, gilded, ink, 3);
  oval(c, 160, 220, 29, 29, jade, ink);
  text(c, "π", 160, 232, "bold italic 46px Georgia,serif", paper);
  handle(c, 160 + 94 * Math.cos(angle), 220 + 94 * Math.sin(angle), 24, stage === "grind");
}
export function controls(c, state) {
  grounds(c, state);
  crank(c, state);
  c.save();
  c.translate(343, 135);
  c.rotate(-2.35 + state.flow * (state.stage === "brew" ? 2.84 : 0));
  paint(c, "M-4 8L0 -31L4 8Z", "#ab2516");
  screw(c, 0, 0, 5);
  c.restore();
  const y = 128 + 84 * state.lever;
  box(c, 694, Math.min(169, y), 12, Math.abs(169 - y) + 3, 2, gradient(c, 694, 0, 706, 0, chrome));
  handle(c, 700, y, 29, state.stage === "brew");
}
