import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
import { altitude, walks } from "./highland.js";

const tau = 2 * Math.PI;
const trail = walks.flat();
export function offTrail(x, z, clearance) {
  return !trail.some(([u, , v]) => (x - u) ** 2 + (z - v) ** 2 < clearance * clearance);
}
// Keep the water, tea court and observatory approaches free, including
// canopy spread. Preserve a clear shaft of daylight above the basin.
function reserve(x, z, r) {
  if (Math.abs(x) < 11 + r && z < -61 + r && z > -81 - r) return true;
  if (Math.abs(x + 24) < 8.9 + r && Math.abs(z + 86.5) < 7.6 + r) return true;
  return Math.abs(x - 24) < 8 + r && Math.abs(z + 108) < 8 + r;
}
function paintCedar(c, r) {
  const colors = ["#153d44", "#2e5651", "#29675b", "#397960", "#6d9a64", "#acbc70"];
  for (let i = 0; i < 41; i++) {
    const t = (i + 1) / 41;
    const length = 16 + 89 * (1 - t) ** 0.74;
    for (const side of [-1, 1]) {
      const a = length * side * (0.53 + 0.47 * r());
      const h = 232 - 215 * t;
      c.fillStyle = colors[Math.floor(4 * t + 1.8 * r())];
      c.beginPath();
      c.moveTo(128, h - 18);
      c.lineTo(128 + a, h + 6);
      c.lineTo(128, h + 6);
      c.fill();
      for (let k = 0; k < 18; k++) {
        const s = k / 18,
          x = 128 + s * a,
          y = h + 7 * s - 4;
        c.fillStyle = colors[Math.floor(t * 3 + 2.95 * r())];
        c.beginPath();
        c.ellipse(x, y, 2 + r() * 11, 1 + r() * 5, (0.7 - r()) * side, 0, 7);
        c.fill();
      }
    }
  }
}
function painted(g, draw, shadow) {
  const map = paint(256, 256, draw);
  map.wrapS = map.wrapT = T.ClampToEdgeWrapping;
  const material = new T.MeshLambertMaterial({
    side: T.DoubleSide,
    alphaTest: 0.42,
    map,
    emissiveMap: map,
    emissive: 0x31393d,
  });
  return g.form(new T.PlaneGeometry(), material, shadow, false);
}
function cedar(g, x, z, h, near) {
  const y = altitude(x, z),
    yaw = g.r() * tau;
  const color = new T.Color().setHSL(0.23 + g.r() * 0.12, 0.18, 0.72 + g.r() * 0.25);
  const w = h * (0.35 + g.r() * 0.28);
  const base = new T.Vector3(x, y - 1, z);
  const crown = new T.Vector3(x, y + h * 0.74, z);
  g.branch(base, crown, 0.12 + h * 0.039, 0x726460);
  for (let i = 0; i < (near ? 4 : 2); i++) {
    g.cedar(x, y + h * 0.61, z, w, h * 0.84, 1, color, yaw + i * 1.51, 0, 0);
  }
  if (near) g.block(x, z, 0.18 + h * 0.044, 0.18 + h * 0.044, 0, crown.y);
}
function pine(g, x, z, h, leaves) {
  const y = altitude(x, z),
    angle = g.r() * tau;
  const base = new T.Vector3(x, y - 0.44, z);
  const shoulder = new T.Vector3(x + Math.sin(angle) * 0.45, y + h * 0.38, z + Math.cos(angle) * 0.45);
  const up = shoulder.clone().add(new T.Vector3(-0.4, h * 0.3, 0.18));
  g.branch(base, shoulder, h * 0.092, 0x775459);
  g.branch(shoulder, up, h * 0.055, 0x785754);
  const spread = h < 5 ? 1.94 : 1.18;
  g.block(x, z, spread, spread, 0, up.y);
  for (let i = 0; i < 7; i++) {
    const a = angle + i * 2.4;
    const root = i < 3 ? shoulder : up;
    const length = h * (0.4 - 0.047 * i);
    const end = new T.Vector3(x + Math.cos(a) * length, y + h * (0.55 + 0.065 * i), z + Math.sin(a) * length);
    const elbow = end.clone().lerp(root, 0.4);
    elbow.y -= h * 0.06;
    g.branch(root, elbow, h * 0.043, 0x795759);
    g.branch(elbow, end, h * 0.026, 0x825e57);
    for (let j = 0; j < 7; j++) {
      const spin = j * 2.4,
        dx = Math.cos(spin) * 0.1 * h,
        dz = Math.sin(spin) * 0.097 * h;
      leaves(
        end.x + dx,
        end.y + j * h * 0.013,
        end.z + dz,
        h * (0.33 + 0.11 * g.r()),
        h * 0.235,
        1,
        0xffffff,
        a + spin,
        g.r() * 0.75 - 0.86,
        g.r() * 0.51 - 0.25,
      );
    }
  }
}
function woodland(g) {
  // A high, wild skirt of columnar cedars reads as a silhouette from the
  // campus. Thin it to wind-pruned specimens at the top of the ridge.
  for (let i = 0; i < 490; i++) {
    const x = g.r() * 88 - 42,
      z = -41 - g.r() * 87;
    const h = 5 + g.r() * 11;
    if (reserve(x, z, 2) || !offTrail(x, z, 3.6)) continue;
    if (z < -85 && altitude(x, z) + h > 29) continue;
    if (Math.abs(x) < 7 && z > -61) continue;
    const near = !offTrail(x, z, 7);
    cedar(g, x, z, near ? h * 0.8 : h, near);
  }
}
function bamboo(g, x, z, s) {
  const y = altitude(x, z);
  g.block(x, z, 1.15, 1.08, 0, y + 4);
  for (let k = 0; k < 9; k++) {
    const a = k * 2.4,
      dx = Math.cos(a) * 0.47,
      dz = Math.sin(a) * 0.48,
      h = (4.5 + g.r() * 4) * s;
    const foot = new T.Vector3(x + dx, y - 0.69, z + dz),
      tip = new T.Vector3(x + dx * 1.75, y + h, z + dz * 1.75);
    g.stem(foot, tip, 0.102, k % 2 ? 0x8ea950 : 0x728648);
    for (let j = 1; j < 7; j++) {
      const p = foot.clone().lerp(tip, j / 7);
      g.stem(p, p.clone().add(new T.Vector3(0, 0.027, 0)), 0.131 - 0.005 * j, 0x556641);
      if (j >= 4) g.green(p.x, p.y, p.z, 1.45, 0.49, 1, 0x9bc785, a + j, 0.7);
    }
  }
}
function ferns(c, r) {
  for (let j = 0; j < 11; j++) {
    const dx = (j - 5) * 19,
      top = 26 + r() * 58 + Math.abs(dx) * 0.81;
    for (let i = 0; i < 27; i++) {
      const s = i / 27,
        x = 128 + dx * s,
        y = 255 - (255 - top) * s * (2 - s);
      c.fillStyle = ["#285846", "#55844c", "#7ead54", "#b4cb62"][Math.floor(s * 2.8 + r())];
      const length = 19 * Math.sin(s * Math.PI) + 5;
      c.beginPath();
      c.ellipse(x, y, length, 2.5, (i % 2 ? 1 : -1) * 0.65 + dx / 146, 0, 7);
      c.fill();
    }
  }
}
function outcrop(g, x, z, s) {
  const h = altitude(x, z);
  const yaw = g.r() * tau;
  const face = g.r() > 0.5 ? 0x74746c : 0x686661;
  g.facet(x, h - 0.12 * s, z, s * 1.6, s * 1.44, s, face, yaw, 0.24, 0.11);
  g.facet(x, h + 0.22 * s, z, s * 1.36, s * 0.78, s * 0.84, 0x617642, yaw, 0.24, 0.11);
  if (s > 1.1) g.block(x, z, s * 1.25, s * 0.92, yaw, h + 0.53 * s);
}
function verge(g, x, z, k) {
  const yaw = k * 2.4,
    y = altitude(x, z),
    h = 0.32 + g.r() * 0.52;
  g.fern(x, y + h * 0.37, z, h * 1.48, h, 1, 0xffffff, yaw);
  g.grass(x, y + h * 0.23, z, h * 1.1, h * 0.57, 1, 0xc6d897, yaw + 1.15);
  if (k % 7 === 1) g.flowers(x, y + h * 0.34, z, 0.57, h * 0.82, 1, k % 3 ? 0xf5daa3 : 0xfab0f5, yaw);
  if (k % 11 === 3) g.green(x, y + h * 0.25, z, 1.38, h * 1.41, 1, 0xaac386, yaw, -0.64);
}
function lining(g, route) {
  for (let i = 1; i < route.length - 1; i++) {
    const [x, , z] = route[i];
    const [u, , v] = route[i - 1];
    const yaw = Math.atan2(z - v, x - u);
    for (const d of [-1, 1]) {
      const s = 1.61 + g.r() * 1.64;
      const dx = x + d * Math.sin(yaw) * s,
        dz = z - d * Math.cos(yaw) * s;
      if (reserve(dx, dz, 0.25) || dz > -39 || !offTrail(dx, dz, 1.54)) continue;
      verge(g, dx, dz, i);
      if (i % 3 === 0) verge(g, dx + 0.16, dz + 0.16, i + 1);
      if (i % 4 === 0) outcrop(g, dx, dz, 0.22 + g.r() * 0.49);
      if (i % 7 === 0 && offTrail(dx, dz, 2.72)) outcrop(g, dx, dz, 1.26 + g.r() * 0.43);
    }
  }
}
// Bands of alpine wildflowers pick out the folds of the high pass.
function meadow(g) {
  const palette = [0xffc08d, 0xffe39c, 0xfffdea, 0xeea6f7, 0xb7b4ff];
  for (let k = 0; k < 145; k++) {
    const u = -14 + g.r() * 34,
      v = -94 - g.r() * 22;
    if (reserve(u, v, 1.7) || !offTrail(u, v, 3.66)) continue;
    const tint = palette[k % palette.length];
    for (let i = 0; i < 13; i++) {
      const a = i * 2.4,
        x = u + Math.sin(a) * g.r() * 1.57,
        z = v + Math.cos(a) * g.r();
      const y = altitude(x, z),
        h = 0.36 + g.r() * 0.57;
      g.grass(x, y + h * 0.22, z, 1.12, h * 0.69, 1, 0xffe4ad, a);
      g.flowers(x, y + h * 0.39, z, 0.92, h, 1, tint, a + 1.06);
    }
  }
}
function teaGarden(g) {
  pine(g, -30.96, -80.7, 4.75, g.red);
  pine(g, -19.5, -80.85, 4.11, g.red);
  pine(g, -14.64, -84, 5.8, g.green);
  pine(g, -33.1, -92.9, 7.1, g.green);
  for (let i = 0; i < 55; i++) {
    const z = -79.7 - g.r() * 1.24,
      x = -31 + g.r() * 13;
    if (Math.abs(x + 24) < 2.7) continue;
    verge(g, x, z, i);
  }
}
export function forest(nursery) {
  // Hold the planted clearances fixed across changes to the rest of the campus.
  let seed = 1011839901;
  const g = { ...nursery, r: () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296 };
  g.cedar = painted(g, (c) => paintCedar(c, g.r), true);
  g.fern = painted(g, (c) => ferns(c, g.r), false);
  woodland(g);
  for (const [x, z, s] of [
    [-7.7, -42, 6.4],
    [5.7, -45, 5.7],
    [8.8, -54, 5.1],
    [-13.85, -55, 6.1],
    [20, -61, 5.4],
    [23, -79, 4.5],
    [-31, -65, 6.4],
    [-20, -98, 7.2],
  ])
    pine(g, x, z, s, g.red);
  for (const [x, z, s] of [
    [-7.8, -53.2, 6.9],
    [-34, -75, 7.1],
    [31, -80, 5.6],
    [-4, -95, 5.4],
    [11.7, -85, 5.7],
  ])
    pine(g, x, z, s, g.green);
  bamboo(g, -10.3, -47, 1.1);
  bamboo(g, -9.3, -50, 0.87);
  bamboo(g, 1.63, -48, 0.86);
  bamboo(g, -35, -77, 1);
  bamboo(g, -34, -82, 1.17);
  teaGarden(g);
  for (const route of walks) lining(g, route);
  // A miniature garden framed by the moon window.
  pine(g, -24.65, -93, 3.37, g.red);
  bamboo(g, -22.85, -93.24, 0.81);
  bamboo(g, -26.5, -93.4, 0.9);
  outcrop(g, -23.72, -92.45, 1.55);
  for (let i = 0; i < 56; i++) verge(g, -26.7 + g.r() * 5.4, -91.96 - g.r() * 1.88, i);
  meadow(g);
}
