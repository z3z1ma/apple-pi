// Two inks, no white: the cuts expose the actual paper, including its grain.
// Seed the plate, not its pixels: keep each scene intact across reflows.
const black = "#211f19",
  red = "#993323",
  cut = null;
const { PI, cos, sin } = Math;
function block(c, seed) {
  let n = 7;
  for (const s of seed) n = (31 * n + s.codePointAt(0)) >>> 0;
  function random() {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return n / 4294967296;
  }
  function mark(path, ink = black, weight = 0) {
    c.globalCompositeOperation = ink ? "source-over" : "destination-out";
    c.fillStyle = c.strokeStyle = ink ?? black;
    const p = typeof path === "string" ? new Path2D(path) : path;
    if (weight) {
      c.lineWidth = weight;
      c.stroke(p);
    } else c.fill(p);
  }
  function oval(x, y, rx, ry = rx, ink, weight, angle = 0) {
    const p = new Path2D();
    p.ellipse(x, y, rx, ry, angle, 0, 2 * PI);
    mark(p, ink, weight);
  }
  function line(x, y, u, v, weight, ink) {
    const p = new Path2D();
    p.moveTo(x, y);
    p.lineTo(u, v);
    mark(p, ink, weight);
  }
  // Diffuse consecutive issue numbers before choosing a scene.
  random();
  random();
  return { c, random, mark, oval, line };
}
function sunrise({ line, oval, random }, x, y, r) {
  for (let i = 0; i < 124; i++) {
    const a = (i * PI) / 62,
      d = r + 9 + 5 * random(),
      end = d + random() * 125;
    line(x + d * cos(a), y + d * sin(a), x + end * cos(a), y + end * sin(a), i % 3 ? 0.77 : 1.4);
  }
  oval(x, y, r, r, red);
  for (let i = 0; i < 12; i++) {
    const h = y + r - 2 - i * 2.7;
    line(x - r, h, x + r, h, 2.5 - i * 0.18, cut);
  }
}
function flock({ c, mark, random }, x, y) {
  for (let i = 0; i < 6; i++) {
    c.save();
    c.translate(x + i * 32 + random() * 17, y + random() * 29 - i * 6);
    c.rotate(random() - 0.5);
    const scale = 0.58 + random() * 0.58;
    c.scale(scale, scale);
    mark("M-16 -6Q-4 -6 0 0Q6 -7 17 -6Q6 -4 0 5Q-6 -3 -16 -6");
    c.restore();
  }
}
function ridge({ c, mark, random, line }, base, phase, step) {
  const p = new Path2D();
  p.moveTo(-10, 220);
  for (let x = -10; x <= 970; x += 4) {
    const y = base + 28 * sin(x / 74 + phase) + 6 * cos(x / 21) + random() * 5;
    p.lineTo(x, y);
  }
  p.lineTo(970, 220);
  mark(p, cut);
  mark(p, black, 1.6);
  c.save();
  c.clip(p);
  for (let x = -20; x < 1060; x += step) line(x, 60, x - 93, 216, 1 + random());
  c.restore();
}
function skyline({ line, random }) {
  for (let x = 0; x < 960;) {
    const w = 8 + random() * 19,
      h = 19 + random() ** 2 * 65;
    line(x, 201, x, 201 - h, w);
    if (h > 71) line(x, 201 - h, x, 182 - h, 1.9);
    for (let y = 206 - h; y < 191; y += 4) line(x - w * 0.4, y, x + w * 0.1, y, 1 + random(), cut);
    x += w * 0.84;
  }
}
function dome({ mark, oval, line }) {
  mark("M606 164V125A84 84 0 0 1 774 125V164Z", cut, 4);
  mark("M606 164V125A84 84 0 0 1 774 125V164Z");
  for (let i = 0; i < 28; i++) {
    const x = 611 + i * 5.7;
    mark(`M${x} 122 Q${x} 59 690 44`, cut, i < 11 ? 3.8 : 2.8 - i * 0.07);
  }
  mark("M599 127H781M602 154H778", black, 8);
  mark("M600 125H780M603 152H777M604 160H776", cut, 2.2);
  for (let i = 0; i < 28; i++) line(612 + 5.8 * i, 134, 612 + 5.8 * i, i % 4 ? 141 : 149, 2, cut);
  mark("M639 126 Q639 64 676 40 L704 41 Q679 66 679 126Z");
  mark("M639 126 Q639 64 676 40 M704 41 Q679 66 679 126", cut, 3);
  mark("M551 86L572 53 666 103 656 121Z", cut, 6);
  mark("M551 86L572 53 666 103 656 121Z");
  mark("M564 74L656 110M582 62L569 88M616 80L604 99M626 85L616 103", cut, 2.6);
  oval(563, 70, 11, 20, black, 0, 0.55);
  oval(563, 70, 7, 16, cut, 2.2, 0.55);
  oval(560, 64, 2.6, 4, cut);
  mark("M531 163H861V205H531ZM524 159H864V168H524Z");
  for (let i = 0; i < 28; i++) line(541 + 11.45 * i, 172, 541 + 11.45 * i, i % 3 ? 195 : 184, 8, cut);
  line(527, 165, 857, 165, 2, cut);
  for (const x of [597, 782]) {
    line(x, 199, x, 146, 19);
    line(x, 198, x, 164, 9, cut);
    oval(x, 155, 5, 5, cut, 1.8);
  }
}
function sheds({ mark, line }) {
  for (let i = 0; i < 4; i++) {
    const x = 102 + i * 61;
    mark(`M${x} 162l62 -34v74h-62Z`);
    line(x, 162, x + 62, 128, 2.2, cut);
    for (let j = 0; j < 6; j++) {
      const u = x + 6 + j * 10;
      line(u, 165 - j * 5, u, 170, 7, cut);
      line(u, 175, u, 195, 6, cut);
    }
  }
}
function library({ c, mark, line, oval }) {
  for (const [x, r] of [
    [147, 40],
    [316, 40],
    [232, 56],
  ]) {
    c.save();
    c.translate(x, 155);
    c.scale(r / 55, r / 55);
    mark("M-55 65V0A55 55 0 1 1 55 0V65Z");
    mark("M-51 0A51 51 0 0 1 51 0 M-40 0A40 40 0 0 1 40 0", cut, 2);
    for (let i = 0; i < 14; i++) {
      const a = ((i + 0.5) * PI) / 14;
      line(9 * cos(a), -9 * sin(a), 34 * cos(a), -34 * sin(a), 5, cut);
    }
    oval(0, 0, 6, 6, red);
    line(-51, 5, 51, 5, 3, cut);
    for (let i = -4; i <= 4; i++) line(i * 10, 12, i * 10, 38, 6, cut);
    c.restore();
  }
}
function water({ random, line, mark }, sun) {
  mark("M0 206H960V300H0Z", cut);
  for (let i = 0; i < 550; i++) {
    const x = random() * 960,
      y = 207 + random() * 95;
    const color = Math.abs(x - sun) < 65 * random() ? red : black;
    line(x, y, x + 2 + random() * 49, y + random(), 0.65 + random() * 1.76, color);
  }
}
function bridge({ line, mark, oval }) {
  mark("M91 250 Q386 109 681 250 H571 Q383 138 209 250Z");
  mark("M90 250Q386 109 684 250 M99 230Q386 87 677 230", black, 6);
  mark("M90 254Q386 113 684 254 M90 242Q386 101 684 242", cut, 2.1);
  for (let i = -10; i <= 10; i++) {
    const x = 386 + i * 28,
      y = 159 + i * i * 0.68;
    line(x, y - 3, x, y + 23, 5);
    if (i % 3 === 0) oval(x, y - 5, 4.4);
    line(x, y + 28, x - i * 1.4, y + 38, 1.6, cut);
  }
}
// Wind-pruned pines. The broken strokes at their tips stay sharp on newsprint.
function pine({ c, random, line, oval, mark }, x, y, s) {
  c.save();
  c.translate(x, y);
  c.scale(s, Math.abs(s));
  mark("M-14 0Q16 -78 0 -135L39 -190L9 -132Q28 -61 12 0Z");
  mark("M-8 0Q18 -78 5 -131", cut, 2);
  for (let i = 0; i < 7; i++) {
    const u = (i % 2 ? -65 : 79) * (1 - i * 0.095) + i * 3,
      v = -85 - i * 17;
    line(i < 5 ? 9 : 18, v + 38, u, v, 7 - i * 0.57);
    for (let j = 0; j < 48; j++) {
      const px = u + (random() - 0.5) * (117 - i * 7),
        py = v + random() * 17;
      oval(px, py, 6 + random() * 10, 5 + random() * 8);
      line(px, py, px + random() * 16 - 6, py - 19 * random(), 2.4);
    }
    for (let j = 0; j < 33; j++) {
      const px = u + (random() - 0.5) * 84,
        py = v + random() * 14;
      line(px, py, px + random() * 9 - 4, py - 3 - random() * 5, 1.45, cut);
    }
  }
  c.restore();
}
function bank({ line, random, mark, c }) {
  const path = new Path2D(
    "M0 196 Q79 182 176 213 L253 227 L154 236 L214 251 L108 258 L278 300 H0Z M960 196Q823 184 731 216L641 227L692 232L553 254L789 249L671 277L757 283L713 300H960Z",
  );
  mark(path);
  c.save();
  c.clip(path);
  for (let i = 0; i < 400; i++) {
    const x = random() * 960,
      y = 204 + random() * 96;
    line(x, y, x + random() * 43, y - random() * 2, 1 + random() * 0.9, cut);
  }
  c.restore();
}
function moonlight({ mark, oval, random, line }, x) {
  mark("M0 0H960V201H0Z");
  for (let i = 0; i < 250; i++) {
    const u = random() * 960,
      v = random() * 136,
      r = 0.5 + random() ** 3 * 2;
    oval(u, v, r, r, cut);
    if (i % 17 === 0) {
      line(u, v - 8, u, v + 8, 1, cut);
      line(u - 5, v, u + 5, v, 1, cut);
    }
  }
  for (let i = 0; i < 4; i++) oval(x, 72, 60 + i * 7, 60 + i * 7, cut, 1.7 - i * 0.36);
  oval(x, 72, 53, 53, cut);
  oval(x + 21, 62, 46);
  oval(x - 18, 78, 4, 4, red);
  for (let i = 0; i < 13; i++) {
    const u = x - 200 + random() * 225,
      y = 89 + random() * 19;
    line(u, y, u + random() * 140, y, 1 + random() * 4, cut);
  }
}
function shower({ random, line, oval }, x) {
  oval(x, 84, 45, 45, red);
  for (let i = 0; i < 58; i++) {
    const u = random() * 1140 - 180,
      y = random() ** 2 * 110;
    line(u, y, u + random() * 135, y, random() * 2.2 + 0.6);
  }
  for (let i = 0; i < 340; i++) {
    const u = random() * 1050,
      y = random() * 153;
    line(u, y, u - 36, y + 55, random() + 0.5);
  }
}
// Stagger consecutive issues deliberately. These are rotating picture plates,
// not a claim about the weather or the time of anyone's visit.
function panorama(b, seed) {
  const { random } = b;
  const x = 299 + random() * 155;
  const scene = Math.abs(Date.parse(seed) / 86400000) % 3;
  if (scene === 0) moonlight(b, x);
  else if (scene === 2) shower(b, x);
  else sunrise(b, x, 67 + random() * 30, 46 + random() * 20);
  ridge(b, 119, random() * 6, 7);
  ridge(b, 149, random() * 6, 4);
  if (scene !== 0) flock(b, x - 164, 51);
  skyline(b);
  if (random() < 0.5) sheds(b);
  else library(b);
  dome(b);
  water(b, x);
  bridge(b);
  bank(b);
  if (scene === 2) {
    b.mark("M355 257L477 260 450 281H382ZM411 257L420 214 470 259Z", cut, 6);
    b.mark("M355 257L477 260 450 281H382ZM411 257L420 214 470 259Z", red);
    b.mark("M354 257L412 274 477 260 M410 274L420 214", cut, 2.7);
    b.oval(413, 283, 88, 6, black, 2);
  }
  pine(b, 772, 230, -0.46);
  pine(b, 880, 258, -0.94 - random() * 0.23);
  pine(b, 39, 266, 1 + random() * 0.28);
  pine(b, 145, 246, 0.46);
}
function emblem({ oval, mark, line }) {
  oval(150, 150, 143, 143, black, 8);
  oval(150, 150, 131, 131, black, 3);
  oval(150, 150, 96, 96, red);
  for (let i = 0; i < 56; i++) {
    const a = (i * PI) / 28;
    const r = i % 2 ? 110 : 101;
    line(150 + cos(a) * r, 150 + sin(a) * r, 150 + cos(a) * 125, 150 + sin(a) * 125, 4);
  }
  mark(
    "M73 132 Q80 92 111 92 H200 Q216 92 225 83 Q225 121 196 121 H191 Q172 203 216 169 Q208 211 180 207 Q148 204 166 121 H137 Q128 202 104 207 Q78 209 88 184 Q112 173 115 121 H99 Q84 121 73 132",
    cut,
  );
}
function stars({ random, mark, c }) {
  for (let i = 0; i < 38; i++) {
    c.save();
    c.translate(random() * 450, random() * 277);
    const s = random() ** 3 + 0.24;
    c.scale(s, s);
    mark("M0 -8 L1 -1 7 0 1 1 0 8 -1 1 -7 0 -1 -1");
    c.restore();
  }
}
function telescope(b) {
  const { c, line, oval, mark, random } = b;
  stars(b);
  oval(234, 140, 124, 124, red, 2);
  oval(234, 140, 119, 119, red, 1);
  oval(234, 140, 203, 61, red, 1.65, -0.4);
  oval(66, 202, 11, 11, red);
  oval(236, 273, 132, 5);
  for (const d of [-1, 0, 1]) {
    line(224, 148, 224 + 92 * d, 272, 15);
    line(222, 148, 222 + 92 * d, 272, 3, cut);
  }
  c.translate(224, 135);
  c.rotate(-0.36 - random() * 0.36);
  mark("M-166 -8H-61V8H-166Z M-106 -17L135 -27V27L-106 17Z M78 -36H154V36H78Z");
  for (let i = 0; i < 7; i++) line(-103, -14 + i * 4, 142, -23 + i * 5.9, 3.4 - i * 0.38, cut);
  for (const x of [-143, -102, -74, 39, 82, 132]) {
    const h = x > 71 ? 38 : x < -110 ? 12 : 27;
    line(x, -h, x, h, 13);
    line(x - 3, -h, x - 3, h, 2.2, cut);
  }
  oval(151, 0, 14, 37);
  oval(151, 0, 10, 32, cut, 2.5);
  oval(149, -12, 3.6, 10, cut);
  oval(-9, 22, 25);
  oval(-9, 22, 18, 18, cut, 3);
  oval(-9, 22, 5, 5, cut);
}
function swallow(b) {
  const { line, mark, oval, random } = b;
  sunrise(b, 289, 118, 81);
  flock(b, 25, 63);
  mark(
    "M26 181 Q91 184 157 162 L181 141 Q132 113 98 82 Q213 82 246 123 Q272 96 300 113 L332 110 L299 125 Q266 157 243 159 Q224 208 243 274 Q168 227 168 177 L157 175 Q109 191 77 237 L121 181 Q67 191 26 181",
  );
  mark("M197 163Q231 148 289 125Q261 150 240 153L223 185Z M130 168L182 158L222 123Q205 152 130 168", cut);
  oval(284, 115, 4, 4, cut);
  oval(285, 115, 2.6);
  for (let i = 0; i < 12; i++) {
    const d = i * 4;
    line(171 + d, 173 + random() * 30, 226 + d * 0.2, 260 - d, 2 - random(), cut);
    line(118 + d, 85 + d * 0.53, 210 + d * 0.36, 100 + d * 0.74, 1.5, cut);
  }
}
function fish({ c, line, mark, oval, random }) {
  for (let i = 0; i < 12; i++) {
    const r = 45 + i * 17;
    oval(235, 149, r, r * 0.42, i < 4 ? red : black, 1 + random(), -0.26);
  }
  c.translate(232, 155);
  c.rotate(-0.26);
  const carp =
    "M158 0Q146 -47 63 -55 Q35 -89 -41 -49 L-16 -43 Q-63 -38 -105 -10 Q-153 -65 -206 -40 Q-160 -32 -143 0 Q-162 49 -191 62 Q-135 55 -103 9 Q-69 9 -30 26 Q-45 76 -5 70 L24 39 Q41 45 56 46 Q60 104 106 97 L96 42 Q149 28 158 0";
  mark(carp, cut, 10);
  mark(carp);
  mark("M95 -47Q55 13 94 40 Q82 43 74 42 Q42 3 95 -47 M91 -46 Q126 -36 144 -15 Q117 -34 91 -30", cut);
  mark("M115 11 Q201 52 179 -8 M123 17 Q158 46 182 26", black, 2.5);
  oval(124, -12, 11, 11, cut);
  oval(126, -12, 8);
  oval(124, -16, 2.5, 2.5, cut);
  for (let i = 0; i < 8; i++) {
    const x = 53 - i * 18,
      h = 4 - Math.floor(i / 2);
    for (let j = 1 - h; j < h; j++) {
      const y = j * 10;
      mark(`M${x} ${y - 6} q-21 5 -3 12`, cut, 2.5);
    }
    line(-108, 0, -143 - i * 4, -34 - i, 1.7, cut);
    line(-108, 2, -137 - i * 5, 29 + i * 3, 1.7, cut);
    line(64 + i * 3, 43, 81 + i * 2, 85 + random() * 6, 1.8, cut);
  }
  oval(14, -15, 19, 16, red);
  oval(-9, -8, 12, 9, red);
}
function rose(b) {
  const { c, oval, mark, line } = b;
  stars(b);
  c.translate(225, 150);
  for (const radius of [87, 92, 109, 116]) oval(0, 0, radius, radius, black, radius === 116 ? 4 : 1.5);
  for (let i = 0; i < 96; i++) {
    const radius = i % 4 ? 100 : 94;
    line(0, 107, 0, radius, i % 4 ? 1.8 : 3);
    c.rotate(PI / 48);
  }
  for (let i = 0; i < 8; i++) {
    const radius = i % 2 ? 86 : 145,
      ink = i % 2 ? black : red;
    const path = `M-18 -25L0 -${radius}L18 -25Z`;
    mark(path, cut);
    mark(path, ink, 3);
    mark(`M0 -24V-${radius}L18 -25Z`, ink);
    c.rotate(PI / 4);
  }
  oval(0, 0, 36);
  oval(0, 0, 31, 31, cut, 3);
  oval(0, 0, 16, 16, red);
  oval(-6, -6, 4, 4, cut);
}
function quill({ mark, oval, random, line }) {
  for (let i = 0; i < 70; i++) {
    const x = 29 + random() * 333,
      y = 251 + random() * 27;
    line(x, y, x + random() * 62, y, 1 + random());
  }
  mark("M162 202Q211 24 405 13 L379 59 L345 72 L364 75 Q307 157 210 164 L172 203Z");
  mark("M186 167Q278 60 392 22Q308 59 205 159Z", cut);
  for (let i = 0; i < 19; i++) {
    const x = 203 + i * 8;
    const y = 158 - i * 3 - i * i * 0.12;
    line(x, y, x + 13 + random() * 18, y - 6, 1 + random(), cut);
    line(x - 16, y - 18, x - 1, y - 52, 1.6, cut);
  }
  mark("M84 178 H180 V201 L213 215 V262 H50 V215 L84 201Z");
  oval(132, 179, 53, 10);
  oval(132, 180, 41, 6, cut, 2.6);
  mark("M140 178 Q236 74 273 72L151 180Z");
  mark("M91 191H168 M64 217 H202 M61 253 H202", cut, 3);
  for (let i = 0; i < 8; i++) line(61 + i * 4, 222, 61 + i * 4, 247, 3 - 0.26 * i, cut);
  oval(132, 235, 28, 15, red);
  oval(132, 235, 21, 11, cut, 1.8);
  mark("M285 237Q326 215 386 235L355 248L378 252L302 256L329 247Z", red);
  oval(338, 202, 5, 9, red);
  oval(357, 193, 2, 3, red);
}
export function engrave(canvas, seed, kind) {
  const width = kind === "seal" ? 300 : kind === "banner" ? 960 : 450;
  const density = Math.min(3, window.devicePixelRatio);
  const w = canvas.clientWidth || width,
    h = canvas.clientHeight || 300;
  canvas.width = Math.round(w * density);
  canvas.height = Math.round(h * density);
  const c = canvas.getContext("2d");
  c.scale(canvas.width / width, canvas.height / 300);
  c.lineJoin = "round";
  const b = block(c, seed);
  if (kind === "seal") return emblem(b);
  const draw = kind === "banner" ? panorama : [fish, telescope, swallow, rose, quill][Math.floor(b.random() * 5)];
  if (b.random() < 0.5) {
    c.translate(width, 0);
    c.scale(-1, 1);
  }
  draw(b, seed);
}
