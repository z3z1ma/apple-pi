import { brush, maple } from "./tea-valley.js";

export const teas = [
  { name: "Sencha", note: "Spring grass, sweet pea", leaf: "#6b923a", brew: "#bfd54a" },
  { name: "Hōjicha", note: "Toasted barley, woodsmoke", leaf: "#804322", brew: "#c2661e" },
  { name: "Oolong", note: "Wild orchid, ripe peach", leaf: "#426849", brew: "#f2ad31" },
];
function leaves({ c, line, oval }, tea, n) {
  for (let i = 0; i < n; i++) {
    c.save();
    c.translate(29 * Math.cos(i * 7.12), 12 * Math.sin(i * 3.51));
    c.rotate(1.7 * i);
    if (tea === teas[2]) {
      oval(0, 2, 8, 6, "#263628");
      oval(0, 0, 8, 6, tea.leaf);
      line("M-5 0Q1 -6 5 0", "#bfba61", 1.5);
    } else if (tea === teas[1]) {
      line("M-11 -3L9 3", tea.leaf, 5);
      line("M-11 -4L9 2", "#d2914f", 1.5);
    } else {
      line("M-16 0Q-5 -9 18 -1Q3 10 -16 0", tea.leaf);
      line("M-14 0L12 -1", i % 2 ? "#efca6c" : "#423429", 1.2);
    }
    c.restore();
  }
}
export function sample(tea) {
  const node = document.createElement("canvas");
  node.width = 128;
  node.height = 98;
  const b = brush(node.getContext("2d"));
  b.c.translate(64, 52);
  b.oval(0, 1, 58, 40, "#d6c59b");
  b.oval(0, -3, 58, 39, "#fffdf2");
  b.oval(0, -3, 53, 35, "#305775", 3);
  leaves(b, tea, 27);
  return node;
}
function handle({ c, line, oval }) {
  const hoop = "M-112 -45 C-185 -301 154 -334 109 -45";
  line(hoop, "#161d23", 23);
  line(hoop, "#40504e", 13);
  line(hoop, "#242b30", 9);
  line("M-113 -166 Q-93 -221 -32 -233", "#94a19a", 2.5);
  c.save();
  c.rotate(-0.05);
  for (let i = -8; i <= 8; i++) {
    const x = i * 7,
      y = -242 + 0.004 * x * x;
    line(`M${x - 3} ${y - 10}l7 20`, "#3a241d", 10);
    line(`M${x - 3} ${y - 10}l7 20`, "#c58243", 7);
    line(`M${x - 4} ${y - 9}l4 10`, "#f3c573", 2);
  }
  c.restore();
  for (const x of [-118, 112]) {
    oval(x, -56, 17, 21, "#121c22");
    oval(x, -53, 10, 11, "#8b6240");
    oval(x, -54, 7, 7, "#e5ac63");
  }
}
function iron({ c, line, oval, gradient }) {
  const round = "M-141 -24 C-129 -105 109 -124 144 -25 Q163 73 89 96 Q0 121 -101 92 Q-158 67 -141 -24Z";
  oval(0, 95, 95, 19, "#15181d");
  line(round, gradient(-155, 0, 144, 0, "#192226", "#28313a", "#3f504f", "#232d33", "#131b22"));
  c.save();
  c.clip(new Path2D(round));
  for (let j = -5; j < 7; j++)
    for (let i = -10; i <= 10; i++) {
      const x = (i + (j % 2) * 0.5) * 15,
        y = j * 13 + 14 - x * x * 0.0013;
      oval(x, y, 4.8, 4.4, "#0c171fc9");
      oval(x, y - 1, 4, 3.6, "#303b40");
      oval(x + 1, y - 3, 2.8, 1.4, "#9ab0a284");
    }
  c.restore();
  line(round, "#101b21", 3);
  oval(0, -65, 114, 32, "#10191f");
  oval(0, -73, 109, 31, "#4d5c57");
  oval(0, -73, 106, 29, "#18252a");
  oval(0, -78, 98, 29, gradient(-80, 0, 95, 0, "#303d40", "#63716a", "#293334"));
  oval(0, -81, 76, 19, "#af864e", 2);
  oval(0, -84, 57, 14, "#16252b", 2);
  oval(0, -88, 34, 10, "#202327");
  oval(0, -98, 15, 16, "#543723");
  oval(0, -109, 20, 10, "#cf8c3d");
  oval(1, -112, 16, 7, "#fbd380");
}
function spout({ line, oval, gradient }) {
  const tip = "M124 -20 Q170 -16 183 -67 Q187 -85 211 -81L219 -74 C181 -44 212 27 131 47";
  line(tip, gradient(142, -62, 193, 5, "#657365", "#3e4c4c", "#202830", "#0c1820"));
  line("M216 -73C181 -44 212 27 131 47", "#0e151b", 4);
  line("M142 -15 Q176 -20 188 -64", "#97a198", 3);
  oval(201, -77, 20, 8, "#c99651");
  oval(202, -78, 16, 5, "#17212a");
}
export function kettlePlate() {
  const plate = document.createElement("canvas");
  plate.width = 820;
  plate.height = 800;
  const b = brush(plate.getContext("2d"));
  b.c.scale(2, 2);
  b.c.translate(170, 270);
  iron(b);
  spout(b);
  handle(b);
  b.line("M-117 -53q-23 48 -47 81", "#d64b24", 6);
  b.oval(-145, -6, 10, 10, "#f3ad43");
  b.oval(-153, 5, 8, 8, "#af371f");
  for (let i = 0; i < 9; i++) b.line(`M-159 15l${i * 2.3 - 18} 42`, i % 2 ? "#a12a1b" : "#ef642e", 4);
  return plate;
}
function porcelain(b, ink, glaze) {
  const { line, oval, gradient } = b;
  oval(0, 53, 44, 13, "#1a2835");
  oval(0, 48, 44, 13, "#f7e7bf");
  line("M-74 -37Q-73 44 -42 51Q0 66 43 51Q73 44 74 -37Z", glaze);
  line("M-54 33 Q0 59 54 33", ink, 2);
  line("M-60 26 Q0 54 60 26", ink, 2);
  maple(b, 0, 8, 26, -0.68, ink);
  maple(b, -49, -2, 12, 0.62, ink);
  maple(b, 47, 2, 12, 1.32, ink);
  line("M41 -21Q39 25 29 32Q54 17 52 -22", "#fffef526");
  oval(0, -37, 74.5, 27, "#e1b771");
  oval(0, -38, 73, 26, "#fff9d8");
  oval(0, -38, 66, 21.5, gradient(-61, -37, 49, -41, "#bbbaac", "#f7eaca", "#a79f88"));
  oval(0, -38, 67, 22, "#364d60", 1.5);
}
export function cup(b, tea, level, near, bloom, splash) {
  const { c, oval, gradient, line } = b;
  const glaze = near ? ["#0b1b38", "#134672", "#295484", "#0b274d"] : ["#a3a294", "#e9dfbd", "#fef9dc", "#afa998"];
  porcelain(b, near ? "#fff6d9" : "#154076", gradient(-76, 0, 74, 0, ...glaze));
  c.save();
  const rim = new Path2D();
  rim.ellipse(0, -38, 66, 21, 0, 0, Math.PI * 2);
  c.clip(rim);
  const y = -23 - level * 14;
  c.translate(0, y);
  oval(0, 0, 64, 19, "#fff2b3");
  c.globalAlpha = 0.25 + 0.75 * bloom;
  oval(0, 0, 64, 19, gradient(0, -16, 0, 15, tea.leaf, tea.brew, "#ffee86"));
  c.globalAlpha = 1 - level * 0.8;
  leaves(b, tea, 7);
  c.globalAlpha = 1;
  line("M26 13Q61 7 60 -2", "#fff7c1", 2);
  if (splash) oval(0, 0, 12 + 29 * splash, 3 + 10 * splash, "#fffbe8ba", 2);
  c.restore();
}
