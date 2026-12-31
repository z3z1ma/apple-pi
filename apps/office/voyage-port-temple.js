import * as T from "./graphics.js";
import { facade, lathe, pi, sides, gold, pearl, ink, fire } from "./voyage-port-kit.js";
const vermilion = 0xed371e,
  lacquer = 0x912229,
  spruce = 0x155365,
  stone = 0x71778a;

// A square roof with a double curve: dip along the hip, then lift the
// corners. Continue around the lip and back up into the painted soffit.
function pitch() {
  const profile = [
      [0.25, -0.27],
      [0.66, -0.33],
      [1, -0.38],
      [1, 0.02],
      [0.77, 0.08],
      [0.49, 0.68],
      [0.21, 1.84],
    ],
    p = [],
    indices = [];
  for (const [i, [r, y]] of profile.entries()) {
    for (let j = 0; j <= 8; j++) {
      const t = j / 4 - 1;
      p.push(r * t, y + 0.91 * t ** 4 * r * r, r);
      if (!i || !j) continue;
      const a = i * 9 + j;
      indices.push(a - 10, a - 9, a - 1, a - 1, a - 9, a);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(p, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
function storey(g, roof, y, r) {
  g.box(0, y - 1.71, 0, r * 1.17, 4, r * 1.17, lacquer);
  g.box(0, y - 1.78, 0, r * 1.4, 0.29, r * 1.4, ink);
  g.box(0, y - 0.64, 0, r * 1.44, 0.32, r * 1.44, vermilion);
  for (let i = 0; i < 4; i++) {
    const a = (i * pi) / 2;
    roof(0, y, 0, r, 1, r, i % 2 ? spruce : 0x196171, a);
    const side = facade(g, a),
      d = r * 0.592;
    side(0, y - 1.18, d, r * 0.82, 0.85, 0.14, fire);
    for (const s of sides) {
      side(s * 0.18 * r, y - 1.19, d + 0.11, 0.154, 0.93, 0.18, ink);
      side(s * d, y - 1.42, d, 0.36, 2, 0.42, vermilion);
      side(s * 0.43 * r, y - 0.85, d + 0.5, 0.28, 0.39, 1.26, vermilion);
      side(s * d, y - 0.68, d, 0.62, 0.28, 0.83, gold);
    }
    side(0, y - 0.18, r, 0.96 * r, 0.12, 0.11, gold);
    side(r, y + 0.91, r, 0.33, 0.39, 0.44, gold);
    side(r, y + 0.35, r, 0.09, 0.64, 0.09, ink);
    side(r, y - 0.03, r, 0.28, 0.43, 0.28, fire, pi / 4);
  }
}
function spire(g) {
  const spike = g.form(
    lathe(
      [
        [1, 0],
        [0.86, 0.37],
        [0.38, 0.52],
        [0.23, 1.38],
        [0.11, 4.92],
        [0.032, 5.92],
      ],
      12,
    ),
  );
  g.box(0, 22.89, 0, 2.46, 0.91, 2.46, spruce);
  g.box(0, 23.28, 0, 2.61, 0.23, 2.61, gold);
  spike(0, 22.47, 0, 1, 1, 1, ink);
  for (let i = 0; i < 9; i++) {
    const w = 1.84 - 0.129 * i;
    g.round(0, 23.43 + i * 0.36, 0, w, 0.127, w, gold);
  }
  g.facet(0, 27.49, 0, 0.76, 1, 0.76, fire);
}
export function cedar(g) {
  for (const [y, w, h, c] of [
    [0.18, 14.12, 1, stone],
    [0.72, 13.26, 0.52, pearl],
    [1.1, 12.62, 0.37, ink],
    [2.93, 8.21, 3.79, vermilion],
    [4.92, 11, 0.48, ink],
  ])
    g.box(0, y, 0, w, h, w, c);
  const roof = g.form(pitch());
  for (let i = 0; i < 4; i++) {
    const place = facade(g, (i * pi) / 2);
    place(0, 2.97, 4.1, 5.25, 3.53, 0.25, ink);
    place(0, 3.76, 4.22, 5.02, 1.21, 0.18, fire);
    for (const u of [-4.12, -2.53, 0, 2.53]) {
      place(u, 3.04, 4.36, 0.41, 3.61, 0.42, lacquer);
      place(u, 4.47, 4.39, 0.67, 0.31, 0.78, gold);
    }
    place(0, 5.12, 4.83, 9.86, 0.27, 0.48, vermilion);
  }
  for (let i = 0; i < 5; i++) storey(g, roof, 6.81 + 3.65 * i, 8.2 - i * 0.87);
  spire(g);
}

function beacon(g, x, z) {
  for (const [y, w, h, c] of [
    [0.18, 2.68, 0.68, stone],
    [0.56, 2.13, 0.29, ink],
    [1.69, 1.08, 2.14, stone],
    [2.71, 1.66, 0.31, ink],
    [3.03, 2.42, 0.36, stone],
    [4, 1.59, 1.68, fire],
    [4.87, 2.85, 0.31, ink],
  ])
    g.box(x, y, z, w, h, w, c);
  for (const s of sides) for (const t of sides) g.box(x + s * 0.79, 4, z + t * 0.79, 0.31, 1.72, 0.31, ink);
  g.form(new T.CylinderGeometry(0.45, 2, 0.96, 4))(x, 5.39, z, 1, 1, 1, spruce, pi / 4);
  g.facet(x, 6.07, z, 0.84, 0.97, 0.84, gold);
}
function rope(g, z) {
  const eye = (x) => [x, 8.21 + 0.071 * x * x, z];
  for (let i = -6; i < 6; i++) g.beam(eye(i), eye(i + 1), 0.225, 0xe69c43);
  for (let i = -2; i <= 2; i++) {
    const [x, y] = eye(i * 2);
    g.box(x, y - 0.31, z, 0.46, 0.47, 0.37, pearl, 0, 0, 0.44);
    g.box(x - 0.11, y - 0.72, z, 0.48, 0.48, 0.38, pearl, 0, 0, 0.44);
    g.box(x - 0.22, y - 1.13, z, 0.49, 0.49, 0.37, pearl, 0, 0, 0.44);
  }
}
function votive(g, x) {
  // Paper lamps suspended from the upturned ends of the gate.
  g.round(x, 13.33, 0, 0.11, 2.56, 0.11, ink);
  g.round(x, 11.04, 0, 0.216, 3.16, 0.216, vermilion);
  const paper = g.form(
    lathe(
      [
        [0.46, -1.2],
        [0.88, -0.92],
        [1, -0.45],
        [1, 0.45],
        [0.88, 0.92],
        [0.46, 1.2],
      ],
      12,
    ),
  );
  paper(x, 11.13, 0, 1, 1, 1, new T.Color(8, 1.19, 0.09));
  for (const s of sides) {
    g.round(x, 11.13 + s * 1.2, 0, 1.27, 0.24, 1.27, ink);
    g.round(x, 11.13 + s * 0.69, 0, 1.97, 0.13, 1.97, gold);
    g.box(x, 11.13, s * 1.02, 0.52, 0.52, 0.08, fire, 0, 0, pi / 4);
  }
  g.facet(x, 9.46, 0, 0.48, 0.71, 0.48, gold);
}
function lintel(g) {
  g.box(0, 11.25, 0, 18.58, 0.93, 1.01, vermilion);
  g.box(0, 12.64, 0, 1.99, 3.14, 1.27, lacquer);
  for (const s of sides) {
    g.box(s * 9.24, 11.25, 0, 0.43, 1.09, 1.19, ink);
    g.box(0, 12.32, s * 0.66, 1.46, 2.62, 0.27, gold);
    g.box(0, 12.32, s * 0.82, 1.19, 2.36, 0.15, ink);
    g.box(0, 12.32, s * 0.93, 0.72, 0.72, 0.14, fire, 0, 0, pi / 4);
    votive(g, s * 10.28);
  }
  rope(g, 0);
  // Gentle central sag, with a pronounced upsweep beyond each post.
  for (let i = -6; i < 6; i++) {
    const t = (i + 0.5) / 6,
      x = 11.52 * t,
      y = 14.17 + 1.51 * t ** 4,
      a = Math.atan(0.524 * t ** 3),
      w = 1.92 / Math.cos(a) + 0.14;
    g.box(x, y, 0, w, 1.23, 1.96, vermilion, 0, 0, a);
    g.box(x, y + 0.52, 0, w, 0.22, 2.11, gold, 0, 0, a);
    g.box(x, y + 0.98, 0, w + 0.04, 0.74, 2.65, ink, 0, 0, a);
  }
}
export function ember(g) {
  for (const s of sides) {
    const x = s * 6.4;
    g.round(x, 6.82, 0, 2.16, 14.34, 2.16, vermilion, 0, 0, s * 0.041);
    for (const [y, w, h, c] of [
      [0.28, 3.67, 1.12, stone],
      [1.86, 2.64, 2.52, ink],
      [3.06, 2.71, 0.21, gold],
      [3.38, 2.34, 0.36, lacquer],
      [10.89, 2.35, 0.21, gold],
      [13.06, 2.57, 0.52, lacquer],
      [13.41, 3.22, 0.25, ink],
    ])
      g.round(x + s * (6.82 - y) * 0.041, y, 0, w, h, w, c);
    for (const t of sides) beacon(g, s * 8.65, t * 7.52);
  }
  for (let i = 0; i < 7; i++) {
    const height = 0.17 + (3 - Math.abs(i - 3)) * 0.18;
    g.box(0, height / 2 - 0.07, (i - 3) * 2.4, 8.9, height + 0.14, 2.39, i % 2 ? stone : 0x9797a1);
    for (const s of sides) g.box(s * 4.35, height + 0.17, (i - 3) * 2.4, 0.35, 0.36, 2.41, ink);
  }
  lintel(g);
}
