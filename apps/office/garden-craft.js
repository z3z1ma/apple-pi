import { ridge } from "./garden-ridge.js";
import { shade } from "./garden-terrace.js";
import * as T from "./graphics.js";

const slate = 0x565a56,
  granite = 0x98937e,
  lichen = 0xa5b55b;

// Yukimi lanterns. Splayed feet and a broad stone umbrella shelter the
// little paper firebox. The crown is a stack of tapering octagons.
function lantern(g, x, z, size) {
  const y = (h) => h * size;
  g.block(x, z, 0.66 * size, 0.66 * size, 0, y(1.45));
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + 0.785,
      dx = Math.cos(a),
      dz = Math.sin(a);
    const p = (r, h) => new T.Vector3(x + y(dx * r), y(h), z + y(dz * r));
    g.stem(p(0.39, -0.09), p(0.235, 0.46), y(0.174), slate);
    g.stem(p(0.237, 0.5), p(0.237, 0.94), y(0.07), granite);
  }
  g.glow(x, y(0.732), z, y(0.303), y(0.409), y(0.303));
  for (const [h, w, d, c] of [
    [0.42, 0.83, 0.134, slate],
    [0.512, 0.61, 0.077, granite],
    [0.94, 1.17, 0.088, slate],
    [1.024, 1.04, 0.107, granite],
    [1.114, 0.745, 0.092, slate],
    [1.196, 0.397, 0.091, granite],
    [1.27, 0.142, 0.086, slate],
  ])
    g.stone(x, y(h), z, y(w), y(d), y(w), c, 0.38);
  g.rock(x, y(1.38), z, y(0.2), y(0.262), y(0.2), granite);
  g.ao(x, z, y(2), y(2));
  g.shine(x, z, y(3.9));
}

