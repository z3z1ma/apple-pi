import * as T from "./graphics.js";
import { beam, box, mesh, panel } from "./architecture-kit.js";

const { PI, cos, abs } = Math;
const tile = 0x3d4a60,
  ebon = 0x302438,
  lip = 0x596980,
  bronze = 0xd49a55,
  cedar = 0x91472f;
const half = 6.2,
  run = 4.7,
  bays = 44,
  steps = 7;
// A shallow kick near each corner, much less at the ridge. The same profile
// drives the tile field, verge boards, exposed rafters and gable infill.
function height(x, t) {
  return 3.62 + 2.42 * (1 - t) ** 1.55 + 0.57 * (abs(x) / half) ** 8 * (0.36 + 0.64 * t);
}
function slope(g, side) {
  const grid = new T.PlaneGeometry(1, 1, bays * 4, steps);
  const p = grid.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) * half * 2,
      t = 0.5 - p.getY(i);
    const crown = 0.041 * (1 + cos(PI * (i % (bays * 4 + 1)) * 0.5));
    p.setXYZ(i, x, height(x, t) + crown, t * run * side);
  }
  grid.computeVertexNormals();
  mesh(g, grid, tile, 0, 0, 0);
  for (let i = 0; i < bays; i++) {
    const x = half * ((2 * i) / bays - 1),
      end = half * ((2 * (i + 1)) / bays - 1);
    const a = [x, height(x, 1) - 0.066, run * side],
      b = [end, height(end, 1) - 0.066, run * side];
    beam(g, ebon, a, b, 0.14, 0.2);
    beam(g, bronze, [x, a[1] - 0.092, a[2]], [end, b[1] - 0.092, b[2]], 0.15, 0.024);
    mesh(g, new T.CircleGeometry(0.09, 10), lip, x, a[1] + 0.082, side * (run + 0.077));
  }
}
function rafter(g, x, side, verge) {
  const w = verge ? 0.21 : 0.12;
  for (let j = 0; j < steps; j++) {
    const a = j / steps,
      b = (j + 1) / steps;
    const y = height(x, a),
      v = height(x, b),
      z = run * a * side,
      q = run * b * side;
    const drop = verge ? 0.06 : 0.126;
    // Only the outer pair is exposed along its full length.
    if (verge || j >= 4) beam(g, verge ? tile : cedar, [x, y - drop, z], [x, v - drop, q], w, 0.17);
    if (verge) {
      beam(g, bronze, [x, y - 0.135, z], [x, v - 0.135, q], 0.226, 0.037);
      const wall = Math.sign(x) * 4.99,
        stop = Math.min(b, 3.51 / run),
        end = stop * run * side;
      if (a < stop)
        panel(
          g,
          0x87432c,
          [wall, 3.4, z],
          [wall, 3.4, end],
          [wall, height(wall, a) + 0.017, z],
          [wall, height(wall, stop) + 0.017, end],
        );
    }
  }
}
function ridge(g) {
  for (let i = -12; i < 12; i++) {
    const x = (half * i) / 12,
      x1 = (half * (i + 1)) / 12;
    const a = height(x, 0),
      b = height(x1, 0);
    beam(g, ebon, [x, a + 0.12, 0], [x1, b + 0.12, 0], 0.48, 0.29);
    beam(g, lip, [x, a + 0.25, 0], [x1, b + 0.25, 0], 0.5, 0.08);
    beam(g, bronze, [x, a + 0.19, 0], [x1, b + 0.19, 0], 0.505, 0.03);
  }
  for (const s of [-1, 1]) {
    const x = s * half,
      y = height(x, 0);
    mesh(g, new T.CylinderGeometry(0.29, 0.29, 0.24, 12), tile, x, y + 0.24, 0).rotation.z = PI / 2;
    mesh(g, new T.TorusGeometry(0.17, 0.031, 5, 16), bronze, x + 0.125 * s, y + 0.24, 0).rotation.y = PI / 2;
    beam(g, tile, [x - 0.49 * s, y + 0.29, 0], [x + 0.17 * s, y + 0.7, 0], 0.145, 0.26);
  }
}
export function roof(g) {
  ridge(g);
  for (const s of [-1, 1]) {
    slope(g, s);
    for (let i = -10; i <= 10; i++) rafter(g, (i * half) / 10, s, abs(i) === 10);
    box(g, ebon, 0, 3.42, s * 3.52, 11.66, 0.23, 0.27);
    box(g, bronze, 0, 3.37, s * 3.52, 11.68, 0.038, 0.28);
    box(g, cedar, 0, 3.7, s * 3.49, 11.42, 0.36, 0.22);
    for (const x of [-5, -1.68, 1.68, 5]) {
      box(g, ebon, x, 3.39, s * 3.69, 0.36, 0.27, 1.37);
      box(g, cedar, x, 3.19, s * 3.62, 0.32, 0.15, 0.95);
      box(g, bronze, x, 3.39, s * 4.39, 0.25, 0.16, 0.034);
      beam(g, cedar, [x, 2.88, s * 3.53], [x, 3.19, s * 4.01], 0.19, 0.19);
    }
  }
  // The ceiling sits on transverse tie beams with a dark coved perimeter.
  box(g, 0xab6641, 0, 3.48, 0, 10.09, 0.11, 7.08);
  for (let j = -4; j <= 4; j++) box(g, ebon, j * 1.25, 3.35, 0, 0.13, 0.2, 7.1);
  for (let j = -3; j <= 3; j++) box(g, 0x6c392a, 0, 3.39, j, 10, 0.12, 0.1);
}
