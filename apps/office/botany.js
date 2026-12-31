import * as T from "./graphics.js";
import { leaves } from "./botany-paint.js";
import { plants, point, raceme, vine } from "./botany-forms.js";
import { pool } from "./botany-pool.js";
import { flight } from "./botany-flight.js";
export { specimen } from "./botany-forms.js";
const brass = 0xcfa057,
  iron = 0x274e4b,
  soil = 0x493135,
  pi = Math.PI;
const sides = [-1, 1];
function boxwork(g, { x, y, z, w, d, yaw }) {
  g.block(x, z, w, d, yaw, y + 1.3);
  g.ao(x, z, w * 1.88, d * 1.88, y + 0.015);
  for (const [h, e, t, c] of [
    [0.052, 0.027, 0.104, iron],
    [0.134, 0.064, 0.065, brass],
    [0.292, 0.11, 0.275, iron],
    [0.446, 0.031, 0.053, brass],
    [0.51, 0, 0.11, 0xffdfb2],
    [0.564, 0.17, 0.023, soil],
  ]) {
    g.box(x, y + h, z, w - e * 2, t, d - e * 2, c, yaw);
  }
  for (let j = 0; j < 4; j++) {
    const a = yaw + (j * pi) / 2;
    for (let i = -6; i <= 6; i++) {
      const p = point(point({ x, y, z }, a, d / 2 - 0.099, 0.295), a + pi / 2, i * 0.2, 0);
      g.box(p.x, p.y, p.z, 0.082, 0.248, 0.036, 0x397566, a);
      if (i % 3 === 0) g.box(p.x, p.y, p.z, 0.106, 0.106, 0.048, brass, a, 0, pi / 4);
    }
  }
}
function trellis(g, f, p, a) {
  const join = (x, y) => point(p, a + pi / 2, x, y);
  for (let j = -3; j <= 3; j++) g.stem(join(j * 0.35, 0), join(j * 0.35, 2.932), 0.044, iron);
  for (let i = 0; i < 8; i++) {
    const h = 0.385 * i + 0.168;
    g.stem(join(-1.124, h), join(1.124, h), 0.036, brass);
  }
  for (const s of sides) {
    vine(f, join(0.774 * s, 0), 2.956, a + s * 0.21);
    const q = join(s * 1.05, 2.928);
    f.bud(q.x, q.y, q.z, 0.108, 0.16, 0.108, brass);
  }
}
function bed(g, f, site) {
  const { x, y, z, yaw } = site;
  boxwork(g, site);
  const root = new T.Vector3(x, y + 0.568, z);
  const edge = (u, v) => point(point(root, yaw, v, 0), yaw + pi / 2, u, 0);
  const tall = z > 0 === x > 55;
  if (tall) {
    trellis(g, f, edge(0, -1.018), yaw);
    plants.bird(f, edge(-0.54, -0.09), 2.39, yaw);
    plants.monstera(f, edge(0.57, 0.05), 1.77, yaw);
  } else {
    plants.monstera(f, edge(0, -0.287), 3.19, yaw);
    plants.bird(f, edge(0.543, 0.17), 1.96, yaw);
    plants.fern(f, edge(-0.688, 0.22), 1.534, yaw);
  }
  for (let j = -1; j <= 1; j++) {
    const p = edge(0.849 * j, 0.923);
    if (j === 0) plants.fern(f, p, 0.838, yaw);
    else plants.anthurium(f, p, 1.065 + g.r() * 0.43, yaw);
  }
  for (let i = 0; i < 38; i++) {
    const p = edge((g.r() - 0.5) * 2.559, (g.r() - 0.5) * 2.55);
    const s = 0.157 + g.r() * 0.35;
    f.bud(p.x, p.y, p.z, s, 0.134, s, 0x638140);
    f.fern(p.x, p.y, p.z, s * 0.84, s, s, [0x8dc643, 0xb4d44f, 0x529658][i % 3], g.r() * 6.28, 0.825);
  }
}
function hanging(g, f, { x, y, z, w, d, yaw, h }) {
  const anchor = new T.Vector3(x, y, z);
  const root = point(anchor, 0, 0, -0.551);
  g.stem(root, anchor, 0.061, brass);
  for (let i = 0; i < 13; i++) {
    const b = (i * 2 * pi) / 13 + yaw;
    const p = point(root, b, 0.31 * Math.min(w, d), -0.124 * g.r());
    g.stem(root, p, 0.059, iron);
    if (i % 3 === 0) g.stem(p, anchor, 0.019, brass);
    raceme(f, p, (h - 0.744) * (0.52 + 0.48 * g.r()), b);
    for (let j = 0; j < 5; j++) {
      const t = (j + 1) / 6;
      const leaf = p.clone().lerp(root, t);
      f.lance(
        leaf.x,
        leaf.y,
        leaf.z,
        0.459,
        0.492,
        0.38,
        [0x3b9466, 0x267959, 0x8ab847, 0x93bc5b, 0x46754c][j],
        b + 0.61 * Math.sin(i + j * 3),
        0.919 + 0.81 * g.r(),
      );
    }
  }
}
export function botany(g, sites) {
  const lamps = [];
  const f = leaves((geo, m) => {
      const finish = m.clone();
      lamps.push(finish);
      return g.form(geo, finish);
    }),
    meadow = [];
  let water;
  for (const site of sites) {
    if (site.type === "wisteria") hanging(g, f, site);
    else {
      meadow.push(site);
      if (site.type === "bed") bed(g, f, site);
      else water = pool(g, f, site);
    }
  }
  const fly = flight(g.group, meadow);
  return (frame) => {
    fly(frame);
    water?.(frame);
    // Warm lamps in the canopy, only on the light-catching leaf faces.
    const n = frame.night * frame.night;
    for (const m of lamps) m.color.setRGB(1.24 + 3.4 * n, 1.16 + 1.76 * n, 1.12 + 1.04 * n);
  };
}
