import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
import { shops } from "./shore-plan.js";
import { local } from "./shore-market.js";

const ink = 0x302b32,
  oak = 0x784237,
  rice = 0xffe3ba,
  honey = 0xd49a5a,
  bronze = 0x416c68;
const sides = [-1, 1];
// Limewash, curtain dye, ceramic glaze. Keep the roofs darker than the
// shutters at noon so that the dormers read clearly from the summit.
const finishes = [
  [0xffdfa7, 0xad3734, 0x355063],
  [0x91b9b6, 0x194f63, 0x815458],
  [0xffd4a1, 0x166f72, 0x436d71],
  [0xe29b73, 0x35426b, 0x4b475f],
  [0xf3cd8e, 0xc05b39, 0x443c48],
  [0xe9d9c7, 0x32597e, 0x586169],
  [0x9abfbd, 0xac4340, 0x905647],
  [0xe0a181, 0x367577, 0x4d6174],
  [0xfbd28d, 0x9c4238, 0x34465e],
  [0xb46c56, 0x283f57, 0x485267],
  [0xffdcc4, 0x36736b, 0x496364],
];
function tidePrint(c) {
  c.fillStyle = "#fff";
  c.fillRect(0, 0, 768, 256);
  c.fillStyle = "#341e2870";
  c.fillRect(0, 0, 768, 25);
  c.strokeStyle = "#5033309c";
  c.lineWidth = 6;
  for (let j = 0; j < 3; j++)
    for (let i = 0; i < 8; i++) {
      c.beginPath();
      c.arc(i * 128 - (j % 2) * 64, 236 + j * 29, 71, Math.PI, Math.PI * 2);
      c.stroke();
    }
  c.fillStyle = "#40232bba";
  c.fill(new Path2D("M336 90 Q404 48 478 115 Q405 172 345 128 L296 155 L309 107 L291 61 Z"));
  c.fillStyle = "#fff";
  c.beginPath();
  c.arc(433, 105, 8, 0, 7);
  c.fill();
  c.fillRect(0, 233, 768, 6);
  for (let k = 1; k < 5; k++) c.clearRect(153.6 * k - 2, 36, 5, 222);
}
function tiles(c, r) {
  for (let j = -1; j < 14; j++)
    for (let i = 0; i < 28; i++) {
      const x = (i * 1024) / 28,
        y = (j * 512) / 14;
      c.fillStyle = r() < 0.5 ? "#ffffff" : "#eaeaea";
      c.fillRect(x, y, 38, 37);
      c.fillStyle = "#15172882";
      c.fillRect(x, y, 37, 5);
      c.fillRect(x, y, 9, 37);
      c.fillStyle = "#fff";
      c.fillRect(x + 10, y, 4, 37);
      c.fillRect(x + 11, y + 33, 25, 2);
    }
}
// Backlit silhouettes in the upstairs windows. The darker pigment is
// present in the emission map too, so the shelf survives nightfall.
function screens(c) {
  const gradient = c.createRadialGradient(220, 142, 6, 248, 179, 320);
  gradient.addColorStop(0, "#fff5c1");
  gradient.addColorStop(0.52, "#ffdb9b");
  gradient.addColorStop(1, "#bc7466");
  c.fillStyle = gradient;
  c.fillRect(0, 0, 512, 384);
  c.fillStyle = "#8a473a8c";
  c.fillRect(0, 318, 512, 24);
  for (const x of [51, 261, 356, 420]) {
    const y = 296 - 58 * Math.cos(x) ** 2;
    c.beginPath();
    c.roundRect(x - 20, y - 8, 40, 324 - y, 12);
    c.fill();
    c.fillRect(x - 9, y - 27, 18, 29);
    c.fillRect(x - 12, y - 31, 24, 9);
  }
  c.fill(new Path2D("M135 320 Q98 279 137 253 L137 227 H170 V253 Q206 279 170 320 Z"));
  c.strokeStyle = "#7d4238b0";
  c.lineWidth = 4;
  for (let j = 0; j < 6; j++) {
    const x = 141 + 88 * Math.sin(j * 7),
      y = 128 - 38 * Math.cos(j * 17);
    c.beginPath();
    c.moveTo(154, 244);
    c.quadraticCurveTo(x, 167, x, y);
    c.stroke();
    c.beginPath();
    c.ellipse(x, y, 17, 11, j, 0, 7);
    c.fill();
  }
  c.fillStyle = "#743e41a6";
  c.fillRect(0, 353, 512, 31);
}
function stucco(c, r) {
  c.fillStyle = "#fff";
  c.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 7500; i++) {
    c.fillStyle = i % 2 ? "#63352f12" : "#996b5f15";
    c.fillRect(r() * 512, r() * 512, 1 + r() * 12, 1 + r() * 3);
  }
  const wash = c.createLinearGradient(0, 0, 0, 512);
  wash.addColorStop(0, "#301c387d");
  wash.addColorStop(0.17, "#96322a00");
  wash.addColorStop(0.78, "#c37a4d00");
  wash.addColorStop(1, "#692f3860");
  c.fillStyle = wash;
  c.fillRect(0, 0, 512, 512);
}
function flowerBox(g, frame, x, y, z) {
  const box = frame(g.box),
    leaves = frame(g.green),
    bloom = frame(g.pink);
  box(x, y - 0.738, z + 0.23, 1.82, 0.26, 0.34, 0x874736);
  box(x, y - 0.642, z + 0.23, 1.89, 0.062, 0.384, 0xbe754b);
  for (let j = 0; j < 10; j++) {
    const u = x + 0.174 * (j - 4.5),
      h = y - 0.551 + g.r() * 0.164;
    leaves(u, h, z + 0.29, 0.57, 0.52, 1, 0xe6edb9, g.r() - 0.49, 0.33);
    if (j % 3) bloom(u, h + 0.062, z + 0.43, 0.32, 0.31, 1, 0xff8384, g.r() - 0.5);
  }
}
function paperChain(g, x, from, to) {
  const n = Math.round((to - from) * 1.14),
    step = (to - from) / n;
  const height = (j) => 5.1 - 0.74 * Math.sin((j / n) * Math.PI);
  for (let j = 0; j < n; j++) {
    const y = height(j),
      dy = height(j + 1) - y,
      z = from + step * j;
    g.box(x, y + dy * 0.5, z + step * 0.5, 0.021, 0.021, Math.hypot(step, dy) + 0.026, ink, 0, -Math.atan2(dy, step));
    if (j > 0) g.hang(local(x, z, 0), 0, y - 0.25, 0, [0xf47549, rice, 0xffac52][j % 3]);
  }
}

