import * as T from "./graphics.js";
import { place, box, beam, pane, mesh, materials, paint, panel } from "./architecture-kit.js";
import { batch } from "./batch.js";
import { ridgeY } from "./garden-ridge.js";
import { botany } from "./botany.js";
import { potting } from "./potting.js";
import { mosaic } from "./conservatory-mosaic.js";

const iron = 0x144347,
  jade = 0x31847c,
  brass = 0xeeb05a,
  cream = 0xfde5ab,
  stone = 0xc78e69;
const opal = new T.MeshBasicMaterial({ color: 0xffdda3, side: T.DoubleSide }),
  caramel = new T.MeshBasicMaterial({ color: 0xfe9f5d, side: T.DoubleSide }),
  turquoise = new T.MeshBasicMaterial({ color: 0x6fc3ac, side: T.DoubleSide });
const pi = Math.PI,
  both = [-1, 1];
function blossom(g, x, y, z) {
  mesh(g, new T.SphereGeometry(0.19, 9, 6), materials().glow, x, y, z).scale.y = 1.5;
  for (let i = 0; i < 6; i++) {
    const petal = place(g, x, y, z, (i * pi) / 3);
    mesh(petal, new T.OctahedronGeometry(), i % 2 ? brass : cream, 0, 0.06, 0.205).scale.set(0.145, 0.24, 0.067);
  }
  box(g, iron, x, y + 0.3, z, 0.19, 0.11, 0.19);
}
function column(g, x) {
  box(g, iron, x, 2.89, 0, 0.175, 5.78, 0.175);
  box(g, jade, x, 2.84, 0, 0.101, 4.42, 0.205);
  box(g, stone, x, 0.34, 0, 0.355, 0.68, 0.355);
  for (const y of [0.07, 0.68, 4.82, 5.53]) box(g, y === 4.82 ? brass : iron, x, y, 0, 0.4, 0.12, 0.4);
  box(g, brass, x, 0.8, 0, 0.24, 0.115, 0.24);
  box(g, jade, x, 5.21, 0, 0.24, 0.64, 0.24);
}
function bay(g, x, w) {
  box(g, stone, x, 0.265, 0, w, 0.53, 0.245);
  box(g, cream, x, 0.55, 0, w, 0.086, 0.29);
  box(g, jade, x, 0.623, 0, w, 0.085, 0.191);
  pane(g, x, 3.19, 0, w, 5.12);
  box(g, iron, x, 3.16, 0, 0.051, 5.04, 0.061);
  for (const y of [1.11, 4.03, 5.36]) box(g, iron, x, y, 0, w, 0.062, 0.076);
  const arc = (t) => [x + 0.5 * w * Math.cos((t * pi) / 8), 4.03 + 1.33 * Math.sin((t * pi) / 8), 0];
  for (let i = 0; i < 8; i++) {
    beam(g, jade, arc(i), arc(i + 1), 0.086);
  }
  for (const s of both) {
    beam(g, brass, [x + s * 0.48 * w, 4.04, 0], [x, 4.86, 0], 0.047);
    beam(g, iron, [x + s * 0.05, 4.89, 0], [x + s * 0.28 * w, 5.55, 0], 0.081);
  }
  box(g, brass, x, 4.86, 0, 0.188, 0.188, 0.145).rotation.z = pi / 4;
}
function fan(g, r) {
  const p = (index, h) => [r * h * Math.cos((index * pi) / 16), 3.53 + 2.07 * h * Math.sin((index * pi) / 16), 0];
  for (let i = 0; i < 16; i++) {
    panel(g, i % 2 ? jade : brass, p(i, 0.51), p(i + 1, 0.51), p(i, 0.58), p(i + 1, 0.58));
    panel(g, i % 2 ? caramel : opal, p(i, 0), p(i + 1, 0), p(i, 0.5), p(i + 1, 0.5));
    beam(g, iron, p(i, 0), p(i, 1), 0.051);
    beam(g, brass, p(i, 1), p(i + 1, 1), 0.112);
    box(g, i % 2 ? jade : brass, ...p(i + 0.5, 0.78), 0.22, 0.22, 0.08).rotation.z = pi / 4;
  }
  pane(g, 0, 4.615, -0.071, r * 2, 2.17);
  box(g, iron, 0, 3.5, 0, r * 2, 0.205, 0.35);
  for (const s of both) {
    beam(g, iron, [s * r, 2.71, 0.07], [s * (r - 0.7), 3.49, 0.07], 0.16);
    box(g, jade, s * r, 2.06, 0, 0.236, 2.82, 0.314);
    box(g, brass, s * r, 2.7, 0, 0.34, 0.1, 0.402);
  }
}
function awning(g) {
  const map = paint(1024, 128, (c) => {
    c.fillStyle = "#123e41";
    c.fillRect(0, 0, 1024, 128);
    c.fillStyle = c.strokeStyle = "#ffe4a3";
    c.lineWidth = 3;
    c.strokeRect(10, 9, 1004, 110);
    c.textAlign = "center";
    c.font = "bold 68px Georgia, serif";
    c.fillText("G L A S S H O U S E", 417, 88);
    c.font = "italic 58px Georgia, serif";
    c.fillText("of Ideas", 882, 86);
  });
  const enamel = new T.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0x959595 });
  mesh(g, new T.PlaneGeometry(5.12, 0.64), enamel, 0, 3.32, 1.55);
  box(g, iron, 0, 3.32, 1.454, 5.25, 0.68, 0.18);
  for (const y of [2.99, 3.65]) box(g, brass, 0, y, 1.46, 5.3, 0.044, 0.218);
  for (let i = -5; i <= 5; i++) beam(g, iron, [0.51 * i, 3.58, 0], [0.51 * i, 3.27, 1.5], 0.088);
  panel(g, materials().glass, [-2.55, 3.58, 0], [2.55, 3.58, 0], [-2.55, 3.27, 1.5], [2.55, 3.27, 1.5]);
  for (const s of both) {
    beam(g, brass, [s * 2.55, 4.87, 0], [s * 2.55, 3.41, 1.44], 0.053);
    box(g, iron, s * 2.77, 3.52, 1.45, 0.51, 0.09, 0.11);
    blossom(g, s * 2.93, 3.19, 1.45);
  }
}
// Local +z points out of every elevation. Stop wall colliders exactly at
// the jambs; the open transoms and cantilevered canopy have no supports.
function wall(g, kit, x, z, yaw, span, door, bays) {
  const face = place(g, x, 0, z, yaw);
  box(face, iron, 0, 5.735, 0, 2 * span + 0.36, 0.296, 0.39);
  box(face, brass, 0, 5.705, 0, 2 * span + 0.38, 0.053, 0.397);
  if (door) fan(face, door);
  if (x === -9) awning(face);
  const w = (span - door) / bays;
  for (const s of both) {
    const offset = (s * (span + door)) / 2;
    kit.block(55 + x + Math.cos(yaw) * offset, z - Math.sin(yaw) * offset, span - door + 0.4, 0.4, yaw, ridgeY + 5.8);
    for (let j = 0; j < bays; j++) {
      bay(face, s * (door + w * (j + 0.5)), w);
      if (j || s === 1 || door) column(face, s * (door + w * j));
    }
    if (x) column(face, s * span);
  }
}
function ridge(g, s) {
  const end = place(g, 0, 0, s * 15, s === 1 ? 0 : pi);
  for (const side of both) {
    panel(end, materials().glass, [0, 8.8, 0], [9 * side, 5.8, 0], [0, 5.8, 0], [9 * side, 5.8, 0]);
    panel(g, materials().glass, [0, 8.8, 9 * s], [0, 8.8, 15 * s], [9 * side, 5.8, 9 * s], [9 * side, 5.8, 15 * s]);
    panel(g, materials().glass, [0, 8.8, 9 * s], [0, 5.8, 9 * s], [9 * side, 5.8, 9 * s], [9 * side, 5.8, 9 * s]);
    for (let i = side === 1 ? 0 : 1; i < 6; i++) {
      const p = i * 1.5 * side,
        y = 8.8 - 0.5 * i;
      box(end, iron, p, 5.8 + (y - 5.8) / 2, 0, 0.075, y - 5.8, 0.077);
      beam(g, jade, [p, y, 9 * s], [p, y, 15 * s], 0.08);
      if (i) beam(end, brass, [0, 5.8, 0], [p, y, 0], 0.056);
    }
    for (let i = 0; i <= 4; i++) {
      const z = s * (9 + 1.5 * i);
      beam(g, iron, [0, 8.8, z], [9 * side, 5.8, z], i % 2 ? 0.08 : 0.17);
    }
    beam(end, brass, [0, 8.92, 0], [side * 9.15, 5.87, 0], 0.105);
  }
  box(g, iron, 0, 8.86, s * 12, 0.24, 0.23, 6.36);
  for (let i = 0; i <= 8; i++) {
    const z = s * (9 + 0.75 * i);
    box(g, brass, 0, 9.03, z, 0.071, i === 8 ? 1.18 : 0.4, 0.071);
    box(g, jade, 0, 9.21, z, 0.16, 0.16, 0.16).rotation.x = pi / 4;
  }
}
const ribs = 32;
function radial(index, [r, y]) {
  const t = (index * 2 * pi) / ribs;
  return [Math.cos(t) * r, y, Math.sin(t) * r];
}
// Folded opal drops below the lantern repeat the rose in the floor.
// Keep the rest of the vault clear for the sky and the wheel beyond it.
function lily(g, i, profile) {
  const tip = radial(i, profile[5]),
    base = radial(i, profile[8]);
  for (const side of both) {
    const shoulder = radial(i + 0.42 * side, profile[6]);
    const hip = radial(i + 0.76 * side, profile[7]);
    const vein = radial(i, profile[6]);
    const heart = radial(i, profile[7]);
    panel(g, turquoise, tip, tip, vein, shoulder);
    panel(g, side === 1 ? caramel : opal, vein, shoulder, heart, hip);
    panel(g, side === 1 ? opal : caramel, heart, hip, base, base);
    beam(g, iron, hip, shoulder, 0.052);
    beam(g, iron, tip, shoulder, 0.052);
    beam(g, iron, base, hip, 0.052);
  }
}
function corner(j) {
  const [x, y, z] = radial(j, [1, 5.8]),
    k = 9 / Math.max(Math.abs(x), Math.abs(z));
  return [x * k, y, z * k];
}
function dome(g) {
  // From a square plate into the radial palm, and a little ventilation lantern.
  const profile = [
    [8.5, 5.8],
    [8.5, 6.63],
    [8.39, 7.71],
    [7.96, 8.94],
    [7.18, 10.28],
    [6, 11.42],
    [4.75, 12.18],
    [3.14, 12.81],
    [1.55, 13.15],
    [1.55, 14.04],
    [0.79, 14.68],
    [0.095, 14.94],
  ];
  for (let i = 0; i < ribs; i++) {
    let a = corner(i),
      b = corner(i + 1);
    for (const [j, ring] of profile.entries()) {
      const c = radial(i, ring),
        d = radial(i + 1, ring);
      panel(g, j > 9 ? jade : materials().glass, a, b, c, d);
      beam(g, i % 4 ? iron : brass, a, c, i % 4 ? 0.078 : 0.171);
      beam(g, j === 1 || j === 9 ? brass : iron, c, d, [0, 1, 8, 9].includes(j) ? 0.184 : 0.055);
      a = c;
      b = d;
    }
    if (i % 2 === 0) {
      lily(g, i, profile);
      beam(g, jade, radial(i, profile[1]), radial(i + 1, profile[3]), 0.063);
      beam(g, jade, radial(i + 2, profile[1]), radial(i + 1, profile[3]), 0.063);
      mesh(g, new T.OctahedronGeometry(), opal, ...radial(i + 1, profile[3])).scale.set(0.14, 0.31, 0.14);
      panel(
        g,
        turquoise,
        radial(i, profile[8]),
        radial(i + 1, profile[8]),
        radial(i, profile[9]),
        radial(i + 1, profile[9]),
      );
    }
  }
  box(g, brass, 0, 15.47, 0, 0.111, 1.25, 0.111);
  mesh(g, new T.OctahedronGeometry(), brass, 0, 15.64, 0).scale.set(0.415, 0.73, 0.415);
}
function trusses(g, kit) {
  for (const z of [-7.5, 0, 7.5]) {
    for (const s of both) {
      const x = s * 4;
      box(g, iron, s * 6.2, 5.3, z, 5.6, 0.129, 0.147);
      beam(g, jade, [s * 8.95, 4.09, z], [s * 6.9, 5.3, z], 0.122);
      beam(g, brass, [x, 5.3, z], [z ? x : s * 8.5, 5.8, z], 0.063);
      if (!z) continue;
      box(g, brass, s * 3.4, 4.51, z, 0.045, 1.57, 0.045);
      blossom(g, s * 3.4, 3.62, z);
      kit.shine(55 + s * 3.4, z, 6.5, ridgeY + 0.018);
    }
  }
}
function sites() {
  const tables = [],
    plants = [];
  for (const s of both) {
    const yaw = (-s * pi) / 2,
      y = ridgeY;
    for (const z of [-7.65, 7.65]) tables.push({ x: 55 + s * 4.15, y, z, yaw });
    for (const z of [-12.55, -5.22, 5.22, 12.55])
      plants.push({ type: "bed", x: 55 + s * 7, y, z, yaw, w: 3, d: 3, h: 4.5 });
    for (const z of [-7.5, 0, 7.5])
      plants.push({ type: "wisteria", x: 55 + s * 4, y: 6.5, z, yaw, w: 2.8, d: 2.4, h: 2 });
  }
  plants.push({ type: "pond", x: 60.1, y: ridgeY, z: 0, yaw: -pi / 2, w: 4.92, d: 4.92, h: 4.25 });
  return { plants, tables };
}
export function glasshouse(kit) {
  const g = place(kit.group, 55, ridgeY, 0);
  const floor = mosaic(g);
  wall(g, kit, -9, 0, -pi / 2, 15, 2.5, 5);
  wall(g, kit, 9, 0, pi / 2, 15, 0, 6);
  for (const s of both) {
    wall(g, kit, 0, s * 15, s === 1 ? 0 : pi, 9, 2.1, 3);
    ridge(g, s);
  }
  trusses(g, kit);
  dome(g);
  batch(g);
  const { tables, plants } = sites(),
    flowers = botany(kit, plants),
    pots = potting(kit, tables);
  return (frame) => {
    floor(frame);
    flowers(frame);
    pots(frame);
  };
}