function fan(g, base, scale) {
  const { x, y, z } = base;
  for (let j = 0; j < 13; j++) {
    const a = j * 2.4,
      r = g.r() * 0.68 * scale;
    g.green(
      x + r * Math.sin(a),
      y + scale * (0.3 - 0.49 * r + g.r() * 0.11),
      z + r * Math.cos(a),
      scale * 1.49,
      scale * 0.87,
      1,
      j % 2 ? 0x9bc6c5 : 0xc0e4ac,
      a,
      g.r() * 1.36,
    );
  }
}
// The wind-bent pine leans out, then doubles back above the cascade.
function pine(g, x, z, sign = 1) {
  const p = (u, h, v) => new T.Vector3(x + u * sign, h, z + v);
  const trunk = [
    p(0, 0, 0),
    p(-0.41, 0.94, 0.23),
    p(-0.08, 1.76, 0.46),
    p(0.96, 2.39, 0.61),
    p(1.34, 3.14, 0.27),
    p(1.04, 3.86, 0.09),
  ];
  g.block(x, z, 0.83, 0.83, 0, 2.94);
  const bark = 0x6c5445;
  for (let i = 1; i < trunk.length; i++) g.branch(trunk[i - 1], trunk[i], 0.61 - i * 0.071, bark);
  for (const [i, u, h, v, w] of [
    [1, -1.12, 1.32, 0.57, 0.56],
    [2, -0.79, 2.03, 0.26, 0.75],
    [2, -0.21, 2.79, -0.11, 0.87],
    [3, 2.52, 2.31, 0.8, 1.13],
    [3, 1.94, 2.64, 1.45, 0.74],
    [4, 0.18, 3.34, 0.98, 0.85],
    [4, 2.03, 3.5, 0.32, 1.1],
    [5, 0.72, 4.16, 0.16, 1.44],
  ]) {
    const b = p(u, h, v),
      a = trunk[i],
      knee = a.clone().lerp(b, 0.69);
    knee.y -= 0.178;
    g.branch(a, knee, 0.21, bark);
    g.branch(knee, b, 0.136, bark);
    fan(g, b, w);
  }
}
function iris(g, x, z, s) {
  const violet = [0x6770b6, 0x777add, 0xb699e1, 0xeddfec];
  for (let j = 0; j < 2; j++) g.grass(x, 0.29 * s, z, 0.72 * s, 0.63 * s, 1, 0xb7db94, j * 1.7);
  for (let i = 0; i < 5; i++) {
    const dx = x + (g.r() - 0.5) * 0.49 * s,
      dz = z + (g.r() - 0.5) * 0.45 * s,
      h = (0.44 + g.r() * 0.35) * s;
    g.stem(new T.Vector3(x, 0, z), new T.Vector3(dx, h, dz), 0.018, 0x649440);
    const color = violet[Math.floor(g.r() * 4)];
    for (let k = 0; k < 3; k++) {
      const a = 2.094 * k + i;
      g.rock(dx + Math.sin(a) * 0.051, h, dz + Math.cos(a) * 0.051, 0.086, 0.061, 0.15, color, a, 0.28);
      g.rock(dx, h + 0.052, dz, 0.068, 0.138, 0.076, color, a, -0.43);
    }
    g.rock(dx, h + 0.047, dz, 0.064, 0.061, 0.077, 0xffba33);
  }
}
function heron(g, x, z) {
  // A night heron poised over a shoal on a single bronze leg.
  const p = (u, h, v = 0) => new T.Vector3(x + v, h, z + u);
  const grey = 0x748592,
    blue = 0x334659,
    white = 0xfff9e2;
  g.rock(x, 0.053, z, 0.83, 0.48, 0.68, slate);
  g.stem(p(0, 0.17), p(-0.054, 0.61), 0.032, 0xe6a148);
  g.stem(p(-0.054, 0.61), p(0.02, 0.76), 0.039, 0xc1894d);
  g.rock(x, 0.774, z, 0.346, 0.348, 0.658, white, 0, -0.19);
  for (const side of [-1, 1]) g.rock(x + 0.101 * side, 0.809, z - 0.079, 0.194, 0.284, 0.636, grey, 0, -0.24);
  g.stem(p(0.17, 0.78), p(0.068, 1.11), 0.187, white);
  g.stem(p(0.068, 1.11), p(0.274, 1.29), 0.104, white);
  g.rock(x, 1.291, z + 0.307, 0.152, 0.159, 0.273, white);
  g.rock(x, 1.34, z + 0.27, 0.163, 0.09, 0.316, blue);
  g.stem(p(0.31, 1.352), p(-0.041, 1.282), 0.024, blue);
  for (const s of [-1, 1]) g.rock(x + s * 0.067, 1.309, z + 0.342, 0.027, 0.026, 0.039, 0x221d26);
  g.stem(p(0.398, 1.28), p(0.661, 1.209), 0.049, 0xe9a637);
}
export function details(g) {
  g.stone = g.form(new T.CylinderGeometry(0.386, 0.5, 1, 8), new T.MeshLambertMaterial());
  for (const data of [
    [-3.47, -2.14, 0.91],
    [-14.09, -5.77, 1.02],
    [-26.15, -5.89, 0.74],
    [7.47, 5.56, 0.77],
    [15, -6.84, 1.32],
    [28, 7.63, 0.9],
    [-16.67, 7.43, 0.78],
  ])
    lantern(g, ...data);
  pine(g, -19.34, -8.11);
  pine(g, 16.3, -6.97, -1);
  heron(g, -7.46, -2.21);
  for (const plot of [
    [-3.15, -4.71],
    [-8.82, -2.49],
    [-10.29, -6.95],
    [-15.32, -8.16],
    [-18.84, -6.51],
    [-20.93, -3.33],
    [-26.27, -5.36],
    [3.2, -5.87],
    [7.32, -2.53],
    [-4.33, 6.35],
    [8.6, 3.71],
    [16.12, -5.85],
    [-19.38, 7.13],
    [29.67, 3.6],
  ]) {
    const [x, z] = plot;
    for (let j = -1; j < 2; j++) iris(g, x + j * 0.33, z + g.r() * 0.29, 0.69 + g.r() * 0.49);
  }
  // A spine of standing stones, broken into outcrops by the side paths.
  for (const [x, z, h] of [
    [-10.01, -7.61, 1.25],
    [-3.8, -8.98, 0.81],
    [-16.07, -8.52, 0.98],
    [-20.19, -7.88, 0.75],
    [15.79, 3.29, 1.49],
    [28.31, -3, 1.12],
    [-29.6, 3.49, 0.87],
    [33.7, 7.97, 1.4],
    [-16.3, 7.53, 1.12],
    [-30, -4.42, 1.4],
  ]) {
    g.rock(x, h * 0.36, z, h * 0.94, h * 1.54, h * 0.84, slate, 0.49, 0.04, 0.08);
    g.block(x, z, 0.72 * h, 0.71 * h, 0, h);
    for (let j = 0; j < 6; j++) {
      const dx = x + Math.cos(j) * 0.56,
        dz = z + Math.sin(j) * 0.49;
      g.rock(dx, 0.143, dz, 0.76, 0.59, 0.71, j % 2 ? granite : slate, g.r());
      g.rock(dx, 0.293, dz, 0.62, 0.229, 0.52, lichen, g.r());
    }
  }
}

