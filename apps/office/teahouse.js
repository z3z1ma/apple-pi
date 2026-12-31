import * as T from "./graphics.js";
import { materials, place, mesh, box } from "./architecture-kit.js";
import { batch } from "./batch.js";
import { noren, rushes, shade } from "./teahouse-art.js";
import { roof } from "./teahouse-roof.js";
import { teaService } from "./teahouse-service.js";
import { fountain } from "./teahouse-water.js";

const { PI, sin, cos } = Math;
const ink = 0x3e2530,
  red = 0x863e2c,
  cedar = 0xaf6343,
  brass = 0xdda15b,
  plaster = 0xffdfa8;
const sides = [-1, 1];

// All solid and interactive positions live in the same frame as the joinery.
function site(g, x, y, z, yaw) {
  const point = (u, v) => [x + u * cos(yaw) + v * sin(yaw), z + v * cos(yaw) - u * sin(yaw)];
  return {
    block(u, v, w, d, h = 4) {
      g.block(...point(u, v), w, d, yaw, y + h);
    },
    shade(u, v, w, d, h = 0.051) {
      g.ao(...point(u, v), w, d, y + h);
    },
    pool(u, v, w, h = 0.052) {
      g.shine(...point(u, v), w, y + h);
    },
    seat(id, u, h, v, angle) {
      const [a, b] = point(u, v);
      g.seat(id, a, y + h, b, angle + yaw, true);
    },
    tea(u, h, v) {
      const [a, b] = point(u, v);
      g.action({
        id: "tea",
        kind: "tea",
        label: "Tea for two",
        x: a,
        y: y + h,
        z: b,
        w: 1.716,
        h: 0.744,
        d: 0.974,
        yaw,
      });
    },
  };
}
function floor(g) {
  box(g, materials().wood, 0, -0.041, 0, 10.16, 0.14, 7.16);
  box(g, ink, 0, 0.034, 0, 8, 0.018, 6);
  const mat = rushes();
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 3; j++) {
      const tile = place(g, 2 * i - 3, 0.045, 2 * j - 2, (((i + j) % 2) * PI) / 2);
      for (const s of sides) mesh(tile, new T.PlaneGeometry(1.991, 0.994), mat, 0, 0, s * 0.5).rotation.x = -PI / 2;
    }
  }
  for (const s of sides) {
    box(g, cedar, s * 4.015, 0.036, 0, 0.03, 0.018, 6.06);
    box(g, ink, 0, 0.036, s * 3.015, 8.06, 0.018, 0.03);
  }
}
function post(g, x, z) {
  box(g, red, x, 1.7, z, 0.215, 3.4, 0.215);
  box(g, ink, x, 0.17, z, 0.247, 0.28, 0.247);
  box(g, brass, x, 0.32, z, 0.245, 0.04, 0.245);
  box(g, ink, x, 3.12, z, 0.294, 0.18, 0.294);
  box(g, brass, x, 3.01, z, 0.255, 0.053, 0.255);
}
function screen(g, paper, x, z, w, yaw = 0) {
  const wall = place(g, x, 0, z, yaw);
  box(wall, red, 0, 0.3, 0, w, 0.59, 0.095);
  box(wall, ink, 0, 0.1, 0, w, 0.14, 0.135);
  box(wall, paper, 0, 1.925, 0, w, 2.68, 0.041);
  for (let i = 0; i < 11; i++) box(wall, i % 5 ? cedar : ink, 0, 0.56 + 0.267 * i, 0, w, i % 5 ? 0.031 : 0.086, 0.093);
  for (let i = -5; i <= 5; i++) box(wall, i ? red : ink, (w * i) / 12, 1.9, 0, i ? 0.032 : 0.072, 2.68, 0.083);
  for (const s of sides) box(wall, ink, 0.1 * s, 1.22, 0, 0.041, 0.24, 0.103);
}
function moon(g) {
  const opening = new T.Shape();
  opening.moveTo(-1.68, -1.67);
  opening.lineTo(1.68, -1.67);
  opening.lineTo(1.68, 1.67);
  opening.lineTo(-1.68, 1.67);
  opening.closePath();
  const hole = new T.Path();
  hole.absarc(0, 0, 1.16, 0, 2 * PI, true);
  opening.holes.push(hole);
  mesh(g, new T.ShapeGeometry(opening, 32), plaster, 0, 1.67, -3.5);
  mesh(g, new T.TorusGeometry(1.16, 0.086, 8, 64), ink, 0, 1.67, -3.5);
  mesh(g, new T.TorusGeometry(1.11, 0.017, 5, 64), brass, 0, 1.67, -3.434);
  for (let i = -2; i <= 2; i++) {
    const x = i * 0.36;
    box(g, red, x, 1.67, -3.51, 0.029, 2 * Math.sqrt(1.16 ** 2 - x * x), 0.04);
  }
  for (const h of [-0.81, 0.72, 0.8]) box(g, red, 0, 1.67 + h, -3.5, 2 * Math.sqrt(1.16 ** 2 - h * h), 0.039, 0.05);
  box(g, ink, 0, 0.23, -3.5, 3.36, 0.41, 0.16);
  box(g, cedar, 0, 0.465, -3.5, 3.36, 0.09, 0.25);
}
function walls(g, k) {
  const paper = new T.MeshLambertMaterial({ color: 0xffeac3, emissive: 0xffac4f, emissiveIntensity: 0.33 });
  moon(g);
  k.block(0, -3.5, 10.22, 0.29);
  k.block(-5, 0, 0.28, 7);
  for (const s of sides) {
    post(g, s * 5, 0);
    screen(g, paper, -5, s * 1.75, 3.5, PI / 2);
    screen(g, paper, s * 3.34, 3.5, 3.32);
    k.block(s * 3.34, 3.5, 3.54, 0.29);
    k.block(s * 2.16, 4.02, 0.48, 0.48, 3.35);
    box(g, plaster, s * 3.34, 1.69, -3.5, 3.32, 3.32, 0.129);
    box(g, ink, s * 3.34, 0.18, -3.5, 3.32, 0.31, 0.17);
    box(g, cedar, s * 3.34, 2.97, -3.5, 3.32, 0.09, 0.16);
    for (const x of [-5, -1.68, 1.68, 5]) post(g, x, s * 3.5);
  }
  // The waterfall side stays open above a knee rail.
  k.block(5, 0, 0.27, 7, 0.69);
  k.block(5, 0, 0.25, 0.25);
  for (const h of [0.14, 0.54, 0.64]) box(g, red, 5, h, 0, 0.115, 0.085, 7);
  for (let i = -8; i <= 8; i++) box(g, cedar, 5, 0.36, 0.392 * i, 0.056, 0.39, 0.062);
  return paper;
}
function curtains(g) {
  const side = noren(false);
  box(g, brass, 0, 3.51, 4.23, 3.74, 0.052, 0.052);
  for (let i = -1; i <= 1; i++) {
    const w = 1.058;
    const drape = new T.PlaneGeometry(w, 0.73, 36, 6);
    const p = drape.attributes.position;
    for (let j = 0; j < p.count; j++) {
      const x = p.getX(j),
        y = p.getY(j),
        phase = x * 18 + i,
        fold = sin(phase) * (0.053 - 0.061 * y);
      p.setXYZ(j, x + 0.015 * sin(y * 5 + i), y + 0.013 * cos(phase), fold - 0.08 * y);
    }
    drape.computeVertexNormals();
    mesh(g, drape, i ? side : noren(true), i * 1.092, 3.14, 4.25);
  }
}
function lanterns(g, k) {
  const paper = shade();
  for (const s of sides) {
    const x = s * 2.16;
    box(g, ink, x, 3.47, 3.91, 0.11, 0.11, 0.94);
    box(g, ink, x, 3.07, 4.02, 0.025, 0.76, 0.025);
    mesh(g, new T.SphereGeometry(1, 16, 12), paper, x, 2.25, 4.02).scale.set(0.287, 0.486, 0.287);
    for (const y of [1.81, 2.69]) {
      mesh(g, new T.CylinderGeometry(0.147, 0.147, 0.096, 12), ink, x, y, 4.02);
      mesh(g, new T.CylinderGeometry(0.149, 0.149, 0.016, 12), brass, x, y - 0.01, 4.02);
    }
    box(g, red, x, 1.657, 4.02, 0.039, 0.23, 0.039);
    k.pool(x, 4.01, 2.9, 0.044);
  }
}
export function teahouse(g, x, y, z, yaw = 0) {
  const k = site(g, x, y, z, yaw);
  const house = place(g.group, x, y, z, yaw),
    shell = place(house, 0, 0, 0);
  floor(shell);
  const paper = walls(shell, k);
  roof(shell);
  curtains(shell);
  lanterns(shell, k);
  batch(shell);
  const interior = place(house, 0, 0, 0);
  const tea = teaService(interior, k);
  const water = fountain(interior, k);
  return ({ time, night, rain, reduced, eye }) => {
    paper.emissiveIntensity = 0.27 + 0.57 * night + 0.17 * rain;
    interior.visible = Math.hypot(eye.x - x, eye.z - z) < 31;
    if (!interior.visible) return;
    tea(reduced ? 0 : time);
    water(reduced ? 0 : time);
  };
}
