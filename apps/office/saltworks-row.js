import * as T from "./graphics.js";
import { beam, box, mesh, place } from "./architecture-kit.js";

const both = [-1, 1],
  chalk = 0xffe5b4,
  trim = 0x693531,
  ink = 0x20323f,
  brass = 0xe9a64e;
const walls = [0xedb157, 0x6797a2, 0xd88066, 0x89a68c, 0xfbce82, 0x9aabbf, 0xd77246, 0xf1ba90];
const paint = [0x347472, 0xa0392d, 0x324c63, 0x833745, 0x3c596c, 0x993b34, 0x3b6c50, 0x2d576d];
const tile = [0x74404a, 0x285461, 0x9a4840, 0x384862, 0x753641, 0x355967, 0x753a30, 0x255356];
export function gable(g, color, x, y, z, w, h) {
  const triangle = new T.Shape();
  triangle.moveTo(-w / 2, 0);
  triangle.lineTo(w / 2, 0);
  triangle.lineTo(0, h);
  triangle.closePath();
  mesh(g, new T.ShapeGeometry(triangle), color, x, y, z);
}
function rooftop(g, w, h, r, i) {
  const depth = 5.95;
  for (const s of both) {
    const center = s * w * 0.25;
    gable(g, walls[i], 0, h, 2.801 * s, w, r);
    const l = Math.hypot(w * 0.5, r),
      angle = -s * Math.atan2(r, w * 0.5);
    box(g, tile[i], center, h + r * 0.5, 0, l + 0.52, 0.179, depth).rotation.z = angle;
    box(g, ink, s * (w * 0.5 + 0.244), h - 0.166, 0, 0.135, 0.175, depth);
    for (const face of both)
      box(g, chalk, center, h + r * 0.5, face * 2.984, l + 0.595, 0.149, 0.117).rotation.z = angle;
    for (let j = 0; j < 7; j++)
      box(g, ink, center, h + r * 0.5 + 0.095, -2.61 + j * 0.87, l + 0.45, 0.039, 0.046).rotation.z = angle;
  }
  box(g, ink, 0, h + r + 0.07, 0, 0.22, 0.203, 6.14);
  const flue = place(g, (i % 2 ? -0.28 : 0.28) * w, h + r * 0.64, (i % 3) - 1);
  box(flue, trim, 0, 0, 0, 0.584, 2.17, 0.58);
  box(flue, chalk, 0, 0.943, 0, 0.73, 0.114, 0.73);
  for (const x of [-0.155, 0.155]) box(flue, 0xb95943, x, 1.26, 0, 0.247, 0.493, 0.26);
}
function windowBox(g, k, x, y, w, h, frame, shutters = false, art = 3) {
  box(g, frame, x, y, 0.059, w + 0.2, h + 0.24, 0.139);

  const { uv } = mesh(g, new T.PlaneGeometry(w, h), k.shop, x, y, 0.166).geometry.attributes;
  for (let j = 0; j < uv.count; j++) uv.setXY(j, (art + 0.01 + 0.98 * uv.getX(j)) / 4, 0.01 + 0.98 * uv.getY(j));
  box(g, chalk, x, y, 0.193, w, 0.069, 0.072);
  box(g, chalk, x, y, 0.193, 0.061, h, 0.075);
  box(g, chalk, x, y - h * 0.5 - 0.107, 0.139, w + 0.404, 0.13, 0.304);
  if (shutters)
    for (const s of both) {
      box(g, frame, x + s * (w * 0.5 + 0.322), y, 0.104, 0.354, h + 0.16, 0.124);
      for (const j of [-1, 1]) box(g, ink, x + s * (w * 0.5 + 0.321), y + j * h * 0.319, 0.179, 0.388, 0.062, 0.031);
    }
}
function parapet(g, y, w, tint) {
  box(g, tint, 0, y, 0.454, w, 0.15, 0.905);
  box(g, ink, 0, y + 0.811, 0.884, w, 0.083, 0.086);
  for (let j = -6; j <= 6; j++) box(g, ink, (j * w) / 12.2, y + 0.398, 0.884, 0.041, 0.787, 0.042);
  for (const s of both) box(g, ink, s * w * 0.49, y + 0.811, 0.46, 0.073, 0.083, 0.902);
}
function market(g, k, w, i) {
  const tint = paint[i],
    edge = w * 0.464;
  const goods = [2, 1, 1, 2, 3, 0, 2, 1][i];
  for (const s of both) windowBox(g, k, w * 0.284 * s, 1.47, w * 0.272, 1.836, tint, false, s > 0 ? goods : 3);
  box(g, ink, 0, 1.302, 0.074, 1.489, 2.625, 0.162);
  box(g, tint, 0, 1.273, 0.184, 1.307, 2.522, 0.101);
  box(g, k.glass, 0, 1.783, 0.24, 1.075, 1.113, 0.065);
  for (const y of [0.6, 1.793]) box(g, ink, 0, y, 0.299, 0.062, 1.072, 0.043);
  box(g, brass, 0.462, 1.073, 0.352, 0.096, 0.103, 0.108);
  for (let j = -5; j <= 5; j++) {
    const awning = j % 2 ? tint : chalk;
    box(g, awning, (edge * j) / 5.5, 3.208, 0.532, edge / 5.5 + 0.005, 0.083, 1.072).rotation.x = 0.205;
    box(g, awning, (edge * j) / 5.5, 3.04, 1.023, edge / 5.5 + 0.003, 0.186, 0.077);
  }
  box(g, ink, 0, 3.662, 0.124, 4.16, 0.596, 0.249);
  k.print(g, "shop" + i, 0, 3.662, 0.253, 4.025, 0.503);
}
function rearWindows(house, k, w, upper, i) {
  const rear = place(house, 0, 0, -2.8, Math.PI);
  for (const s of both) {
    windowBox(rear, k, s * w * 0.232, 1.911, 1.416, 1.864, paint[i], true, s > 0 ? 0 : 2);
    windowBox(rear, k, s * w * 0.232, upper, 1.384, 1.634, paint[i]);
    if (i % 3 !== 1) k.roses(rear, s * w * 0.232, upper - 0.8);
  }
}
function cottage(g, k, x, z, w, h, r, i, yaw) {
  const house = place(g, x, 0, z, yaw);
  box(house, walls[i], 0, h * 0.5, 0, w, h, 5.6);
  box(house, trim, 0, 0.243, 0, w + 0.083, 0.498, 5.656);
  for (const y of [3.935, h - 0.129]) box(house, chalk, 0, y, 0, w + 0.151, 0.147, 5.718);
  rooftop(house, w, h, r, i);
  const front = place(house, 0, 0, 2.8);
  market(front, k, w, i);
  const upper = (h + 3.846) * 0.5;
  for (const s of both) {
    const side = place(house, s * w * 0.5, 0, 0, (s * Math.PI) / 2);
    windowBox(front, k, w * 0.239 * s, upper, 1.22, 1.664, paint[i], true);
    if (i % 2 === 0) k.roses(front, w * 0.239 * s, upper - 0.798);
    for (const a of both) {
      box(house, chalk, s * w * 0.5, h * 0.5, a * 2.8, 0.155, h, 0.16);
      windowBox(side, k, a * 1.299, 1.972, 1.266, 1.86, paint[i], false, a > 0 ? 2 : 0);
      windowBox(side, k, a * 1.299, upper, 1.213, 1.639, paint[i]);
    }
  }
  if (i % 2) parapet(front, 4.039, w * 0.807, paint[i]);
  rearWindows(house, k, w, upper, i);
  box(house, trim, 0, h + 0.475, 2.857, 1.014, 0.742, 0.136);
  for (let j = -2; j <= 2; j++) box(house, ink, 0, h + 0.477 + j * 0.124, 2.965, 0.905, 0.066, 0.105);
  k.block(x, z, w + 0.32, 6.12, h + r, yaw);
  k.shade(x, z, w + 3, 8.22);
}
function pennants(g, a, b, depth) {
  const at = (t) => a.map((v, j) => v + (b[j] - v) * t - (j === 1 ? depth * 4 * t * (1 - t) : 0));
  for (let j = 0; j < 8; j++) beam(g, trim, at(j / 8), at((j + 1) / 8), 0.023);
  for (let i = 0; i < 17; i++) {
    const [x, y, z] = at((i + 1) / 18),
      tri = new T.Shape();
    tri.moveTo(-0.186, 0);
    tri.lineTo(0.034, -0.448);
    tri.lineTo(0.186, 0);
    const flag = mesh(g, new T.ShapeGeometry(tri), [0xc73934, 0xfaba3e, 0x3f8e8b, chalk][i % 4], x, y, z);
    flag.rotation.y = Math.atan2(a[2] - b[2], b[0] - a[0]);
    flag.rotation.z = Math.atan2(b[1] - a[1] + depth * 4 * ((i + 1) / 9 - 1), Math.hypot(b[0] - a[0], b[2] - a[2]));
  }
}
export function merchantRow(g, k) {
  for (let i = 0; i < 4; i++)
    cottage(g, k, (i - 1.5) * 7.15, -10.5, 6.511, [6.44, 7.51, 6.61, 7.24][i], [2.03, 1.59, 2.29, 1.65][i], i, 0);
  for (const s of both) {
    cottage(g, k, 11.64 * s, -3.52, 6.707, s < 0 ? 7.314 : 6.708, 1.791, 5 + s, (-s * Math.PI) / 2);
    cottage(g, k, 11.64 * s, 4.12, 6.893, s < 0 ? 6.743 : 7.246, 2.233, 6 + s, (-s * Math.PI) / 2);
    pennants(g, [11.52 * s, 7.62, 6.6], [4.97 * s, 3.995, 4.71], 0.798);
  }
  pennants(g, [-8.91, 6.499, -5.26], [8.91, 7.14, -5.805], 1.01);
}