// Narrow sweeps of tall, pale flowers pick up the light through the canopy.
// Keep the middle open. The richest drifts are beside the slower walks.
function drift(g, x, z, w, d) {
  const count = Math.ceil(w * d * 3.4);
  for (let i = 0; i < count; i++) {
    const a = i * 2.4,
      r = Math.sqrt(g.r()),
      u = x + w * r * Math.sin(a),
      v = z + d * r * Math.cos(a);
    const h = 0.16 + 0.39 * g.r() * (1 - 0.61 * r);
    g.grass(u, ridge(u) + h * 0.42, v, h * 1.3, h, 1, i % 3 ? 0xcfe3cb : 0xfcdda8, a);
    if (i % 3 === 0) g.flowers(u, ridge(u) + h * 0.57, v, h * 1.3, h * 1.42, 1, i % 2 ? 0xffc681 : 0xfff8f3, a + 0.47);
    if (i % 7 === 0) shade(g, u, v, h * 3, h * 1.4);
  }
}
export function verges(g) {
  for (const [x, z, w, d] of [
    [-3.6, -8.96, 1.34, 0.78],
    [-9.51, -8.46, 1.7, 1.05],
    [-14, -6.81, 0.72, 1.64],
    [-15.31, -2.02, 1.7, 0.67],
    [-20.8, -2.94, 2, 0.8],
    [-26.95, -4.8, 1.13, 2.48],
    [5.23, -8.96, 2.76, 0.58],
    [14.26, -6.49, 1.38, 1.85],
    [19.81, -7.73, 2.47, 1.26],
    [20.8, -2.46, 2.61, 0.69],
    [-5.26, 8.94, 2.31, 0.71],
    [-15.42, 7.94, 1.03, 2.23],
    [-19.52, 3.84, 1.47, 0.89],
    [4.43, 8.98, 2.26, 0.72],
    [15.95, 3.42, 2.67, 0.68],
    [18.33, 8.13, 2.39, 0.64],
  ])
    drift(g, x, z, w, d);
  for (const s of [-1, 1])
    for (const j of [-1, 1]) {
      drift(g, s * 30.16, j * 3.87, 2.98, 1.21);
      drift(g, s * 31.38, j * 8.14, 3.11, 1.14);
      drift(g, s * 13.85, j * 11.73, 0.7, 2.53);
      drift(g, s * 10.41, j * 21.74, 0.77, 2.52);
      drift(g, s * 35.27, j * 12.23, 1.04, 2.4);
      if (s > 0) drift(g, 39.67, j * 22.36, 2, 3.35);
      else drift(g, -39.67, j * 21.23, 1.56, 4.3);
      drift(g, s * 23.86, j * 31.34, 5.47, 1.18);
      drift(g, s * 8.9, j * 26.24, 6.35, 0.87);
    }
}
