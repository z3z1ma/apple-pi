import * as T from "./graphics.js";
import { place, mesh, box, beam } from "./architecture-kit.js";

const pi = Math.PI,
  sides = [-1, 1];
const enamel = 0x103d43,
  ink = 0x122530,
  red = 0xb93924,
  cream = 0xf2dfb6,
  brass = 0xdda14e,
  gleam = 0xf9ce79,
  mahogany = 0x662f21,
  teak = 0xb45f32,
  lamp = 0xffdf99;
function spool(g, c, x, y, z, r, h, base = r) {
  return mesh(g, new T.CylinderGeometry(r, base, h, 12), c, x, y, z);
}
function cap(g, c, x, y, z, r) {
  mesh(g, new T.SphereGeometry(r, 8, 5), c, x, y, z);
}
function disc(g, c, x, y, z, r, d) {
  spool(g, c, x, y, z, r, d).rotation.x = pi / 2;
}
function lampBox(g, x, y, z, c) {
  spool(g, ink, x, y - 0.106, z, 0.089, 0.059, 0.106);
  spool(g, c, x, y, z, 0.077, 0.164);
  spool(g, brass, x, y + 0.102, z, 0.026, 0.055, 0.101);
  cap(g, gleam, x, y + 0.137, z, 0.019);
  for (const s of sides) box(g, enamel, x + s * 0.078, y, z, 0.012, 0.155, 0.018);
}
// Tall polished coamings, two upholstered facing benches and the open
// saloon window. The roof is carried by three pairs of brass-collared ribs.
function windows(g, s) {
  const x = s * 0.925;
  box(g, cream, x, 0.863, 0, 0.115, 0.672, 3.68);
  box(g, enamel, s * 0.986, 0.691, 0, 0.033, 0.174, 3.68);
  box(g, red, s * 0.989, 0.819, 0, 0.031, 0.046, 3.68);
  box(g, mahogany, x, 1.194, 0, 0.18, 0.081, 3.755);
  box(g, brass, x, 1.151, 0, 0.185, 0.017, 3.72);
  for (const z of [-1.784, 0.194, 1.784]) {
    box(g, enamel, x, 1.776, z, 0.091, 1.133, 0.087);
    box(g, teak, x * 0.957, 1.745, z, 0.029, 1.12, 0.048);
    for (const h of [1.265, 2.25]) box(g, brass, x, h, z, 0.118, 0.073, 0.119);
    for (const k of sides) beam(g, mahogany, [x, 2.088, z], [x, 2.32, z + k * 0.21], 0.061);
  }
  box(g, enamel, x, 2.318, 0, 0.147, 0.143, 3.975);
  box(g, brass, x, 2.255, 0, 0.158, 0.018, 3.965);
  box(g, lamp, x * 0.923, 2.296, 0, 0.018, 0.036, 3.574);
  const bench = place(g, s * 0.667, 0, -0.674);
  box(bench, mahogany, 0, 0.717, 0, 0.363, 0.357, 2.042);
  box(bench, brass, 0, 0.872, 0, 0.427, 0.04, 2.07);
  box(bench, 0x2b6967, 0, 0.934, 0, 0.445, 0.098, 2.075);
  box(bench, 0x245155, s * 0.16, 1.057, 0, 0.106, 0.201, 2.071);
  for (let i = -4; i <= 4; i++) cap(bench, brass, s * 0.102, 1.068, i * 0.212, 0.014);
  for (const z of [-0.965, 0.965]) {
    box(bench, teak, 0, 1.071, z, 0.435, 0.051, 0.061);
    spool(bench, brass, -s * 0.173, 1.018, z, 0.022, 0.124);
  }
}
function roof(g) {
  box(g, enamel, 0, 2.395, 0, 2.187, 0.129, 4.134);
  box(g, cream, 0, 2.465, 0, 2.21, 0.059, 4.146);
  box(g, brass, 0, 2.374, 0, 2.198, 0.026, 4.142);
  for (let i = -5; i <= 5; i++) box(g, i % 2 ? teak : 0x9c4b29, i * 0.16, 2.32, 0, 0.154, 0.047, 3.97);
  for (const z of [-1.8, 0.19, 1.8]) {
    box(g, mahogany, 0, 2.267, z, 1.861, 0.074, 0.096);
    box(g, brass, 0, 2.224, z, 1.861, 0.012, 0.045);
  }
  for (const z of [-0.76, 1.048]) {
    spool(g, ink, 0, 2.29, z, 0.155, 0.061);
    spool(g, brass, 0, 2.257, z, 0.143, 0.034);
    spool(g, lamp, 0, 2.214, z, 0.129, 0.054, 0.069);
  }
  spool(g, enamel, 0, 2.677, -1.153, 0.23, 0.4, 0.295);
  spool(g, red, 0, 2.77, -1.153, 0.269, 0.116);
  spool(g, ink, 0, 2.922, -1.153, 0.304, 0.128);
  spool(g, brass, 0, 2.876, -1.153, 0.313, 0.022);
  spool(g, enamel, 0, 2.697, 1.072, 0.042, 0.455, 0.066);
  box(g, cream, 0, 2.712, 1.072, 0.81, 0.058, 0.079);
  lampBox(g, 0, 2.94, 1.072, lamp);
}
export function steeringWheel(g) {
  const w = place(g, 0, 1.19, 1.383);
  w.rotation.x = 0.239;
  disc(w, ink, 0, 0, 0.19, 0.061, 0.42);
  mesh(w, new T.TorusGeometry(0.252, 0.024, 6, 32), mahogany, 0, 0, 0);
  mesh(w, new T.TorusGeometry(0.252, 0.005, 4, 32), brass, 0, 0, -0.024);
  for (let i = 0; i < 8; i++) {
    const spoke = place(w, 0, 0, 0);
    spoke.rotation.z = (i * pi) / 4;
    spool(spoke, teak, 0, 0.145, 0, 0.012, 0.216, 0.023);
    spool(spoke, brass, 0, 0.236, 0, 0.022, 0.078);
    spool(spoke, mahogany, 0, 0.311, 0, 0.017, 0.077, 0.012);
    cap(spoke, teak, 0, 0.35, 0, 0.022);
    spool(spoke, gleam, 0, 0.089, 0, 0.025, 0.023);
  }
  spool(w, red, 0, 0.317, 0, 0.019, 0.037);
  disc(w, brass, 0, 0, 0, 0.079, 0.093);
  disc(w, enamel, 0, 0, -0.049, 0.063, 0.025);
  disc(w, gleam, 0, 0, -0.068, 0.034, 0.021);
  return w;
}
function dial(g, x, y, z, angle) {
  const gauge = place(g, x, y, z);
  gauge.rotation.x = 0.4;
  disc(gauge, ink, 0, 0, 0, 0.117, 0.074);
  disc(gauge, brass, 0, 0, -0.037, 0.114, 0.029);
  disc(gauge, lamp, 0, 0, -0.054, 0.095, 0.013);
  for (let i = -5; i <= 5; i++) {
    const a = i * 0.47;
    box(
      gauge,
      i >= 4 ? red : ink,
      Math.sin(a) * 0.078,
      Math.cos(a) * 0.078,
      -0.062,
      0.006,
      i % 2 ? 0.014 : 0.026,
      0.004,
    ).rotation.z = -a;
  }
  beam(gauge, red, [0, 0, -0.067], [Math.sin(angle) * 0.07, Math.cos(angle) * 0.07, -0.067], 0.008);
  disc(gauge, ink, 0, 0, -0.071, 0.013, 0.015);
}
function helm(g) {
  box(g, enamel, 0, 0.878, 1.793, 1.81, 0.648, 0.121);
  box(g, mahogany, 0, 1.163, 1.711, 1.812, 0.371, 0.178);
  box(g, brass, 0, 1.357, 1.733, 1.817, 0.022, 0.29);
  box(g, teak, 0, 1.397, 1.733, 1.834, 0.066, 0.332);
  for (const s of sides) {
    dial(g, s * 0.454, 1.223, 1.589, s > 0 ? 0.71 : -0.93);
    box(g, lamp, s * 0.46, 1.024, 1.615, 0.158, 0.019, 0.024);
    for (let j = 0; j < 3; j++) disc(g, s > 0 ? brass : ink, s * 0.657, 1.274 - j * 0.077, 1.607, 0.024, 0.059);
  }
  spool(g, brass, -0.726, 1.456, 1.7, 0.064, 0.058);
  beam(g, ink, [-0.726, 1.457, 1.7], [-0.726, 1.589, 1.627], 0.023);
  cap(g, red, -0.726, 1.589, 1.627, 0.044);
}
// Rail stanchions planted into the raised ends of the hull, not the
// waterline. Navigation lamps stand clear of the skyline from the bow.
function rails(g, s, end) {
  const path =
    end === 1
      ? [
          [1.81, 0.925, 0.54],
          [2.66, 0.892, 0.563],
          [3.39, 0.659, 0.674],
          [3.97, 0.302, 0.806],
          [4.186, 0, 0.92],
        ]
      : [
          [1.81, 0.925, 0.54],
          [2.66, 0.895, 0.563],
          [3.413, 0.657, 0.627],
          [3.919, 0.333, 0.749],
          [3.919, 0, 0.749],
        ];
  const rail = place(g, 0, 0, 0);
  rail.scale.set(s, 1, end);
  for (const [i, [z, x, y]] of path.entries()) {
    const top = 1.326 + 0.034 * i;
    if (x || s === 1) {
      if (i) cap(rail, brass, x, top, z, 0.034);
      spool(rail, cream, x, (top + y) / 2, z, 0.019, top - y);
      spool(rail, brass, x, top - 0.043, z, 0.028, 0.09);
      spool(rail, enamel, x, y + 0.039, z, 0.037, 0.127, 0.047);
    }
    if (!i) continue;
    const [d, w] = path[i - 1];
    for (const [dy, color, r] of [
      [0, mahogany, 0.047],
      [0.017, teak, 0.028],
      [-0.236, brass, 0.017],
      [-0.444, cream, 0.013],
    ])
      beam(rail, color, [w, top + dy - 0.034, d], [x, top + dy, z], r);
  }
  if (end === 1) lampBox(rail, 0.659, 1.524, 3.39, s > 0 ? 0xff5428 : 0x62feac);
}
function cabinDoor(g, s) {
  box(g, cream, s * 0.671, 0.878, -1.783, 0.423, 0.681, 0.103);
  box(g, teak, s * 0.671, 1.208, -1.783, 0.44, 0.079, 0.155);
  box(g, enamel, s * 0.46, 1.45, -1.783, 0.064, 1.815, 0.097);
  for (const j of sides) box(g, brass, s * 0.465, 1.36 + j * 0.34, -1.779, 0.092, 0.081, 0.121);
  box(g, brass, s * 0.426, 1.272, -1.779, 0.026, 0.404, 0.056);
  for (const direction of sides) {
    disc(g, enamel, s * 0.669, 0.878, -1.783 + direction * 0.056, 0.123, 0.024);
    disc(g, brass, s * 0.669, 0.878, -1.783 + direction * 0.067, 0.104, 0.031);
    disc(g, lamp, s * 0.669, 0.878, -1.783 + direction * 0.084, 0.076, 0.011);
  }
}
export function ferryDeck(g) {
  for (let i = -5; i <= 5; i++) box(g, i % 2 ? teak : 0xbc7643, i * 0.161, 0.532, 0, 0.155, 0.024, 3.661);
  roof(g);
  helm(g);
  for (const s of sides) {
    windows(g, s);
    cabinDoor(g, s);
    rails(g, s, 1);
    rails(g, s, -1);
  }
}
