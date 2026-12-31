import * as T from "./graphics.js";
import { decking } from "./summit-inlay.js";
import { telescope } from "./summit-optics.js";

const ink = 0x20313a,
  bronze = 0x39635b,
  gold = 0xe7a655,
  timber = 0xc9804a;
const both = [-1, 1];
function post(g, x, y, z, lamp) {
  g.ao(x, z, 0.82, 0.82, y + 0.004);
  for (const [base, w, h, c] of [
    [0, 0.242, 0.112, ink],
    [0.112, 0.202, 0.042, gold],
    [0.154, 0.146, 0.804, bronze],
    [0.954, 0.189, 0.131, ink],
    [1.085, 0.21, 0.04, gold],
  ]) {
    g.box(x, y + base + h / 2, z, w, h, w, c);
  }
  if (!lamp) return;
  g.block(x, z, 0.392, 0.392, 0, y + 1.67);
  g.shine(x, z, 2.96, y + 0.011);
  g.box(x, y + 1.166, z, 0.323, 0.09, 0.323, ink);
  g.glow(x, y + 1.35, z, 0.25, 0.293, 0.25);
  for (const i of both)
    for (const j of both) g.box(x + i * 0.122, y + 1.358, z + j * 0.122, 0.027, 0.31, 0.027, bronze);
  g.box(x, y + 1.526, z, 0.392, 0.07, 0.392, ink);
  g.box(x, y + 1.58, z, 0.272, 0.041, 0.272, bronze);
  g.facet(x, y + 1.622, z, 0.123, 0.11, 0.123, gold);
}

// Split at the two paths: a broad flight from the falls and the high
// traverse from the tea garden. Camera clearance follows the same gaps.
function rail(g, x, y, z, alongZ, length) {
  const angle = alongZ ? Math.PI / 2 : 0;
  for (const [h, d, w, c] of [
    [0.186, 0.093, 0.067, ink],
    [0.47, 0.029, 0.035, gold],
    [0.728, 0.029, 0.035, gold],
    [0.953, 0.07, 0.086, ink],
    [1.024, 0.079, 0.151, timber],
  ]) {
    g.box(x, y + h, z, length, d, w, c, angle);
  }
  g.block(x, z, length + 0.14, 0.18, angle, y + 1.125);
}
function balustrade(g, x, y, z) {
  const step = 1.96,
    edge = 3 * step;
  rail(g, x, y, z - edge, false, 2 * edge);
  rail(g, x + edge, y, z, true, 2 * edge);
  for (const side of both) rail(g, x + 2 * side * step, y, z + edge, false, 2 * step);
  rail(g, x - edge, y, z + 1.5 * step, true, 3 * step);
  rail(g, x - edge, y, z - 2.5 * step, true, step);
  for (let n = -3; n <= 3; n++) {
    post(g, x + n * step, y, z - edge, Math.abs(n) === 3);
    if (n) post(g, x + n * step, y, z + edge, Math.abs(n) !== 2);
  }
  for (let n = -2; n <= 2; n++) {
    post(g, x + edge, y, z + n * step, false);
    if (n !== -1) post(g, x - edge, y, z + n * step, n === 0 || n === -2);
  }
}
function trough(g, x, y, z) {
  g.block(x, z, 0.84, 2.18, 0, y + 0.93);
  g.ao(x, z, 1.44, 2.7, y + 0.002);
  g.box(x, y + 0.231, z, 0.86, 0.412, 2.16, bronze);
  g.box(x, y + 0.436, z, 0.91, 0.056, 2.23, gold);
  g.box(x, y + 0.463, z, 0.832, 0.025, 2.14, ink);
  for (let i = 0; i < 28; i++) {
    const u = x + (g.r() - 0.5) * 0.67,
      v = z + (g.r() - 0.5) * 1.88,
      h = 0.27 + g.r() * 0.35;
    g.grass(u, y + 0.45 + h * 0.36, v, 0.55, h, 1, 0xb5dba7, i);
    g.flowers(u, y + 0.44 + h * 0.5, v, 0.45, h, 1, i % 3 ? 0xffc87e : 0xff91b3, i * 2.4);
  }
}
function stargazers(g, x, y, z) {
  g.block(x, z, 0.76, 3.12, 0, y + 0.5);
  g.ao(x, z, 1.64, 4, y + 0.006);
  for (const s of both) {
    g.box(x, y + 0.191, z + s * 1.19, 0.57, 0.38, 0.143, ink);
    g.box(x, y + 0.386, z + s * 1.19, 0.719, 0.034, 0.159, gold);
    g.seat(`summit-${s}`, x, y + 0.485, z + s * 0.73, Math.PI / 2);
    trough(g, x, y, z + s * 2.84);
  }
  for (let i = -2; i <= 2; i++) g.box(x + 0.142 * i, y + 0.447, z, 0.13, 0.086, 3.16, i % 2 ? timber : 0xbc6b41);
}
export function summit(g, x, altitude, z) {
  const y = altitude + 0.023;
  const map = decking(g.r);
  // Wrap the dark border down the sides of the low sill, without a
  // second face just beneath the boards to flicker at grazing angles.
  const slab = new T.BoxGeometry(12, 0.16, 12);
  const { uv, normal } = slab.attributes;
  for (let i = 0; i < uv.count; i++) if (normal.getY(i) < 1) uv.setXY(i, 0.01, 0.5);
  const floor = new T.Mesh(slab, new T.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0x383239 }));
  floor.position.set(x, y - 0.08, z);
  floor.receiveShadow = true;
  g.group.add(floor);
  balustrade(g, x, y, z);
  stargazers(g, x + 5.13, y, z);
  telescope(g, x, y, z - 2);
}
