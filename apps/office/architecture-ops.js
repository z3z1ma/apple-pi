import * as T from "./graphics.js";
import { paint, mesh, place, box, beam, pane, materials } from "./architecture-kit.js";

const ink = 0x132439,
  blue = 0x28506a,
  ceramic = 0xfff1d3,
  brass = 0xe39f4f,
  patina = 0x469493,
  copper = 0xb15e35,
  pi = Math.PI;
const sides = [-1, 1];
function drum(g, color, r, y, h) {
  mesh(g, new T.CylinderGeometry(r, r, h, 56, 1, true), color, 0, y, 0);
}
function annulus(g, color, r1, r2, y) {
  mesh(g, new T.RingGeometry(r1, r2, 56), color, 0, y, 0).rotation.x = color === materials().glow ? pi / 2 : -pi / 2;
}
function stars(c) {
  const gradient = c.createLinearGradient(0, 0, 0, 512);
  gradient.addColorStop(0, "#071626");
  gradient.addColorStop(1, "#144058");
  c.fillStyle = gradient;
  c.fillRect(0, 0, 2048, 512);
  for (let i = 0; i < 1100; i++) {
    const x = Math.random() * 2048,
      y = Math.random() * 512;
    c.fillStyle = ["#89a8bc", "#abbfcc", "#f9dc9e", "#537896"][i % 4];
    c.beginPath();
    c.arc(x, y, 0.35 + Math.random() ** 5 * 2.2, 0, 2 * pi);
    c.fill();
  }
}
// The ceiling is a whole planetarium. Hang the orrery from a six-spoke
// bridge at the base, leaving the sky around and above the rings clear.
function planetarium(roof) {
  const g = place(roof, 0, 4.44, 0.34);
  const outline = new T.Shape();
  outline.moveTo(-9.4, -7.06);
  outline.lineTo(9.4, -7.06);
  outline.lineTo(9.4, 7.74);
  outline.lineTo(-9.4, 7.74);
  outline.closePath();
  const hole = new T.Path();
  hole.absarc(0, 0, 4.76, 0, 2 * pi, true);
  outline.holes.push(hole);
  mesh(g, new T.ShapeGeometry(outline, 28), blue, 0, 0, 0).rotation.x = -pi / 2;
  drum(g, ink, 4.82, 0.89, 1.8);
  annulus(g, brass, 4.67, 4.94, -0.012);
  annulus(g, materials().glow, 4.61, 4.68, 0);
  const sky = new T.MeshBasicMaterial({ map: paint(2048, 512, stars), side: T.BackSide });
  mesh(g, new T.SphereGeometry(4.82, 48, 18, 0, 2 * pi, 0, pi / 2), sky, 0, 1.78, 0);
  for (let i = 0; i < 6; i++) {
    const arm = place(g, 0, 0, 0, (i * pi) / 3);
    box(arm, ink, 0, 0, 2.45, 0.085, 0.164, 4.9);
    box(arm, brass, 0, -0.086, 2.45, 0.033, 0.014, 4.9);
    beam(arm, blue, [0, 0, 2.48], [0, 1.67, 4.83], 0.081);
  }
  for (const r of [1.18, 1.823, 2.381]) drum(g, brass, r, 0, 0.13);
  mesh(g, new T.CylinderGeometry(0.31, 0.17, 0.28, 24), brass, 0, 0.01, 0);
}
// Rotate a cut hemisphere around the sight line. Each shutter spans a
// range of latitudes; the brass guides follow both lips of the opening.
function dome(roof) {
  const g = place(roof, 0, 6.22, 0.34, -0.62);
  drum(g, blue, 5.08, -0.83, 1.84);
  drum(g, ink, 5.17, -0.36, 0.42);
  drum(g, brass, 5.18, -0.115, 0.088);
  annulus(g, ceramic, 4.78, 5.18, 0.085);
  for (let i = 0; i < 72; i++) {
    const rule = place(g, 0, 0, 0, (i * pi) / 36);
    box(rule, i % 6 ? ceramic : brass, 0, -0.34, 5.181, 0.046, i % 6 ? 0.126 : 0.335, 0.044);
  }
  const half = place(g, 0, 0, 0);
  half.rotation.z = pi / 2;
  function segment(r, from, to, color) {
    mesh(half, new T.SphereGeometry(r, 32, 12, pi / 2, pi, from, to - from), color, 0, 0, 0);
  }
  segment(4.92, 0, pi, ink);
  for (const s of sides) {
    const start = pi / 2 + s * 0.243;
    segment(5, Math.min(start, ((s + 1) * pi) / 2), Math.max(start, ((s + 1) * pi) / 2), ceramic);
    for (const lat of [0.243, 0.53, 0.82, 1.13]) {
      const edge = lat === 0.243;
      mesh(
        g,
        new T.TorusGeometry(5 * Math.cos(lat), edge ? 0.124 : 0.036, 6, 32, pi),
        edge ? brass : patina,
        5 * s * Math.sin(lat),
        0,
        0,
      ).rotation.y = pi / 2;
    }
  }
  const tube = place(g, 0, 0, 0);
  tube.rotation.x = pi / 2 - 0.475;
  for (const [r, y, h, col] of [
    [0.78, 5.91, 2.64, brass],
    [0.885, 5.26, 0.33, blue],
    [0.814, 6.52, 0.18, copper],
    [0.96, 7.65, 1.02, ink],
    [1.014, 7.19, 0.145, brass],
    [1.016, 8.11, 0.178, brass],
  ])
    drum(tube, col, r, y, h);
  for (const [y, r] of [
    [5.095, 0.885],
    [5.425, 0.885],
    [6.43, 0.814],
    [6.61, 0.814],
    [7.117, 1.014],
    [7.263, 1.014],
    [8.021, 1.016],
  ])
    annulus(tube, ink, 0.77, r, y);
  annulus(tube, brass, 0.81, 1.016, 8.2);
  annulus(tube, blue, 0, 0.824, 8.16);
  annulus(tube, patina, 0.74, 0.79, 8.17);
  mesh(tube, new T.CircleGeometry(0.158, 16), materials().glow, -0.317, 8.19, 0.312).rotation.x = -pi / 2;
}
function belt(g, color, y, h, w, d) {
  box(g, color, 0, y, 0, w, h, d);
}
function wall(g, span, opening) {
  pane(g, 0, 3.57, 0, span * 2, 1.24);
  belt(g, blue, 2.998, 0.12, span * 2, 0.18);
  belt(g, ink, 4.21, 0.49, span * 2, 0.32);
  belt(g, brass, 4.01, 0.08, span * 2 + 0.01, 0.335);
  for (const s of sides) {
    const w = span - opening,
      x = s * (opening + w / 2);
    box(g, blue, x, 0.315, 0, w, 0.63, 0.176);
    box(g, brass, x, 0.599, 0, w, 0.048, 0.194);
    pane(g, x, 1.78, 0, w, 2.38);
    for (let i = 0; i < 4; i++) {
      const jamb = s * (opening + ((i + 0.05) * w) / 4);
      box(g, ink, jamb, 2, 0, i ? 0.076 : 0.172, 4, 0.169);
      box(g, brass, jamb, 2, 0.088, 0.027, 4, 0.014);
    }
    box(g, ceramic, s * (span - 0.352), 2.2, 0, 0.817, 4.4, 0.363);
    for (let i = -1; i <= 1; i++) box(g, brass, s * (span - 0.38) + i * 0.189, 2.225, 0.194, 0.039, 3.98, 0.042);
    box(g, ink, x, 2.48, 0, w, 0.071, 0.131);
  }
}
function lettering() {
  return new T.MeshBasicMaterial({
    map: paint(1536, 160, (c) => {
      c.fillStyle = "#14283c";
      c.fillRect(0, 0, 1536, 160);
      c.textAlign = "center";
      c.fillStyle = "#ffdc91";
      c.font = "600 94px sans-serif";
      c.fillText("O B S E R V A T O R Y", 768, 113);
      for (const x of [106, 1430]) {
        c.translate(x, 80);
        for (let j = 0; j < 8; j++) {
          c.rotate(pi / 4);
          c.fillRect(-3, 0, 6, j % 2 ? 49 : 28);
        }
        c.translate(-x, -80);
      }
    }),
  });
}
function entrance(g, sign, w) {
  box(g, ink, 0, 3.312, 0.825, w + 0.34, 0.54, 1.74);
  box(g, brass, 0, 3.061, 0.824, w + 0.368, 0.068, 1.77);
  box(g, ceramic, 0, 3.611, 0.8, w + 0.48, 0.106, 1.91);
  mesh(g, new T.PlaneGeometry(w, 0.51), sign, 0, 3.312, 1.706);
  for (const s of sides) {
    box(g, materials().glow, s * (w / 2 - 0.15), 3.024, 0.873, 0.13, 0.043, 1.429);
    beam(g, brass, [(s * w) / 2, 4.23, 0.02], [(s * w) / 2, 3.658, 1.47], 0.056);
  }
}
function beacon(g, s) {
  const x = s * 4.59;
  box(g, blue, x, 2.44, 0, 0.94, 4.88, 0.417);
  box(g, ceramic, x, 2.365, 0.181, 0.773, 4.73, 0.104);
  box(g, ink, x, 1.691, 0.237, 0.451, 2.778, 0.023);
  for (const y of [1.24, 2.14]) box(g, materials().glow, x, y, 0.26, 0.195, 0.813, 0.048);
  mesh(g, new T.CircleGeometry(0.348, 24), ink, x, 3.89, 0.242);
  mesh(g, new T.TorusGeometry(0.33, 0.046, 6, 24), brass, x, 3.89, 0.268);
  for (let j = 0; j < 4; j++)
    box(g, materials().glow, x, 3.89, 0.26, 0.023, j % 2 ? 0.312 : 0.467, 0.028).rotation.z = (j * pi) / 4;
}
export function observatory(g, roof) {
  const sign = lettering(),
    front = place(g, 0, 0, 7);
  wall(front, 9, 2);
  entrance(front, sign, 5.39);
  for (const s of sides) {
    beacon(front, s);
    const side = place(g, s * 9, 0, 0, (s * pi) / 2);
    wall(side, 7, 1.6);
    // The covered walk meets the west wall at 3.28 m. Keep its sign
    // below the slats and leave the sensor visible under the sill.
    if (s < 0) {
      box(side, brass, 0, 3.083, 0.214, 3.26, 0.374, 0.135);
      mesh(side, new T.PlaneGeometry(3.17, 0.332), sign, 0, 3.083, 0.288);
    } else {
      const porch = place(side, 0, 0, 0);
      porch.scale.z = 0.79;
      entrance(porch, sign, 4.45);
    }
  }
  box(g, blue, 0, 2.22, -7, 18, 4.44, 0.227);
  box(g, brass, 0, 3.991, -7.126, 18, 0.07, 0.047);
  for (let i = -6; i <= 6; i++) box(g, ink, i * 1.33, 2.21, -7.13, 0.151, 4.41, 0.091);
  for (const s of sides) {
    box(roof, ceramic, s * 9.25, 4.39, 0, 0.63, 0.145, 14.95);
    box(roof, ceramic, 0, 4.39, s * 7.25, 17.88, 0.145, 0.45);
  }
  planetarium(roof);
  dome(roof);
}
