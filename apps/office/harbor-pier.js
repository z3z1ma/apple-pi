import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
import { illustrate } from "./fishing-art-prints.js";

const ink = 0x173442,
  bronze = 0xf4b663,
  ivory = 0xfff4ca,
  red = 0xf04b26;

// Use the very same plate as the field guide. The ruler along the rail
// is in real centimetres, with long marks at ten and fifty.
function enamel(c) {
  c.fillStyle = "#113943";
  c.fillRect(0, 0, 1024, 384);
  c.strokeStyle = "#ffcf87";
  c.lineWidth = 5;
  c.strokeRect(12, 12, 1000, 360);
  const plate = document.createElement("canvas");
  plate.width = 780;
  plate.height = 390;
  illustrate(plate, "mackerel");
  c.fillStyle = "#f0d9a6";
  c.beginPath();
  c.ellipse(243, 192, 195, 129, 0, 0, 7);
  c.fill();
  c.drawImage(plate, 52, 96, 380, 190);
  c.textAlign = "center";
  c.font = "bold 35px system-ui";
  c.fillStyle = "#ffbc6e";
  c.fillText("S O U T H   S H O R E", 715, 107);
  c.fillStyle = "#fff6d9";
  c.font = "bold 93px Georgia,serif";
  c.fillText("Fishing Pier", 715, 226, 508);
  c.fillStyle = "#58c4be";
  for (let k = 0; k < 2; k++) {
    c.beginPath();
    for (let i = 0; i <= 460; i++) c.lineTo(485 + i, 290 + k * 16 + 9 * Math.sin(i * 0.068));
    c.strokeStyle = k ? "#58b7b0" : "#fee5b5";
    c.lineWidth = 6;
    c.stroke();
  }
}
function rule(c) {
  c.fillStyle = "#f6b35c";
  c.fillRect(0, 384, 1024, 56);
  c.fillStyle = "#173442";
  c.font = "bold 18px system-ui";
  for (let n = 0; n <= 200; n++) {
    const u = 512 + ((n - 100) * 1024) / 216;
    const h = n % 10 === 0 ? 22 : n % 5 === 0 ? 14 : 8;
    c.fillRect(u - 1, 436 - h, 2, h);
    if (n % 10 === 0) c.fillText(String(n), u, 410);
  }
}
function plaque(g) {
  const map = paint(1024, 440, (c) => {
    enamel(c);
    rule(c);
  });
  const front = g.form(
    new T.PlaneGeometry(),
    new T.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0x878787 }),
    false,
  );
  g.box(21, 1.145, 112.68, 2.21, 0.881, 0.16, ink);
  front(21, 1.086, 112.581, 2.16, 0.928, 1, 0xffffff, Math.PI);
  for (const x of [19.974, 22.026])
    for (const y of [0.787, 1.503]) g.round(x, y, 112.579, 0.041, 0.027, 0.041, bronze, 0, Math.PI / 2);
  g.box(21, 0.657, 112.687, 2.23, 0.124, 0.194, bronze);
  for (const x of [20.23, 21.77]) g.round(x, 0.36, 112.72, 0.153, 0.72, 0.153, ink);
  g.block(21, 112.69, 2.21, 0.21, 0, 1.6);
  g.shine(21, 112.1, 3.1);
}
function rod(g, side) {
  const x = 21 + side * 1.26;
  const point = (t) =>
    new T.Vector3(x + side * (0.56 * t + 0.126 * t * t), 0.62 + 1.88 * t - 0.32 * t * t, 112.63 + 1.07 * t);
  const hilt = side > 0 ? 0x4ebdb3 : red;
  g.box(x, 0.73, 112.65, 0.096, 0.1, 0.2, ink);
  g.round(x, 0.73, 112.56, 0.135, 0.514, 0.135, ink);
  g.round(x, 0.946, 112.56, 0.148, 0.046, 0.148, bronze);
  const reel = point(0.24);
  for (const [off, w, d, c] of [
    [0, 0.237, 0.082, ink],
    [0.04, 0.192, 0.092, bronze],
    [0.1, 0.136, 0.032, ink],
    [0.13, 0.051, 0.057, hilt],
  ])
    g.round(reel.x, reel.y, reel.z - off, w, d, w, c, 0, Math.PI / 2);
  for (let k = 0; k < 12; k++) {
    const t = k / 12;
    g.stem(point(t), point(t + 1 / 12), 0.083 - 0.059 * t, k < 3 ? 0x643831 : k % 4 === 0 ? hilt : ink);
    if (k % 2 === 1) g.stem(point(t - 0.01), point(t + 0.014), 0.101 - 0.067 * t, bronze);
  }
  // Guard the overhang for an outward camera boom, beyond the walkable edge.
  g.block(x + side * 0.41, 113.37, 0.65, 0.97, 0, 2.23);
  // A bright cork, suspended on its leader beyond the rail.
  const p = point(1),
    y = side === 1 ? 1.01 : 1.39;
  g.stem(p, new T.Vector3(p.x, y, p.z), 0.008, 0xcce8df);
  g.round(p.x, y, p.z, 0.023, 0.39, 0.023, ink);
  for (const [h, d, color] of [
    [0, 0.13, ivory],
    [0.074, 0.116, hilt],
    [-0.073, 0.075, hilt],
  ])
    g.round(p.x, y + h, p.z, d, 0.074, d, color);
  g.glow(p.x, y + 0.182, p.z, 0.032, 0.081, 0.032);
}
function lifebelts(g) {
  const rubber = g.form(new T.TorusGeometry(0.362, 0.09, 7, 32), new T.MeshLambertMaterial());
  const sash = g.form(new T.TorusGeometry(0.362, 0.097, 7, 4, 0.4), new T.MeshLambertMaterial());
  for (const x of [16.64, 25.36]) {
    g.block(x, 105.15, 0.93, 0.32, 0, 1.12);
    rubber(x, 0.654, 105.099, 1, 1, 1, red);
    for (let i = 0; i < 4; i++) sash(x, 0.654, 105.099, 1, 1, 1, ivory, 0, 0, (i * Math.PI) / 2 - 0.2);
    g.box(x, 0.85, 105.145, 0.101, 0.51, 0.095, ink);
  }
}
export function casting(g) {
  plaque(g);
  for (const side of [-1, 1]) rod(g, side);
  lifebelts(g);
  g.action({
    id: "fishing",
    kind: "fishing",
    label: "Fishing Pier",
    x: 21,
    y: 1.03,
    z: 112.7,
    w: 3.44,
    h: 1.89,
    d: 0.5,
  });
}
