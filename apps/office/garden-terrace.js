import { mosaic } from "./garden-mosaic.js";
import { paint } from "./garden-art.js";
import * as T from "./graphics.js";
import { ridge, foot, crest, east, ridgeY, incline, orchardTrees, terraceBuds } from "./garden-ridge.js";

const slope = Math.atan(incline),
  axis = new T.Vector3(0, 0, 1),
  sides = [-1, 1];
function lay(pose, x) {
  if (x > foot && x < crest) pose.quaternion.premultiply(new T.Quaternion().setFromAxisAngle(axis, slope));
}
export function shade(g, x, z, w, d) {
  lay(g.ao(x, z, w, d, ridge(x) + 0.012), x);
}
function coping(g) {
  for (const s of sides) {
    const z = 38.75 * s;
    for (const [a, b, angle] of [
      [foot, crest, slope],
      [crest, east + 1, 0],
    ]) {
      const x = (a + b) / 2,
        width = (b - a) / Math.cos(angle),
        y = ridge(x);
      g.box(x, y - 0.48, z, width, 2.8, 0.45, 0xbcb7a4, 0, 0, angle);
      g.box(x, y + 0.94, z, width + 0.02, 0.075, 0.53, 0x304044, 0, 0, angle);
      g.block(x, z, b - a, 0.5, 0, ridge(b) + 0.98);
    }
  }
  g.box(east + 0.75, ridgeY - 0.48, 0, 0.45, 2.8, 77, 0xbcb7a4);
  g.box(east + 0.75, ridgeY + 0.94, 0, 0.53, 0.075, 77, 0x304044);
  g.block(east + 0.75, 0, 0.5, 77, 0, ridgeY + 0.98);
}

const bronze = 0x387368,
  ink = 0x213d3d,
  brass = 0xc9914d;
