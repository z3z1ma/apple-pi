import * as T from "./graphics.js";
import { pi, sides, pearl, gold, ink, bronze, fire } from "./voyage-port-kit.js";
import { lagoon, lapis, rose, mint } from "./bell-masonry.js";

// A single scallop, cut from the striped valance.
const arch = new T.Shape();
arch.moveTo(-0.5, 0);
arch.absarc(0, 0, 0.5, pi, 2 * pi, false);
arch.closePath();
const hem = new T.ExtrudeGeometry(arch, { depth: 0.054, bevelEnabled: false, curveSegments: 6 });
function awning(face, color) {
  const { box } = face,
    scallop = face.form(hem);
  const fold = [
    [3.355, 0.083],
    [3.322, 0.41],
    [3.171, 0.773],
    [2.957, 1.025],
    [2.759, 1.178],
  ];
  for (let i = -6; i <= 6; i++) {
    const x = i * 0.314,
      tint = i % 2 ? pearl : color;
    for (let j = 1; j < fold.length; j++) {
      const [ay, az] = fold[j - 1],
        [by, bz] = fold[j];
      box(
        x,
        (ay + by) * 0.5,
        (az + bz) * 0.5,
        0.314,
        0.042,
        Math.hypot(ay - by, az - bz) + 0.016,
        tint,
        0,
        Math.atan2(ay - by, bz - az),
      );
    }
    box(x, 2.687, 1.17, 0.314, 0.17, 0.054, tint);
    scallop(x, 2.607, 1.143, 0.314, 0.291, 1, tint);
  }
  for (const s of sides) {
    box(1.946 * s, 2.737, 0.557, 0.052, 0.059, 1.14, ink);
    box(1.946 * s, 2.506, 0.39, 0.049, 0.051, 1.01, bronze, 0, -0.659);
    box(1.946 * s, 2.496, 0.091, 0.116, 0.57, 0.107, gold);
  }
  box(0, 2.735, 1.115, 4.113, 0.059, 0.066, ink);
}
function mandolin(face, u, y, s, hue) {
  const { box, round } = face;
  const z = -0.28;
  round(u, y, z, s * 0.49, 0.124, s * 0.543, hue, 0, pi / 2);
  round(u, y + 0.188 * s, z, s * 0.38, 0.115, s * 0.413, hue, 0, pi / 2);
  round(u, y + 0.084 * s, z + 0.068, s * 0.175, 0.033, s * 0.175, gold, 0, pi / 2);
  round(u, y + 0.084 * s, z + 0.081, s * 0.128, 0.027, s * 0.128, ink, 0, pi / 2);
  box(u, y + s * 0.503, z + 0.049, 0.078, s * 0.711, 0.05, ink);
  box(u, y + s * 0.818, z + 0.049, 0.103, s * 0.171, 0.052, bronze, 0.18);
  box(u, y - s * 0.131, z + 0.079, 0.155, 0.039, 0.05, bronze);
  for (let i = 0; i < 4; i++) box(u + (i - 1.5) * 0.015, y + 0.33 * s, z + 0.103, 0.006, 0.903 * s, 0.006, pearl);
  for (let i = 0; i < 7; i++) box(u, y + (0.318 + i * 0.06) * s, z + 0.079, 0.081, 0.009, 0.008, gold);
  for (const sign of sides)
    for (let i = 0; i < 2; i++)
      box(u + sign * 0.064, y + s * (0.808 + i * 0.051), z + 0.051, 0.048, 0.029, 0.058, pearl);
}
function harp(face) {
  const { box, jewel } = face;
  box(0, 1.074, -0.29, 0.89, 0.104, 0.261, gold);
  box(0.357, 1.679, -0.29, 0.073, 1.169, 0.14, bronze, -0.052);
  box(-0.086, 1.521, -0.29, 0.135, 1.18, 0.168, bronze, 0.717);
  box(-0.028, 2.069, -0.29, 0.906, 0.12, 0.154, gold, 0.192);
  for (let j = -5; j <= 5; j++) {
    const x = j * 0.055,
      lo = 1.42 - x * 1.139,
      hi = 2.079 + x * 0.195;
    box(x, (lo + hi) * 0.5, -0.267, 0.011, hi - lo, 0.013, j % 4 ? pearl : rose);
  }
  for (const s of sides) jewel(s * 0.409, 2.083 + s * 0.085, -0.28, 0.15, 0.211, 0.18, fire);
}
function cake(face, u, y, base, r) {
  const { round, jewel } = face;
  round(u, y + 0.061, -0.36, r + 0.092, 0.033, r + 0.092, pearl);
  round(u, y + 0.133, -0.36, r, 0.121, r, base);
  round(u, y + 0.193, -0.36, r + 0.016, 0.041, r + 0.016, pearl);
  round(u, y + 0.237, -0.36, r, 0.063, r, base);
  round(u, y + 0.284, -0.36, r + 0.009, 0.051, r + 0.009, pearl);
  for (let j = 0; j < 8; j++) {
    const a = (j * pi) / 4;
    jewel(u + r * 0.356 * Math.sin(a), y + 0.323, -0.36 + r * 0.356 * Math.cos(a), 0.083, 0.102, 0.083, rose);
  }
}
function pastry(face) {
  const { box, round } = face;
  box(0, 1.425, -0.406, 2.82, 0.068, 0.582, bronze);
  for (const s of sides) {
    box(1.296 * s, 1.201, -0.38, 0.057, 0.426, 0.401, gold);
    cake(face, s * 0.822, 1.454, 0xf5b244, 0.535);
    cake(face, s * 0.822, 1.754, 0xf78f92, 0.321);
  }
  for (let i = -3; i <= 3; i++) cake(face, 0.347 * i, 0.971, i % 2 ? bronze : rose, 0.248);
  round(0, 1.688, -0.39, 0.091, 0.497, 0.091, mint);
  round(0, 1.509, -0.39, 0.33, 0.119, 0.303, lagoon);
  cake(face, 0, 1.843, rose, 0.59);
}
export function storefront(face, luthier) {
  const { box, tile } = face,
    c = luthier ? lapis : rose;
  box(0, 1.647, -0.745, 3.91, 1.817, 0.042, luthier ? lagoon : 0x853446);
  for (let i = -7; i <= 7; i++) box(i * 0.243, 1.716, -0.718, 0.027, 1.68, 0.036, luthier ? lapis : bronze);
  box(0, 0.493, -0.207, 3.96, 0.932, 0.626, c);
  box(0, 0.853, 0.235, 3.52, 0.08, 0.491, bronze);
  box(0, 0.923, 0.182, 3.79, 0.114, 0.739, pearl);
  for (const sign of sides) {
    box(1.79 * sign, 1.637, -0.304, 0.348, 1.778, 0.79, c);
    box(1.79 * sign, 1.685, 0.108, 0.21, 1.604, 0.062, gold);
    box(1.79 * sign, 1.685, 0.142, 0.131, 1.54, 0.052, c);
    box(1.79 * sign, 1.701, 0.187, 0.183, 0.183, 0.044, fire, pi / 4);
  }
  box(0, 2.521, -0.199, 4.1, 0.128, 0.93, c);
  box(0, 2.445, -0.462, 2.9, 0.039, 0.12, fire);
  box(0, 2.39, 0.245, 2.22, 0.411, 0.13, gold);
  tile(0, 2.39, 0.318, 2.15, 0.352, luthier ? "luthier" : "pastry");
  if (luthier) {
    harp(face);
    mandolin(face, -0.917, 1.32, 1.07, 0xf89f35);
    mandolin(face, 0.925, 1.354, 0.939, rose);
  } else pastry(face);
  awning(face, luthier ? lagoon : rose);
}
