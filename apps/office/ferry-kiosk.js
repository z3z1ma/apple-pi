import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
import { deckY } from "./promenade-plan.js";
const enamel = 0x103d43,
  coal = 0x192632,
  brass = 0xd79744,
  glint = 0xffcf7c,
  red = 0xb93924;
const paper = "#fff0cc",
  ink = "#103d43",
  vermillion = "#b93924",
  gold = "#ffc564";
const sides = [-1, 1];

// A two-pass block print of the same little packet. The mast, red band
// on the funnel and pennant help identify her among the other boats.
function packet(c) {
  c.fillStyle = vermillion;
  c.beginPath();
  c.arc(297, 160, 136, 0, 7);
  c.fill();
  c.fillStyle = paper;
  for (const [x, y, w] of [
    [84, 99, 134],
    [103, 111, 141],
    [332, 133, 144],
    [310, 146, 133],
  ])
    c.fillRect(x, y, w, 6);
  c.fillStyle = ink;
  c.fill(new Path2D("M34 220L103 236L471 228L456 280H88Z"));
  c.fillRect(138, 166, 235, 72);
  c.fillRect(123, 154, 267, 17);
  c.fillRect(296, 105, 42, 61);
  c.fillRect(190, 71, 7, 99);
  c.fillRect(162, 113, 63, 7);
  c.fillRect(425, 144, 6, 92);
  c.fillStyle = paper;
  c.fillRect(296, 118, 42, 10);
  c.fillRect(36, 249, 448, 6);
  for (let i = 0; i < 5; i++) c.fillRect(149 + i * 43, 179, 36, 37);
  c.fillStyle = vermillion;
  c.fill(new Path2D("M430 145H490L468 164L490 182H430Z"));
  c.fillStyle = gold;
  c.fill(new Path2D("M434 164L448 154L462 164L448 174Z"));
  c.fillStyle = ink;
  for (let i = 0; i < 4; i++) {
    const y = 270 + i * 12;
    c.fillRect(28 + i * 24, y, 456 - i * 46, 5);
    c.fillStyle = paper;
    c.fillRect(98 + i * 31, y, 54, 6);
    c.fillStyle = ink;
  }
}
function broadside(c) {
  c.fillStyle = paper;
  c.fillRect(0, 0, 512, 640);
  packet(c);
  c.textAlign = "center";
  c.font = "bold 31px system-ui";
  c.fillStyle = vermillion;
  c.fillText("瀬 戸 号    •    S E T O", 256, 363);
  c.fillStyle = ink;
  c.font = "bold 79px Georgia,serif";
  c.fillText("Canal ferry", 256, 447, 465);
  c.fillRect(32, 471, 448, 3);
  c.font = "bold 26px system-ui";
  c.fillText("WEST MARKET    /    98 SEC", 256, 513);
  c.fillStyle = ink;
  c.fillRect(0, 540, 512, 100);
  c.fillStyle = gold;
  c.font = "bold 41px system-ui";
  c.fillText("BOARD   HERE", 256, 605);
  c.strokeStyle = gold;
  c.lineWidth = 5;
  for (const x of [50, 462]) {
    c.beginPath();
    c.moveTo(x, 565);
    c.lineTo(x, 608);
    c.moveTo(x - 14, 594);
    c.lineTo(x, 608);
    c.lineTo(x + 14, 594);
    c.stroke();
  }
}
function bezel(g, x, z) {
  const h = deckY;
  for (const s of sides) {
    g.box(x, h + 1.28, z + s * 0.566, 0.498, 1.652, 0.081, brass);
    g.box(x, h + 1.28, z + s * 0.57, 0.513, 1.537, 0.037, glint);
    g.glow(x, h + 1.446, z + s * 0.613, 0.276, 1.191, 0.016);
    for (let j = -4; j <= 4; j++) g.box(x, h + 1.446 + j * 0.135, z + s * 0.623, 0.31, 0.018, 0.019, enamel);
    for (const i of sides) {
      g.box(x + i * 0.163, h + 1.446, z + s * 0.618, 0.041, 1.208, 0.036, enamel);
      for (const y of [0.549, 1.984]) g.facet(x + i * 0.251, h + y, z + s * 0.568, 0.048, 0.057, 0.057, glint);
    }
  }
}
function slot(g, x, z) {
  const h = deckY + 0.535;
  g.box(x + 0.233, h, z, 0.086, 0.167, 0.803, brass);
  g.box(x + 0.281, h, z, 0.019, 0.101, 0.688, coal);
  g.box(x + 0.344, h - 0.034, z, 0.152, 0.012, 0.415, 0xfbe4b2, 0, 0, -0.42);
  g.box(x + 0.373, h - 0.036, z, 0.045, 0.013, 0.416, red, 0, 0, -0.42);
  g.box(x + 0.299, h - 0.112, z, 0.241, 0.046, 0.83, enamel);
  g.box(x + 0.413, h - 0.099, z, 0.037, 0.057, 0.834, glint);
  for (const s of sides) g.facet(x + 0.236, h, z + s * 0.48, 0.087, 0.082, 0.082, brass);
}
export function boarding(g) {
  const x = -48.53,
    z = -24.9,
    h = deckY;
  g.block(x, z, 0.64, 1.26, 0, h + 2.33);
  g.action({
    id: "ferry",
    kind: "cruise",
    label: "Board the ferry",
    x: x + 0.038,
    y: h + 1.152,
    z,
    w: 0.8,
    h: 2.312,
    d: 1.26,
  });
  g.ao(x, z, 1.54, 2.21, h + 0.012);
  g.shine(x + 0.46, z, 3.15, h + 0.028);
  const map = paint(512, 640, broadside);
  const print = g.form(
    new T.PlaneGeometry(),
    new T.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0xffdfac, emissiveIntensity: 0.69 }),
    false,
    false,
  );
  g.box(x, h + 1.068, z, 0.437, 2.122, 1.16, enamel);
  for (const [y, w, b, d, c] of [
    [0.063, 0.616, 0.126, 1.252, coal],
    [0.149, 0.558, 0.067, 1.19, brass],
    [0.239, 0.492, 0.141, 1.175, red],
    [0.313, 0.507, 0.031, 1.184, glint],
    [0.698, 0.485, 0.051, 1.17, brass],
    [2.042, 0.539, 0.073, 1.232, brass],
    [2.104, 0.592, 0.065, 1.265, red],
    [2.17, 0.621, 0.066, 1.309, enamel],
    [2.216, 0.493, 0.042, 1.186, glint],
  ])
    g.box(x, h + y, z, w, b, d, c);
  bezel(g, x, z);
  slot(g, x, z);
  for (const s of sides) {
    print(x + s * 0.226, h + 1.367, z, 1.012, 1.265, 1, 0xffffff, (s * Math.PI) / 2);
    g.glow(x, h + 2.276, z + s * 0.422, 0.177, 0.085, 0.212);
    g.box(x, h + 2.336, z + s * 0.422, 0.211, 0.044, 0.247, enamel);
  }
}