function materials(g) {
  const triangle = new T.Shape([new T.Vector2(-0.5, 0), new T.Vector2(0, 1), new T.Vector2(0.5, 0)]);
  const prism = new T.ExtrudeGeometry(triangle, { bevelEnabled: false, depth: 1 }).translate(0, 0, -0.5);
  const textile = new T.MeshLambertMaterial({ map: paint(768, 256, tidePrint), alphaTest: 0.3, side: T.DoubleSide });
  const clay = new T.MeshLambertMaterial({ map: paint(1024, 512, (c) => tiles(c, g.r)) });
  const map = paint(512, 384, screens);
  const screen = new T.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0xff9171 });
  return {
    screen,
    panes: g.form(new T.PlaneGeometry(), screen, false),
    wall: g.form(new T.BoxGeometry(), new T.MeshLambertMaterial({ map: paint(512, 512, (c) => stucco(c, g.r)) })),
    gable: g.form(prism, new T.MeshLambertMaterial()),
    curtain: g.form(new T.PlaneGeometry(), textile),
    tile: g.form(new T.BoxGeometry(), clay),
  };
}
function roof(g, frame, w, d, h, stucco, slate, n) {
  const box = frame(g.box),
    tile = frame(g.tile);
  const slope = 0.36 + 0.05 * (n % 4),
    angle = Math.atan(slope),
    rise = w * 0.5 * slope;
  frame(g.gable)(0, h, 0, w, rise, d, stucco);
  box(0, h + rise + 0.09, 0, 0.34, 0.29, d + 1.25, ink);
  box(0, h + rise + 0.23, 0, 0.31, 0.096, d + 1.31, slate);
  for (const s of sides) {
    const span = w * 0.5 + 0.43;
    tile(
      s * span * 0.5,
      h + rise - span * slope * 0.5 + 0.07,
      0,
      span / Math.cos(angle),
      0.2,
      d + 1.01,
      slate,
      0,
      0,
      -s * angle,
    );
    box(s * span, h - 0.1, 0, 0.14, 0.18, d + 1.14, ink);
    box(0, h + rise + 0.165, s * (d * 0.5 + 0.61), 0.22, 0.43, 0.13, slate);
    const face = s * (d * 0.5 + 0.052);
    box(0, h + 0.05, face, w + 0.2, 0.18, 0.16, oak);
    box(0, h + rise * 0.5, face, 0.16, rise, 0.14, oak);
    for (const t of sides) {
      box(
        t * span * 0.5,
        h + rise - span * slope * 0.5 + 0.08,
        s * (d * 0.5 + 0.56),
        span / Math.cos(angle),
        0.24,
        0.14,
        ink,
        0,
        0,
        -t * angle,
      );
      box(t * w * 0.248, h + rise * 0.25, face, 0.11, rise * 0.53, 0.115, oak);
    }
  }
  if (n % 2 === 1) chimney(box, w, d, h + rise);
}
function chimney(box, w, d, y) {
  const x = w * 0.22,
    z = -d * 0.23;
  box(x, y - 0.63, z, 0.65, 2.46, 0.75, 0x9c5742);
  for (let j = 0; j < 4; j++) box(x, y - 0.2 * j + 0.45, z, 0.678, 0.042, 0.793, 0xe1ac82);
  box(x, y + 0.61, z, 0.81, 0.22, 0.88, ink);
  box(x, y + 0.78, z, 0.57, 0.15, 0.64, oak);
}
function windowBay(g, frame, x, y, z, w, lit, shutters) {
  const box = frame(g.box);
  box(x, y, z, w + 0.12, 1.56, 0.124, ink);
  if (lit) frame(g.panes)(x, y, z + 0.082, w, 1.38, 1, 0xffe2bf);
  else box(x, y, z + 0.074, w, 1.38, 0.039, 0x457078);
  if (y > 4 && g.r() < 0.43) flowerBox(g, frame, x, y, z);
  for (let j = -1; j <= 1; j++) box(x + j * w * 0.25, y, z + 0.1, 0.045, 1.45, 0.054, oak);
  for (const dh of [-0.71, 0.09, 0.44, 0.71]) box(x, y + dh, z + 0.11, w + 0.051, 0.044, 0.062, oak);
  box(x, y - 0.81, z + 0.11, w + 0.36, 0.094, 0.33, ink);
  if (!shutters) return;
  for (const t of sides) {
    box(x + t * (w * 0.5 + 0.2), y, z + 0.056, 0.282, 1.49, 0.12, bronze);
    for (const dh of [-0.48, 0.48]) box(x + t * (w * 0.5 + 0.2), y + dh, z + 0.125, 0.279, 0.096, 0.07, ink);
  }
}
function slidingDoor(g, frame, z, dye) {
  const box = frame(g.box);
  box(0, 1.24, z, 2.22, 2.48, 0.17, ink);
  for (const s of sides) {
    box(0.534 * s, 1.24, z + 0.07, 0.996, 2.38, 0.074, oak);
    box(0.534 * s, 1.41, z + 0.12, 0.881, 1.66, 0.037, 0x754434);
    for (let j = -3; j <= 3; j++) box(0.534 * s + j * 0.125, 1.39, z + 0.15, 0.042, 1.75, 0.048, honey);
    box(0.26 * s, 1, z + 0.201, 0.047, 0.37, 0.07, ink);
    box(0.26 * s, 1, z + 0.241, 0.035, 0.31, 0.045, honey);
  }
  box(0, 2.57, z + 0.195, 2.89, 0.061, 0.072, oak);
  frame(g.curtain)(0, 2.15, z + 0.211, 2.66, 0.873, 1, dye);
}
function balcony(g, frame, z, w) {
  const box = frame(g.box);
  box(0, 3.51, z + 0.39, w, 0.12, 0.87, ink);
  box(0, 4.36, z + 0.74, w + 0.13, 0.09, 0.13, oak);
  box(0, 4.4, z + 0.74, w + 0.23, 0.04, 0.13, honey);
  const count = Math.round(w / 0.19);
  for (let j = 0; j <= count; j++) box((j / count - 0.5) * w, 3.94, z + 0.74, 0.052, 0.861, 0.05, oak);
  for (const s of sides) box(s * w * 0.5, 4.31, z + 0.38, 0.12, 0.14, 0.88, oak);
}
function facade(g, frame, w, d, h, n, dye) {
  const box = frame(g.box),
    face = d / 2;
  slidingDoor(g, frame, face, dye);
  for (const s of sides) {
    windowBay(g, frame, s * w * 0.31, 1.52, face, 1.65, true, false);
    box(s * w * 0.386, 2.871, face + 0.187, 0.02, 0.78, 0.02, ink);
    g.hang(frame, s * w * 0.386, 2.27, face + 0.187, rice);
  }
  const count = Math.round(w / 0.51);
  for (let j = 0; j < count; j++) {
    const x = w * ((j + 0.5) / count - 0.5),
      color = j % 2 ? dye : rice;
    box(x, 3.279, face + 0.65, w / count, 0.08, 1.4, color, 0, 0.304);
    box(x, 2.998, face + 1.302, w / count, 0.21, 0.055, color);
  }
  if (h > 5 && n % 3 !== 1) balcony(g, frame, face, w * 0.79);
}
function elevation(g, frame, w, d, h, n, front, dye) {
  const box = frame(g.box),
    face = d * 0.5;
  for (const t of [-1, -0.4, 0.4, 1]) box(t * (w * 0.5 - 0.08), h * 0.5, face, 0.166, h, 0.17, oak);
  for (const y of [0.28, 0.72, 2.64]) box(0, y, face, w, 0.157, 0.188, oak);
  if (front) facade(g, frame, w, d, h, n, dye);
  else for (const t of sides) windowBay(g, frame, t * w * 0.248, 1.66, face, 1.68, false, true);
  for (let y = 4.72; y < h; y += 2.49) {
    box(0, y - 1.39, face, w, 0.19, 0.18, ink);
    for (const t of sides) windowBay(g, frame, t * w * 0.239, y, face, 1.89, n % 3 !== 0 && t < 0, n % 2 === 0);
  }
}
function house(g, [x, z, w, d, h, yaw], n) {
  const frame = local(x, z, yaw),
    box = frame(g.box);
  const [stucco, dye, slate] = finishes[n];
  g.block(x, z, w + 0.39, d + 0.57, yaw, h + 2);
  g.ao(x, z, w * 1.82, d * 1.89);
  frame(g.wall)(0, h * 0.5, 0, w, h, d, stucco);
  box(0, 0.337, 0, w + 0.07, 0.69, d + 0.07, oak);
  roof(g, frame, w, d, h, stucco, slate, n);
  for (let i = 0; i < 4; i++) {
    const wall = local(x, z, yaw + (i * Math.PI) / 2);
    elevation(g, wall, i % 2 ? d : w, i % 2 ? w : d, h, n, i === 0, dye);
  }
}
export function oldTown(g) {
  const kit = { ...g, ...materials(g) };
  shops.forEach((shop, n) => house(kit, shop, n));
  paperChain(g, 24, 53.6, 60.8);
  paperChain(g, 33.3, 51.9, 60.1);
  return ({ night }) => {
    kit.screen.emissiveIntensity = 0.34 + night * 1.32;
  };
}
