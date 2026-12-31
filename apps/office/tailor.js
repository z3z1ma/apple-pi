import * as T from "./graphics.js";
import { place, mesh, beam, panel, box, materials } from "./architecture-kit.js";
import { batch } from "./batch.js";
import { deckY } from "./promenade-plan.js";
import { tailorCraft } from "./tailor-craft.js";
import { sign, crest } from "./tailor-print.js";

const x = -47.9,
  z = 24.55,
  yaw = Math.PI / 2;
const indigo = 0x223254,
  cream = 0xffe2ae,
  brass = 0xf0ab4d,
  rose = 0x612e2a,
  cedar = 0xae5a34;
const sides = [-1, 1];
function cabinet(g) {
  box(g, rose, 0, 0.05, 0, 3.28, 0.1, 1.21);
  box(g, rose, 0, 1.46, -0.55, 3.27, 2.87, 0.12);
  box(g, indigo, 0, 1.63, -0.481, 1.42, 1.48, 0.018);
  for (const side of sides) {
    const wall = place(g, side * 1.55, 0, 0);
    box(wall, cedar, 0, 1.43, 0, 0.14, 2.8, 1.128);
    box(wall, indigo, side * 0.071, 1.41, 0, 0.027, 2.47, 0.87);
    for (const end of sides) {
      box(wall, rose, 0, 1.434, end * 0.515, 0.181, 2.84, 0.178);
      box(wall, brass, 0, 1.507, end * 0.604, 0.027, 2.4, 0.011);
      for (const y of [0.21, 1, 2.34, 2.71]) box(wall, brass, 0, y, end * 0.515, 0.211, 0.051, 0.19);
    }
    for (const y of [0.144, 2.61]) box(wall, rose, 0, y, 0, 0.195, 0.112, 1.15);
    for (const y of [0.358, 2.392]) box(wall, brass, side * 0.094, y, 0, 0.013, 0.029, 0.87);
  }
}
function hood(g) {
  box(g, rose, 0, 2.913, 0, 3.51, 0.114, 1.335);
  const sections = [
    [3.37, -0.667],
    [3.376, 0.073],
    [3.341, 0.38],
    [3.26, 0.62],
    [3.139, 0.809],
    [3.01, 0.914],
  ];
  const n = 13,
    w = 3.575 / n;
  for (let i = 0; i < n; i++) {
    const x = (i - 6) * w,
      c = i % 2 ? cream : indigo;
    for (let j = 1; j < sections.length; j++) {
      const a = sections[j - 1],
        b = sections[j];
      panel(g, c, [x - w / 2, ...a], [x + w / 2, ...a], [x - w / 2, ...b], [x + w / 2, ...b]);
    }
    const lip = (t) => [x - w / 2 + w * t, 2.98 - 0.087 * Math.sin(Math.PI * t), 0.914];
    for (let j = 0; j < 6; j++) {
      const a = lip(j / 6),
        b = lip((j + 1) / 6);
      panel(g, c, [a[0], 3.012, 0.914], [b[0], 3.012, 0.914], a, b);
      beam(g, brass, a, b, 0.023);
    }
  }
  for (const s of sides) {
    const x = s * 1.7875;
    for (let j = 1; j < sections.length; j++) {
      const a = sections[j - 1],
        b = sections[j];
      panel(g, indigo, [x, ...a], [x, ...b], [x, 2.94, a[1]], [x, 2.94, b[1]]);
      beam(g, brass, [x, ...a], [x, ...b], 0.045);
    }
  }
  box(g, brass, 0, 3.36, -0.667, 3.64, 0.077, 0.077);
  box(g, indigo, 0, 3.14, -0.65, 3.57, 0.43, 0.05);
}
// The ferry sees the riverside face, not the shop window.
function riverPanel(g, roundel) {
  const back = place(g, 0, 1.716, -0.61, Math.PI);
  box(back, indigo, 0, 0, 0.013, 2.94, 1.82, 0.04);
  for (const s of sides) {
    box(back, brass, s * 1.427, 0, 0.037, 0.025, 1.748, 0.015);
    box(back, brass, 0, s * 0.866, 0.037, 2.86, 0.025, 0.015);
    box(back, brass, s * 1.057, 0, 0.041, 0.388, 0.388, 0.019).rotation.z = Math.PI / 4;
    box(back, indigo, s * 1.057, 0, 0.053, 0.283, 0.283, 0.019).rotation.z = Math.PI / 4;
    box(back, brass, s * 1.057, 0, 0.064, 0.139, 0.139, 0.019).rotation.z = Math.PI / 4;
    for (const end of sides) box(back, brass, s * 1.057, end * 0.566, 0.044, 0.019, 0.59, 0.019);
  }
  mesh(back, new T.CircleGeometry(0.818, 48), roundel, 0, 0, 0.045);
}
function lettering(g) {
  const enamel = (map) => new T.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0x999999 });
  box(g, indigo, 0, 2.633, 0.521, 3.4, 0.506, 0.149);
  const name = enamel(sign());
  mesh(g, new T.PlaneGeometry(2.88, 0.48), name, 0, 2.636, 0.603);
  for (const y of [2.391, 2.881]) box(g, brass, 0, y, 0.603, 3.442, 0.027, 0.048);
  const roundel = enamel(crest());
  for (const s of sides) {
    const plate = place(g, s * 1.644, 1.692, 0, s * yaw);
    mesh(plate, new T.CylinderGeometry(0.39, 0.39, 0.048, 36), brass, 0, 0, 0).rotation.x = yaw;
    mesh(plate, new T.CircleGeometry(0.369, 36), roundel, 0, 0, 0.03);
    for (const edge of sides) beam(plate, brass, [edge * 0.246, 0.291, 0.008], [edge * 0.246, 0.73, 0.008], 0.019);
    box(plate, brass, 0, 0.718, 0.012, 0.72, 0.038, 0.052);
    mesh(g, new T.SphereGeometry(0.092, 10, 7), materials().glow, s * 1.545, 2.624, 0.601);
  }
  riverPanel(g, roundel);
  return ({ night }) => {
    roundel.emissiveIntensity = name.emissiveIntensity = 1 + 1.02 * night;
  };
}
export function tailor(g) {
  // Close off the gap behind the stand, where the landing flares out.
  g.block(x - 0.37, z, 3.32, 1.96, yaw, deckY + 3.65);
  g.action({
    id: "tailor",
    kind: "wardrobe",
    label: "Open Wardrobe",
    x,
    y: deckY + 1.53,
    z,
    yaw,
    w: 3.32,
    h: 3.06,
    d: 1.24,
  });
  const shop = place(g.group, x, deckY, z, yaw);
  cabinet(shop);
  hood(shop);
  const lightSigns = lettering(shop);
  tailorCraft(shop);
  batch(shop);
  g.ao(x, z, 2.3, 4.9, deckY + 0.017);
  g.shine(x + 0.58, z, 3.35, deckY + 0.03);
  return lightSigns;
}