// Frosted buds held by a crown of bronze sepals. Match the pitch of
// the reflected light to the hillside, but keep the lamps plumb.
function bud(g, x, z, size) {
  const y = ridge(x);
  g.block(x, z, 0.37 * size, 0.37 * size, 0, y + size * 1.74);
  for (const [h, w, d, c] of [
    [0.09, 0.41, 0.27, ink],
    [0.254, 0.28, 0.061, brass],
    [0.56, 0.145, 0.67, bronze],
    [0.901, 0.224, 0.07, brass],
    [0.96, 0.32, 0.065, ink],
    [1.04, 0.42, 0.12, bronze],
    [1.13, 0.39, 0.05, brass],
  ]) {
    g.stone(x, y + h * size, z, w * size, d * size, w * size, c);
  }
  g.bud(x, y + 1.333 * size, z, 0.396 * size, 0.55 * size, 0.396 * size);
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI * 0.25;
    const point = (r, h) => new T.Vector3(x + r * size * Math.sin(a), y + h * size, z + r * size * Math.cos(a));
    g.stem(point(0.14, 1.1), point(0.235, 1.31), size * 0.029, bronze);
    g.stem(point(0.235, 1.31), point(0.124, 1.549), size * 0.029, bronze);
  }
  g.stone(x, y + size * 1.554, z, size * 0.33, size * 0.099, size * 0.33, bronze);
  g.facet(x, y + size * 1.636, z, size * 0.14, size * 0.178, size * 0.14, brass);
  shade(g, x, z, 1.1, 1.1);
  lay(g.shine(x, z, 3.8 * size, y + 0.034), x);
}
function lupines(c, r) {
  const stems = [
    [-0.83, 0.83],
    [-0.16, 0.7],
    [0.26, 1],
    [0.76, 0.78],
  ];
  for (const [u, s] of stems) {
    const x = 128 + u * 98;
    c.strokeStyle = "#526834";
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(128 + u * 60, 256);
    c.lineTo(x, 256 - s * 216);
    c.stroke();
    for (let k = 0; k < 55; k++) {
      const t = k / 55;
      const a = k * 2.4;
      const y = 254 - s * (80 + 153 * t);
      c.fillStyle = ["#51428a", "#735bcd", "#947af2", "#d0c3ff", "#fff0ea"][Math.floor(3.9 * t + r())];
      c.beginPath();
      c.ellipse(x + 17 * Math.cos(a) * (1 - t * 0.62), y, 13 - 6 * t, 8 - 3 * t, -0.5 * Math.cos(a), 0, 7);
      c.fill();
    }
  }
}
function border(g, flower, x, z, w, d, n) {
  for (let i = 0; i < n; i++) {
    const t = Math.sqrt(g.r()),
      a = i * 2.4;
    const u = x + w * Math.sin(a) * t,
      v = z + d * Math.cos(a) * t;
    const y = ridge(u),
      h = 0.32 + g.r() * 0.42 + 0.27 * (1 - t);
    g.grass(u, y + 0.19, v, 0.78, 0.48, 1, 0xb5d391, a);
    if (i % 3 === 0) g.flowers(u, y + 0.29, v, 0.63, 0.62, 1, 0xffc15e, a);
    else flower(u, y + h * 0.46, v, h * 0.78, h, 1, i % 5 ? 0xffffff : 0xff9ba0, a);
  }
}
// The two hilltop benches look across the crowns and the express line.
function seat(g, s) {
  const x = 60.5,
    z = s * 30.05;
  g.block(x, z, 0.68, 2.66, 0, ridgeY + 0.53);
  shade(g, x, z, 1.74, 3.51);
  for (const end of sides) {
    g.box(x, ridgeY + 0.178, z + end, 0.58, 0.36, 0.127, bronze);
    g.box(x, ridgeY + 0.36, z + end, 0.68, 0.056, 0.127, brass);
    g.seat(`orchard${s}_${end}`, x, ridgeY + 0.46, z + end * 0.64, -Math.PI / 2);
  }
  for (let k = -2; k <= 2; k++) g.box(x + 0.14 * k, ridgeY + 0.425, z, 0.125, 0.077, 2.66, k % 2 ? 0xb86c41 : 0xd59554);
  bud(g, x, z + s * 1.75, 1);
}
function orchard(g, s, tree, bank, flower) {
  for (const [x, z, h, kind] of orchardTrees) {
    tree(g, x, z * s, h, g[kind], false);
    bank(g, x, z * s, h * 2.1);
    border(g, flower, x, z * s, h * 2.9, h * 1.79, 27);
  }
  seat(g, s);
}
function gardens(g, s, flower) {
  for (const [x, z, w, d, n] of [
    [41, 3.32, 3.77, 0.96, 115],
    [43.7, 7.7, 1.86, 3.9, 83],
    [42.4, 13, 2.36, 1.72, 45],
    [50, 20.7, 3.25, 0.74, 38],
    [61, 20.74, 3.65, 0.79, 35],
    [46, 30, 3, 1.11, 39],
    [59, 34.2, 2.7, 1.74, 46],
  ])
    border(g, flower, x, s * z, w, d, n);
  for (const [x, z, size] of terraceBuds) bud(g, x, z * s, size);
}
// Glazed bricks and ivy on the low wall behind the fern beds. Keep
// the parapet low enough that even seated visitors can see the train.
function espalier(g) {
  const x = east + 0.49;
  const tints = [0x29515b, 0x386762, 0x336264, 0x3e7273];
  for (let z = -38; z <= 38; z += 2) {
    g.box(x, ridgeY + 0.46, z, 0.086, 0.921, 1.98, tints[Math.abs(z / 2) % 4]);
    g.box(x - 0.05, ridgeY + 0.46, z + 0.97, 0.106, 0.92, 0.081, brass);
    for (const h of [0.093, 0.786]) g.box(x - 0.04, ridgeY + h, z, 0.035, 0.038, 1.91, brass);
    g.box(x - 0.047, ridgeY + 0.447, z, 0.038, 0.29, 0.29, brass, 0, Math.PI / 4);
    g.box(x - 0.07, ridgeY + 0.447, z, 0.041, 0.189, 0.189, ink, 0, Math.PI / 4);
    if (z % 4) continue;
    for (let i = 0; i < 14; i++) {
      const a = i * 2.4;
      const w = 0.58 + 0.21 * Math.sin(a);
      const h = 0.93 - g.r() ** 2 * 0.74;
      g.green(
        x - 0.18 - g.r() * 0.096,
        ridgeY + h,
        z + 1 + Math.sin(a) * 0.64,
        w,
        w * 0.77,
        1,
        i % 2 ? 0xacd988 : 0x80b498,
        1.57 + 0.25 * Math.sin(i),
        i % 3 ? 0.13 : 1.12,
      );
    }
  }
}
export function ridgeGarden(g, tree, bank) {
  coping(g);
  mosaic(g);
  const shadeGlass = new T.MeshLambertMaterial({ color: 0xf5d6a2, emissive: 0xffbb72 });
  g.bud = g.form(new T.IcosahedronGeometry(0.5, 1), shadeGlass, false);
  const map = paint(256, 256, (c) => lupines(c, g.r));
  const flower = g.form(
    new T.PlaneGeometry(),
    new T.MeshLambertMaterial({ map, side: T.DoubleSide, alphaTest: 0.48, emissiveMap: map, emissive: 0x6c5b87 }),
    false,
  );
  for (const s of sides) {
    gardens(g, s, flower);
    orchard(g, s, tree, bank, flower);
  }
  espalier(g);
  return ({ night }) => {
    shadeGlass.emissiveIntensity = 0.18 + night * 0.91;
  };
}
