import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
import { crest, foot, ridgeY } from "./garden-ridge.js";

const gold = "#d5a456",
  jade = "#216661",
  dark = "#203f43",
  shell = "#f5e2c1",
  red = "#cd6338";
function leaf(c, w, h, color) {
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(0, 0);
  c.bezierCurveTo(-w, -h * 0.23, -w, -h * 0.63, 0, -h);
  c.bezierCurveTo(w, -h * 0.63, w, -h * 0.23, 0, 0);
  c.fill();
  c.strokeStyle = dark;
  c.lineWidth = 4;
  c.stroke();
  c.fillStyle = gold;
  c.beginPath();
  c.moveTo(-4, 0);
  c.lineTo(0, -h * 0.85);
  c.lineTo(4, 0);
  c.fill();
}
function corona(c, x, y, scale) {
  c.save();
  c.translate(x, y);
  c.scale(scale, scale);
  for (const [r, color] of [
    [351, dark],
    [335, gold],
    [323, jade],
    [298, dark],
    [237, shell],
  ]) {
    c.fillStyle = color;
    c.beginPath();
    c.arc(0, 0, r, 0, 7);
    c.fill();
  }
  for (let k = 0; k < 24; k++) {
    leaf(c, 39, k % 2 ? 278 : 316, k % 2 ? gold : shell);
    c.rotate(Math.PI / 12);
  }
  for (let k = 0; k < 12; k++) {
    leaf(c, 50, k % 2 ? 214 : 174, k % 2 ? jade : red);
    c.rotate(Math.PI / 6);
  }
  for (const [r, color] of [
    [71, dark],
    [60, gold],
    [44, red],
    [20, shell],
  ]) {
    c.fillStyle = color;
    c.beginPath();
    c.arc(0, 0, r, 0, 7);
    c.fill();
  }
  c.restore();
}
function frond(c, s) {
  c.save();
  c.translate(s > 0 ? 380 : 644, 0);
  c.scale(s, 1);
  c.strokeStyle = jade;
  c.lineWidth = 12;
  c.stroke(new Path2D("M0 2048 Q-310 1720 -20 1260 M-20 788 Q-310 328 0 0"));
  for (const y of [0, 2048]) {
    c.save();
    c.translate(0, y);
    c.scale(1, y ? -1 : 1);
    for (let k = 1; k <= 6; k++) {
      const t = k / 8;
      c.save();
      c.translate(-620 * t * (1 - t) - 20 * t * t, 656 * t + 132 * t * t);
      c.rotate(0.37 + k * 0.16);
      leaf(c, 33, 140 + 20 * (k % 3), k % 2 ? jade : gold);
      c.restore();
    }
    c.restore();
  }
  c.restore();
}
// A terrazzo runner: echo the glass ribs with a sunburst, then scribe
// hairline joints across both the cut stone and the inlaid brass.
function inlay(c, r) {
  c.fillStyle = "#edcf9c";
  c.fillRect(0, 0, 1024, 2048);
  for (const s of [-1, 1]) {
    frond(c, s);
    const x = s < 0 ? 0 : 1024;
    for (const [w, color] of [
      [104, dark],
      [94, gold],
      [86, jade],
      [25, gold],
      [15, dark],
    ]) {
      c.fillStyle = color;
      c.fillRect(x, 0, -s * w, 2048);
    }
    for (let i = 0; i < 32; i++) {
      c.save();
      c.translate(x - 55 * s, i * 64 + 32);
      c.rotate(Math.PI * 0.25);
      c.fillStyle = i % 2 ? shell : gold;
      c.fillRect(-14, -14, 28, 28);
      c.restore();
    }
  }
  corona(c, 512, 1024, 1);
  corona(c, 512, 256, 0.49);
  corona(c, 512, 1792, 0.49);
  joints(c, r);
}
function joints(c, r) {
  for (let i = 0; i < 2 ** 15; i++) {
    c.fillStyle = i % 2 ? "#4419301a" : "#fffce23d";
    c.fillRect(r() * 1024, r() * 2048, 2 + r() * 6, 1 + r() * 5);
  }
  for (let i = 0; i < 128; i++) {
    c.fillStyle = i % 8 ? "#512b251e" : "#412a2049";
    c.fillRect(i * 16, 0, i % 8 ? 1 : 2, 2048);
    c.fillRect(0, i * 16, 1024, i % 8 ? 1 : 2);
  }
}
export function mosaic(g) {
  const map = paint(1024, 2048, (c) => inlay(c, g.r));
  // One uninterrupted field of tesserae over both grades. +X is uphill.
  const geo = new T.PlaneGeometry(4.5, 9, 1, 2);
  const { position, uv } = geo.attributes;
  const rows = [46, crest, foot];
  for (let i = 0; i < 6; i++) {
    const x = rows[Math.floor(i / 2)];
    position.setXYZ(i, x, (x === foot ? 0 : ridgeY) + 0.008, position.getX(i));
    uv.setY(i, (x - foot) / 9);
  }
  geo.computeVertexNormals();
  const floor = new T.Mesh(
    geo,
    new T.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0x333333, flatShading: true }),
  );
  floor.receiveShadow = true;
  g.group.add(floor);
}
