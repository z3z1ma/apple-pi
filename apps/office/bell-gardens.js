import { assembly, facade, sides, pi, tau, bronze, pearl, gold, verdigris } from "./voyage-port-kit.js";
import { carillon } from "./bell-carillon.js";
import { flora } from "./bell-garden-flora.js";
import { festa } from "./bell-garden-festa.js";

const clay = 0xd85736,
  honey = 0xf39558,
  teal = 0x105562,
  soil = 0x3d392f;
function bench(g, block, x, z, yaw) {
  const plank = facade(g, yaw, x, z);
  const across = yaw % pi === 0;
  block(x, z, across ? 1.93 : 0.71, across ? 0.71 : 1.93);
  for (const s of sides) {
    const u = 0.78 * s;
    plank(u, 0.094, 0, 0.27, 0.18, 0.62, teal);
    plank(u, 0.288, 0, 0.152, 0.298, 0.497, pearl);
    plank(u, 0.412, 0, 0.246, 0.078, 0.62, teal);
    plank(u, 0.693, -0.275, 0.093, 0.74, 0.088, teal);
    plank(u, 1.091, -0.275, 0.118, 0.09, 0.118, gold, pi / 4);
    for (const d of sides) plank(u, 0.546, d * 0.218, 0.071, 0.268, 0.075, teal);
    plank(u, 0.682, 0, 0.14, 0.064, 0.576, honey);
  }
  for (let i = -2; i <= 2; i++) plank(0, 0.47, i * 0.118, 1.89, 0.06, 0.11, i % 2 ? honey : bronze);
  for (let i = 0; i < 3; i++) plank(0, 0.661 + i * 0.139, -0.286, 1.88, 0.113, 0.051, i % 2 ? honey : bronze);
  plank(0, 0.317, 0, 1.58, 0.093, 0.106, teal);
}
function songpost(g, block) {
  const x = 2.4,
    z = -2.1;
  block(x, z, 0.46, 0.46);
  g.round(x, 0.67, z, 0.16, 1.2, 0.16, teal);
  for (const [y, w, h, c] of [
    [0.08, 0.451, 0.16, pearl],
    [0.178, 0.358, 0.062, clay],
    [0.313, 0.261, 0.221, teal],
    [0.471, 0.21, 0.071, gold],
    [1.11, 0.235, 0.11, gold],
    [1.176, 0.29, 0.083, teal],
    [1.244, 0.353, 0.072, pearl],
  ])
    g.round(x, y, z, w, h, w, c);
  g.facet(x, 0.86, z, 0.38, 0.465, 0.378, verdigris);
  g.facet(x, 0.903, z, 0.327, 0.33, 0.327, gold);
}
// Mirrors about the promenade; the butterflies ride these same plantings.
/** @type {[number, number, number, number, boolean][]} */
export const flowerbeds = [
  [2.38, -9.47, 1.03, 2.1, true],
  [6.605, -10, 1.05, 1.24, false],
  [2.4, -6.41, 0.986, 1.39, false],
  [2.4, -3.03, 0.945, 0.896, true],
  [2.58, -0.37, 1.11, 1.49, false],
  [2.35, 16.04, 1.739, 1.03, true],
];
function jardinieres(g, plants, block) {
  function citrus(x, z) {
    block(x, z, 1.49, 1.49);
    for (const [y, w, h, c] of [
      [0.06, 1.31, 0.12, clay],
      [0.157, 1.21, 0.091, honey],
      [0.253, 1.32, 0.141, teal],
      [0.352, 1.51, 0.099, pearl],
      [0.404, 1.337, 0.033, soil],
    ])
      g.round(x, y, z, w, h, w, c);
    for (let i = 0; i < 6; i++)
      plants.flowers(x + 0.47 * Math.sin((tau * i) / 6), z + 0.47 * Math.cos((tau * i) / 6), i % 3);
    plants.tree(x, z);
  }
  function bed(x, z, w, d, blue) {
    block(x, z, w, d);
    for (const [y, h, pad, c] of [
      [0.071, 0.133, -0.064, clay],
      [0.198, 0.154, -0.118, teal],
      [0.283, 0.048, -0.084, gold],
      [0.338, 0.075, 0, pearl],
      [0.375, 0.025, -0.142, soil],
    ])
      g.box(x, y, z, w + pad, h, d + pad, c);
    const nx = Math.ceil(w / 0.56),
      nz = Math.ceil(d / 0.56);
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < nz; j++) plants.flowers(x + w * ((i + 0.5) / nx - 0.5), z + d * ((j + 0.5) / nz - 0.5), blue);
  }
  for (const s of sides) {
    citrus(3.46 * s, -11.03);
    citrus(8 * s, -10);
    citrus(16.02 * s, 0);
    for (const [x, z, w, d, blue] of flowerbeds) bed(s * x, z, w, d, blue);
    bench(g, block, s * 2.4, -4.5, (-s * pi) / 2);
    bench(g, block, s * 16.02, 2.86, (-s * pi) / 2);
  }
  bench(g, block, 0, 16.48, pi);
  songpost(g, block);
}
export function gardens(kit) {
  const { group, block } = kit,
    g = assembly(),
    plants = flora(group, g);
  const play = carillon(g, kit),
    light = festa(g, group);
  jardinieres(g, plants, block);
  plants.plant();
  const structure = g.mount(group);
  structure.castShadow = structure.receiveShadow = true;
  return (frame) => light(frame, play(frame));
}
