import * as T from "./graphics.js";
import { origin, blocks } from "./bell-plan.js";
import { village } from "./bell-village.js";
import { gardens } from "./bell-gardens.js";
import { animals } from "./bell-animals.js";
import { paving } from "./bell-paving.js";
import { assembly, facade, tau, pi, sides, gold, pearl, bronze, fire } from "./voyage-port-kit.js";

const iron = 0x124356,
  patina = 0x208281,
  limestone = 0xffda9c;
const bays = 48,
  rim = 17.4;

// Four diamond-shaped leaves between each pair of piers. The top rail
// stays low enough to see the shoals and the passing boats beyond it.
function railing(g, yaw, lamp) {
  const box = facade(g, yaw, Math.sin(yaw) * rim, Math.cos(yaw) * rim);
  const width = (tau * rim) / bays;
  box(0, 0.07, 0, width + 0.06, 0.16, 0.47, limestone);
  box(0, 0.175, 0, width + 0.06, 0.069, 0.49, pearl);
  box(0, 0.285, 0, width, 0.044, 0.053, patina);
  box(0, 0.87, 0, width, 0.044, 0.053, iron);
  box(0, 0.947, 0, width + 0.035, 0.067, 0.092, bronze);
  box(0, 0.992, 0, width + 0.035, 0.031, 0.095, gold);
  for (let i = -1.5; i <= 1.5; i++) {
    const u = 0.542 * i;
    box(u, 0.562, 0, 0.034, 0.754, 0.034, iron);
    box(u, 0.83, 0, 0.064, 0.065, 0.058, gold);
    box(u, 0.58, 0, 0.11, 0.11, 0.054, patina, pi / 4);
    for (const s of sides) {
      box(u + 0.129 * s, 0.717, 0, 0.03, 0.385, 0.029, iron, 0.764 * s);
      box(u + 0.129 * s, 0.443, 0, 0.03, 0.385, 0.029, iron, -0.764 * s);
    }
  }
  const a = yaw + pi / bays;
  const x = Math.sin(a) * rim,
    z = Math.cos(a) * rim;
  const pier = facade(g, a, x, z);
  pier(0, 0.524, 0, 0.244, 1.05, 0.264, limestone);
  pier(0, 0.278, 0, 0.301, 0.14, 0.32, pearl);
  pier(0, 0.606, -0.14, 0.117, 0.117, 0.043, patina, pi / 4);
  pier(0, 0.962, 0, 0.294, 0.062, 0.318, bronze);
  pier(0, 1.037, 0, 0.347, 0.09, 0.365, pearl);
  pier(0, 1.124, 0, 0.181, 0.08, 0.189, patina);
  if (lamp) {
    lamp.push([x, z]);
    pier(0, 1.223, 0, 0.101, 0.18, 0.101, iron);
    pier(0, 1.318, 0, 0.278, 0.052, 0.278, gold);
    pier(0, 1.482, 0, 0.206, 0.29, 0.206, fire);
    for (const u of sides) for (const v of sides) pier(u * 0.106, 1.482, v * 0.106, 0.021, 0.31, 0.021, iron);
    pier(0, 1.628, 0, 0.285, 0.049, 0.285, patina);
    g.facet(x, 1.669, z, 0.36, 0.16, 0.36, iron, a);
    g.facet(x, 1.784, z, 0.111, 0.151, 0.111, gold, a);
  } else g.facet(x, 1.208, z, 0.21, 0.264, 0.21, gold, a);
}
function shore(group) {
  const lamps = [];
  const g = assembly();
  const lip = g.form(new T.CylinderGeometry(0.5, 0.5, 1, 96, 1, true));
  lip(0, -3.88, 0, 34.8, 7.75, 34.8, 0xbb8160);
  const rock = g.form(new T.IcosahedronGeometry(0.5));
  for (let i = 0; i < bays; i++) {
    const a = (i * tau) / bays;
    railing(g, a, i % 4 === 0 ? lamps : null);
    const x = Math.sin(a),
      z = Math.cos(a);
    const h = Math.sin(39 * a) + 1;
    rock(x * 17.55, -4.72, z * 17.55, 5, 7 + h, 3.7, 0x996764, a, 0.22);
    rock(x * 19.25, -5.31, z * 19.25, 4.5, 3.7 + h, 4.3, i % 2 ? 0xbd8171 : 0xc69473, a, 0.28);
    rock(x * 21, -6.73, z * 21, 3.27, 1.76, 3.1, 0x704c51, a, 0.36);
    g.facet(x * 18.3, -1.33, z * 18.3, 3.82, 1.53, 2.61, i % 2 ? 0x78894b : 0x589953, a);
  }
  const mesh = g.mount(group);
  mesh.receiveShadow = mesh.castShadow = true;
  return lamps;
}

const silence = { playing: false, step: 0, level: 0, bell: 0, strings: 0, flute: 0, notes: [] };
// Keep the detailed village in memory between visits, not in the draw
// list of the sailing view. Build the contact shadows from the same
// footprints that keep the walker outside the houses and flower beds.
export function land(root) {
  const group = new T.Group();
  group.name = "Bellflower · Piazza delle Onde";
  group.position.copy(origin);
  blocks.length = 0;
  const kit = {
    group,
    block(x, z, w, d) {
      blocks.push({ x, z, w, d });
    },
  };
  const lamps = shore(group);
  const ticks = [village(kit), gardens(kit), animals(kit), paving(kit, lamps)];
  root.add(group);
  return (frame) => {
    group.visible = !!frame;
    if (!frame) return;
    const local = { ...frame, music: frame.score ?? silence };
    for (const tick of ticks) tick(local);
  };
}
