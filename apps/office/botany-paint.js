import * as T from "./graphics.js";
import { paint } from "./garden-art.js";

const tau = 2 * Math.PI;
const fan = "M256 427 C177 520 18 431 16 321 C14 186 150 109 256 5 C354 91 501 193 496 327 C491 422 350 523 256 427Z";
const spear = "M256 508 C183 446 -11 273 256 5 C523 273 329 446 256 508Z";
function split(c) {
  c.globalCompositeOperation = "destination-out";
  c.fillStyle = "#fff";
  for (let j = 0; j < 5; j++) {
    const y = 369 - j * 62,
      x = 300 + j * 5;
    c.beginPath();
    c.moveTo(x, y);
    c.bezierCurveTo(x + 42, y - 2, 467, y - 25, 514, y - 137);
    c.lineTo(514, y - 49);
    c.quadraticCurveTo(411, y - 13, x, y);
    c.fill();
    c.beginPath();
    c.ellipse(283 + j * 2, y + 28, 6 + (j % 2) * 5, 18, 0.27, 0, tau);
    c.fill();
  }
  c.globalCompositeOperation = "source-over";
}
function leaf(c, kind) {
  const path = new Path2D(kind === "lance" ? spear : fan);
  const grad = c.createLinearGradient(0, 480, 0, 10);
  grad.addColorStop(0, "#85969a");
  grad.addColorStop(0.52, "#ddd");
  grad.addColorStop(1, "#ffffed");
  c.fillStyle = grad;
  c.fill(path);
  c.clip(path);
  for (let side = 0; side < 2; side++) {
    c.translate(512, 0);
    c.scale(-1, 1);
    c.fillStyle = side ? "#10113411" : "#fffffa24";
    c.fillRect(256, 0, 256, 512);
    const steps = kind === "lance" ? 19 : 6;
    for (let j = 0; j < steps; j++) {
      c.strokeStyle = "#fffacc8c";
      c.lineWidth = steps > 10 ? 2 : 5;
      const y = 419 - j * (357 / steps);
      c.beginPath();
      c.moveTo(256, y);
      c.quadraticCurveTo(381, y - 2, 493, y - 91);
      c.stroke();
      c.strokeStyle = "#03103836";
      c.lineWidth = 3;
      c.stroke();
    }
    if (kind === "monstera") split(c);
  }
  c.fillStyle = "#faffbdad";
  c.fill(new Path2D("M247 451 L256 18 L265 451Z"));
}
function frond(c) {
  c.fillStyle = "#f7ffe6";
  c.fill(new Path2D("M248 512 L256 8 L264 512Z"));
  for (let i = 0; i < 22; i++) {
    const y = 476 - i * 21,
      w = 226 * Math.sin((i + 2) * 0.127) ** 1.3;
    for (let j = 0; j < 2; j++) {
      c.translate(512, 0);
      c.scale(-1, 1);
      c.fillStyle = j ? "#f4ffdf" : "#cadbb4";
      c.beginPath();
      c.moveTo(255, y);
      c.quadraticCurveTo(267 + w * 0.6, y - 51, 256 + w, y - 47);
      c.quadraticCurveTo(262 + w * 0.66, y - 24, 255, y + 8);
      c.fill();
    }
  }
}
// UVs follow the arch so holes and veins turn with the blade. A raised
// midrib keeps even the silhouettes of edge-on leaves from going flat.
function blade(kind) {
  const geo = new T.PlaneGeometry(1, 1, 2, 5),
    p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      t = p.getY(i) + 0.5;
    p.setXYZ(
      i,
      x,
      t + (kind === "lance" || kind === "fern" ? 0 : -0.16),
      t * t * 0.28 + Math.abs(x) * 0.24 * Math.sin(Math.PI * t),
    );
  }
  geo.computeVertexNormals();
  const map = paint(512, 512, (c) => (kind === "fern" ? frond(c) : leaf(c, kind)));
  return [geo, new T.MeshLambertMaterial({ map, alphaTest: 0.45, side: T.DoubleSide, shadowSide: T.DoubleSide })];
}
function corolla(c) {
  c.translate(256, 256);
  for (let i = 0; i < 10; i++) {
    c.rotate(tau / 10);
    c.fillStyle = i % 2 ? "#dfe4ff" : "#fffef5";
    c.beginPath();
    c.ellipse(0, 130, 49, 122, 0, 0, tau);
    c.fill();
  }
  for (let j = 0; j < 72; j++) {
    c.rotate(tau / 72);
    c.lineWidth = 6;
    for (const [d, h, color] of [
      [24, 70, "#4e2969"],
      [70, 96, "#ffffdf"],
      [96, 170, "#6145bc"],
      [170, 181, "#96dcff"],
    ]) {
      c.strokeStyle = color;
      c.beginPath();
      c.moveTo(0, d);
      c.lineTo(0, h + (j % 3) * 4);
      c.stroke();
    }
  }
}
function pad(c) {
  c.translate(256, 256);
  c.beginPath();
  c.moveTo(0, 0);
  c.arc(0, 0, 253, 0.11, tau - 0.11);
  c.closePath();
  c.fillStyle = "#d5efa2";
  c.fill();
  c.clip();
  for (let i = 0; i < 22; i++) {
    c.rotate(tau / 22);
    c.fillStyle = i % 2 ? "#20393525" : "#fbffeb22";
    c.beginPath();
    c.moveTo(0, 0);
    c.arc(0, 0, 253, 0, tau / 22);
    c.fill();
    c.fillStyle = "#fffca696";
    c.fillRect(0, -2, 255, 4);
  }
}
function petal() {
  const g = new T.PlaneGeometry(1, 1, 2, 4),
    p = g.attributes.position,
    colors = [];
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) + 0.5,
      x = p.getX(i),
      bend = t * t;
    p.setXYZ(i, x * [0.18, 0.8, 1, 0.82, 0.055][t * 4], t, Math.abs(x) * -0.24 + 0.26 * bend);
    colors.push(0.56 + 0.44 * t, 0.18 + 0.82 * t, 0.33 + 0.67 * t);
  }
  g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return [
    g,
    new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide, emissive: 0x642030, emissiveIntensity: 0.38 }),
  ];
}
let palette;
export function leaves(form) {
  palette ??= {
    heart: blade("heart"),
    monstera: blade("monstera"),
    lance: blade("lance"),
    fern: blade("fern"),
    petal: petal(),
    passion: [
      new T.PlaneGeometry(),
      new T.MeshLambertMaterial({ map: paint(512, 512, corolla), side: T.DoubleSide, alphaTest: 0.5 }),
    ],
    pad: [
      new T.PlaneGeometry(),
      new T.MeshLambertMaterial({ map: paint(512, 512, pad), side: T.DoubleSide, alphaTest: 0.4 }),
    ],
    stem: [new T.CylinderGeometry(0.38, 0.5, 1, 5), new T.MeshLambertMaterial()],
    bud: [new T.IcosahedronGeometry(0.5), new T.MeshLambertMaterial()],
  };
  return Object.fromEntries(Object.entries(palette).map(([k, v]) => [k, form(...v)]));
}
