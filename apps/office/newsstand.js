import * as T from "./graphics.js";
import { batch } from "./batch.js";
import { beam, box, materials, mesh, panel, place } from "./architecture-kit.js";
import { frontPage, woodcuts } from "./newsstand-print.js";

const ink = 0x1c2b3b,
  indigo = 0x364c63,
  blue = 0x57718b,
  red = 0xb13a29,
  cedar = 0xb96a40,
  walnut = 0x683426,
  paper = 0xffefd2,
  brass = 0xf8b95c,
  sides = [-1, 1];

// Fold the two slopes over a short ridge. Their ends turn up over each
// lantern, leaving just enough shadow to make the masthead read by day.
function tile(x, z) {
  const u = Math.abs(z) / 1.4;
  return [x, 3.798 - 0.7 * u + 0.21 * u * u + 0.19 * (x / 2.34) ** 6, z];
}
function roof(g) {
  box(g, walnut, 0, 3.052, 0, 4.49, 0.166, 2.68);
  for (let i = -10; i <= 10; i++) box(g, cedar, i * 0.213, 2.955, 0, 0.092, 0.128, 2.68);
  for (const s of sides) {
    for (let i = -9; i < 9; i++) {
      const x = i * 0.26,
        next = x + 0.26;
      for (let j = 0; j < 4; j++) {
        const z = s * j * 0.35,
          far = z + s * 0.35;
        panel(g, i % 2 ? indigo : ink, tile(x, z), tile(next, z), tile(x, far), tile(next, far));
        beam(g, blue, tile(x, z), tile(x, far), 0.049, 0.061);
      }
      beam(g, ink, tile(x, s * 1.4), tile(next, s * 1.4), 0.123, 0.115);
      panel(g, cedar, tile(x, s * 1.39), tile(next, s * 1.39), [x, 3.084, s * 1.39], [next, 3.084, s * 1.39]);
      beam(g, brass, [x, 3.096, s * 1.393], [next, 3.096, s * 1.393], 0.057);
    }
    for (let j = -4; j < 4; j++) {
      const x = s * 2.34,
        z = j * 0.35;
      panel(g, red, tile(x, z), tile(x, z + 0.35), [x, 3.084, z], [x, 3.084, z + 0.35]);
      beam(g, ink, tile(x, z), tile(x, z + 0.35), 0.114);
    }
    box(g, ink, s * 2.34, 3.085, 0, 0.113, 0.136, 2.836);
  }
  for (let i = -9; i < 9; i++) beam(g, ink, tile(i * 0.26, 0), tile((i + 1) * 0.26, 0), 0.126, 0.145);
}
// News travels by paper crane. Fold each wing along a high central crease.
function crane(g) {
  const breast = [-0.16, 0.16, 0],
    tail = [0.31, 0.16, 0],
    spine = [0.03, 0.318, 0];
  for (const s of sides) {
    const tip = [0.4, 0.694, s * 0.66],
      fold = [0.056, 0.221, s * 0.196];
    panel(g, paper, breast, spine, fold, tip);
    panel(g, 0xe6b480, spine, tail, tip, fold);
    panel(g, 0xfff7dc, breast, tail, fold, fold);
    panel(g, paper, [0.11, 0.125, s * 0.079], tail, [0.55, 0.561, 0], [0.55, 0.561, 0]);
    panel(g, paper, [-0.098, 0.128, s * 0.066], [-0.24, 0.225, 0], [-0.394, 0.624, 0], [-0.394, 0.624, 0]);
  }
  panel(g, red, [-0.39, 0.632, 0], [-0.357, 0.532, 0], [-0.56, 0.484, 0], [-0.56, 0.484, 0]);
  mesh(g, new T.CylinderGeometry(0.087, 0.142, 0.186, 12), brass, 0, 0.046, 0);
}
function lantern(g) {
  const { glow } = materials();
  box(g, ink, 0, 0.56, 0, 0.021, 0.71, 0.021);
  mesh(g, new T.SphereGeometry(0.163, 14, 10), glow, 0, 0, 0).scale.y = 1.82;
  for (let j = -4; j <= 4; j++) {
    const r = 0.17 * Math.sqrt(1 - (j / 5) ** 2);
    mesh(g, new T.CylinderGeometry(r, r, 0.012, 14, 1, true), red, 0, j * 0.059, 0);
  }
  for (const s of sides) mesh(g, new T.CylinderGeometry(0.089, 0.089, 0.064, 12), ink, 0, s * 0.268, 0);
  mesh(g, new T.CylinderGeometry(0.016, 0.052, 0.14, 8), red, 0, -0.359, 0);
}
// Three folds in a gold roundel mark the gable from either approach.
function seal(g) {
  mesh(g, new T.CircleGeometry(0.298, 32), ink, 0, 0, 0);
  mesh(g, new T.RingGeometry(0.25, 0.263, 32), brass, 0, 0, 0.003);
  panel(g, paper, [-0.209, 0.1, 0.008], [0, 0.029, 0.008], [-0.119, -0.076, 0.008], [0, -0.132, 0.008]);
  panel(g, brass, [0, 0.029, 0.008], [0.209, 0.1, 0.008], [0, -0.132, 0.008], [0.119, -0.076, 0.008]);
  for (const s of sides) {
    for (let i = 0; i < 3; i++)
      box(g, brass, s * (0.668 - 0.061 * i), -0.082 + i * 0.087, 0, 0.639 - 0.122 * i, 0.024, 0.033);
  }
}
function walls(g, print) {
  box(g, ink, 0, 0.085, 0, 4.096, 0.17, 2.09);
  box(g, walnut, 0, 1.525, -0.179, 3.968, 2.775, 1.612);
  for (const s of sides) {
    const side = place(g, s * 1.98, 0, 0, (s * Math.PI) / 2);
    seal(place(side, 0, 3.499, 0.368));
    for (let i = -6; i <= 6; i++) box(side, cedar, i * 0.141, 1.51, 0.008, 0.095, 2.723, 0.06);
    box(side, ink, 0, 1.649, 0.042, 0.882, 1.298, 0.039);
    print(side, 0, 1.649, 0.065, 0.806, 1.215, s < 0 ? 2 : 3);
    for (const t of sides) {
      box(g, red, s * 1.942, 1.53, t * 0.932, 0.193, 2.88, 0.191);
      box(g, brass, s * 1.942, 0.296, t * 0.932, 0.204, 0.116, 0.201);
      beam(g, red, [s * 1.689, 2.913, t * 0.92], [s * 1.944, 2.546, t * 0.92], 0.076);
    }
    const end = place(g, 0, 0, s, s < 0 ? Math.PI : 0);
    box(end, ink, 0, 2.656, 0.003, 3.783, 0.614, 0.141);
    box(end, brass, 0, 2.656, 0.08, 3.7, 0.549, 0.045);
    print(end, 0, 2.656, 0.108, 3.641, 0.498, "sign");
    if (s < 0) print(end, 0, 1.624, 0, 3.656, 0.951, "river");
    lantern(place(g, s * 1.711, 2.149, 0.84));
  }
  for (let j = -10; j <= 10; j++) box(g, j % 2 ? cedar : walnut, j * 0.177, 0.628, -1, 0.146, 0.96, 0.055);
}
function counter(g) {
  box(g, ink, 0, 0.546, 0.814, 3.76, 0.87, 0.35);
  for (let i = -14; i <= 14; i++) box(g, i % 2 ? cedar : walnut, i * 0.123, 0.563, 0.993, 0.097, 0.803, 0.067);
  box(g, red, 0, 0.983, 0.803, 3.812, 0.093, 0.494);
  for (const y of [0.233, 0.893]) box(g, ink, 0, y, 1.011, 3.758, 0.052, 0.066);
  box(g, brass, 0, 0.962, 1.046, 3.795, 0.017, 0.014);
  box(g, walnut, 0, 1.639, 0.779, 1.624, 1.262, 0.356);
  box(g, brass, 0, 1.611, 0.954, 1.52, 1.148, 0.051);
  box(g, ink, 0, 2.263, 0.879, 1.707, 0.073, 0.338);
  box(g, materials().glow, 0, 2.218, 1.012, 1.389, 0.02, 0.052);
}
function tied(g) {
  for (let i = 0; i < 6; i++)
    box(g, i % 2 ? paper : 0xd9bc93, 0, 0.013 + i * 0.026, 0, 0.348, 0.026, 0.32).rotation.y = 0.052 * Math.sin(i * 7);
  for (const s of sides) {
    box(g, red, s * 0.091, 0.082, 0, 0.014, 0.168, 0.336);
    box(g, ink, 0, 0.158, s * 0.09, 0.31, 0.003, 0.009);
  }
}
function rack(g, print, s) {
  for (let i = 0; i < 2; i++) {
    const level = 1.039 + i * 0.545;
    box(g, cedar, 0, level, 0.825, 0.783, 0.055, 0.383);
    for (const t of sides) {
      const issue = place(g, t * 0.18, level + 0.278, 0.847);
      issue.rotation.x = -0.184;
      box(issue, paper, 0, 0, 0, 0.325, 0.486, 0.084);
      print(issue, 0, 0, 0.046, 0.322, 0.481, (i * 2 + (t + 1) / 2 + (s === 1 ? 3 : 0)) % 6);
    }
    box(g, brass, 0, level + 0.096, 1, 0.764, 0.024, 0.037);
    for (const edge of sides) box(g, brass, edge * 0.371, level + 0.055, 1, 0.027, 0.113, 0.034);
  }
}
export function newspaper(g, x, y, z, yaw) {
  const shop = place(g.group, x, y, z, yaw),
    print = woodcuts();
  walls(shop, print);
  counter(shop);
  roof(shop);
  crane(place(shop, 0, 3.829, 0, -0.59));
  for (const s of sides) {
    rack(place(shop, s * 1.199, 0, 0), print, s);
    tied(place(shop, s * 1.735, 1.03, 0.836));
  }
  const refresh = frontPage(shop);
  batch(shop);
  g.block(x, z, 4.1, 2.1, yaw, y + 4.06);
  const a = x + Math.sin(yaw) * 1.052,
    b = z + Math.cos(yaw) * 1.052;
  g.shine(a, b, 3.6, y + 0.019);
  g.action({
    id: "gazette",
    kind: "gazette",
    label: "Read The Campus Gazette",
    frontOnly: true,
    x: a,
    y: y + 1.611,
    z: b,
    yaw,
    w: 3.995,
    h: 2.61,
    d: 0.144,
    point: { index: -1, width: 1.46, height: 1.095 },
  });
  return refresh;
}
