import * as T from "./graphics.js";
import { coast, ground, planters, benches } from "./shore-plan.js";
const iron = 0x263c45,
  brass = 0xda9948;
const sides = [-1, 1];
function pine(g, x, y, z, size) {
  const bark = 0x684036,
    root = new T.Vector3(x, y, z),
    bend = new T.Vector3(x + 0.19, y + 2.95, z - 0.04);
  const knot = bend.clone().add(new T.Vector3(-0.62 * size, 1.44 * size, 0.31));
  g.branch(root, bend, 0.52, bark);
  g.branch(bend, knot, 0.43, bark);
  for (let j = 0; j < 8; j++) {
    const a = j * 2.4,
      r = size * (2.27 - j * 0.15),
      start = j < 3 ? bend : knot;
    const twig = start.clone().add(new T.Vector3(Math.cos(a) * r, size * (0.76 + 0.24 * j), Math.sin(a) * r));
    g.branch(start, twig, 0.23, bark);
    for (let i = 0; i < 12; i++) {
      const angle = i * 2.4,
        d = g.r() * 1.43 * size,
        px = twig.x + Math.cos(angle) * d,
        pz = twig.z + Math.sin(angle) * d;
      const tint = i % 3 === 0 ? 0x9bced0 : 0xc8f2be;
      g.green(px, twig.y - d * 0.34, pz, 2.07 * size, 1.54 * size, 1, tint, angle, 0.3 + g.r(), g.r() * 0.32 - 0.16);
    }
  }
}
function planter(g, x, z, size) {
  const y = ground(x, z);
  g.box(x, y - 0.12, z, 2.46, 0.91, 1.53, 0x626668);
  g.box(x, y + 0.316, z, 2.6, 0.16, 1.68, 0xc5b199);
  g.box(x, y + 0.4, z, 2.33, 0.05, 1.46, 0x704338);
  g.block(x, z, 2.61, 1.69, 0, y + 0.56);
  g.block(x, z, 0.56, 0.56, 0, y + 4.1);
  if (!y) g.ao(x, z, 5.4, 3.9);
  pine(g, x, y, z, size);
  for (let j = 0; j < 24; j++) {
    const u = x + (g.r() - 0.5) * 2.06,
      v = z + (g.r() - 0.5) * 1.25,
      angle = 2.4 * j;
    g.green(u, y + 0.56, v, 0.94, 0.79, 1, 0xe7ffdb, angle, 0.4);
    if (j % 3) g.flowers(u, y + 0.72, v, 0.66, 0.64, 1, 0xfffff2, angle);
    else g.pink(u, y + 0.77, v, 0.53, 0.45, 1, 0xffafcc, angle, 0.38);
  }
}
function bench(g, x, z) {
  g.block(x, z, 2.46, 0.66, 0, 0.51);
  g.ao(x, z, 4.1, 2.1);
  for (const side of sides) {
    g.seat(`sea${x}_${side}`, x + side * 0.57, 0.46, z, Math.PI);
    g.box(x + 0.88 * side, 0.204, z, 0.2, 0.41, 0.61, iron);
    g.box(x + 0.88 * side, 0.1, z, 0.32, 0.095, 0.64, brass);
  }
  for (let i = -2; i <= 2; i++) g.box(x, 0.417, z + 0.129 * i, 2.48, 0.089, 0.12, i % 2 ? 0xc5834c : 0xa46441);
}
function lamp(g, x, z) {
  g.block(x, z, 0.39, 0.39, 0, 3.76);
  g.shine(x, z, 5.7);
  g.ao(x, z, 1.67, 1.5);
  g.box(x, 0.3, z, 0.34, 0.59, 0.34, iron);
  g.box(x, 1.84, z, 0.139, 2.84, 0.139, iron);
  for (const y of [0.56, 2.84, 3.64]) g.box(x, y, z, 0.25, 0.11, 0.25, brass);
  g.glow(x, 3.25, z, 0.45, 0.58, 0.45);
  for (const a of sides) for (const b of sides) g.box(x + a * 0.211, 3.26, z + b * 0.211, 0.055, 0.62, 0.055, iron);
  g.box(x, 3.57, z, 0.69, 0.081, 0.69, iron);
  g.box(x, 2.92, z, 0.52, 0.099, 0.52, iron);
  g.facet(x, 3.736, z, 0.19, 0.276, 0.19, brass);
}
export function strand(g) {
  for (const [x, z, s] of planters) planter(g, x, z, s);
  for (const x of benches) bench(g, x, coast(x) - 5.41);
  for (const x of [-40, -29.55, -18, -7, 3.11, 16.45, 24.65, 33.5, 38.4, 45.66, 50.1, 56.3])
    lamp(g, x, coast(x) - 4.73);
}
