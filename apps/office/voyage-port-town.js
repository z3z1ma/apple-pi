import * as T from "./graphics.js";
import {
  assembly,
  facade,
  lathe,
  pi,
  tau,
  sides,
  gold,
  pearl,
  ink,
  bronze,
  verdigris,
  fire,
} from "./voyage-port-kit.js";

const terra = 0xc64d31,
  tile = 0xf57542,
  blue = 0x1b567c;
// Low pyramidal roofs with a projecting cornice and a run of ridge tiles.
function hip(g, x, y, z, width, height, finish) {
  const shape = new T.CylinderGeometry(0.08, Math.SQRT1_2, 1, 4);
  g.form(shape)(x, y + height / 2, z, width, height, width, finish, pi / 4);
  g.box(x, y - 0.16, z, width - 0.14, 0.29, width - 0.14, bronze);
  g.box(x, y - 0.51, z, width - 0.4, 0.47, width - 0.4, pearl);
  for (const s of sides) {
    g.beam([x + s * width * 0.49, y, z + width * 0.49], [x, y + height, z], 0.135, tile);
    g.beam([x + s * width * 0.49, y, z - width * 0.49], [x, y + height, z], 0.135, tile);
  }
}
function terrace(g, x, z, h, wall, shutters) {
  g.box(x, h * 0.5 - 0.31, z, 3.59, h + 0.52, 3.59, wall);
  hip(g, x, h, z, 4.13, 1.15, terra);
  g.box(x + 0.81, h + 0.54, z - 0.69, 0.52, 1.87, 0.55, pearl);
  g.box(x + 0.81, h + 1.43, z - 0.69, 0.67, 0.21, 0.66, terra);
  for (let i = 0; i < 4; i++) {
    const place = facade(g, (i * pi) / 2, x, z);
    for (const s of sides) {
      const u = s * 0.79;
      place(u, h - 1.65, 1.8, 0.87, 1.32, 0.135, shutters);
      place(u, h - 1.66, 1.89, 0.57, 1.11, 0.07, s < 0 && i % 2 ? ink : fire);
      place(u, h - 1.66, 1.94, 0.085, 1.09, 0.057, shutters);
      place(u, h - 2.3, 1.86, 1.21, 0.16, 0.37, pearl);
      if (h > 5.5) place(1.18 * s, h - 3.98, 1.8, 0.73, 1.24, 0.18, shutters);
    }
    place(0, 0.83, 1.79, 1.04, 1.84, 0.16, shutters);
    place(0, 1.74, 1.87, 1.52, 0.19, 0.54, terra);
  }
}
function belfry(g) {
  g.box(0, 5, 0, 4.21, 11, 4.21, 0xf2aa5e);
  for (let i = 0; i < 4; i++) {
    const side = facade(g, (i * pi) / 2);
    side(0, 8.26, 2.04, 3.58, 3.38, 0.24, 0xa34a34);
    side(0, 8.26, 2.18, 2.99, 3.03, 0.14, pearl);
    side(0, 8.26, 2.25, 1.95, 1.95, 0.21, verdigris, pi / 4);
    side(0, 8.26, 2.36, 1.3, 1.3, 0.15, gold, pi / 4);
    side(0, 8.26, 2.48, 0.76, 0.76, 0.12, fire, pi / 4);
    side(1.82, 12.85, 1.82, 0.62, 4.52, 0.62, pearl);
    for (const y of [11.18, 14.81]) side(1.82, y, 1.82, 0.84, 0.34, 0.84, terra);
    for (const s of sides) side(1.32 * s, 14.79, 1.82, 0.27, 1.64, 0.51, pearl, -s * 0.79);
    side(0, 9.81, 2.18, 3.69, 0.13, 0.27, terra);
    side(0, 10.88, 2.46, 4.72, 0.144, 0.19, gold);
  }
  for (const [y, w, h, c] of [
    [10, 4.45, 0.29, pearl],
    [10.23, 4.67, 0.21, terra],
    [10.52, 4.98, 0.42, pearl],
    [10.83, 5.07, 0.22, bronze],
    [15.25, 4.16, 0.72, pearl],
  ])
    g.box(0, y, 0, w, h, w, c);
  for (const s of sides) {
    g.box(0, 14.67, s * 1.92, 3.42, 0.31, 0.32, bronze);
    g.round(0, 14.35, s * 1.92, 0.76, 0.45, 0.76, gold, 0, pi / 2);
  }
  hip(g, 0, 15.89, 0, 5.23, 2.76, 0x277d7d);
  g.round(0, 18.78, 0, 0.18, 1.7, 0.18, bronze);
  g.facet(0, 19.37, 0, 0.87, 0.97, 0.87, gold);
}
export function casting(parent) {
  const g = assembly();
  const shell = lathe(
    [
      [0.12, -0.19],
      [0.54, -0.34],
      [0.79, -0.79],
      [0.87, -1.6],
      [1.19, -2.18],
      [1.45, -2.31],
      [1.46, -2.51],
      [1.21, -2.51],
      [0.86, -1.92],
      [0.67, -0.82],
      [0.08, -0.69],
    ].reverse(),
    24,
  );
  g.form(shell)(0, 0, 0, 1, 1, 1, new T.Color(1.85, 0.8, 0.08));
  g.round(0, -0.4, 0, 1.38, 0.14, 1.38, bronze);
  g.round(0, -1.57, 0, 1.84, 0.134, 1.84, bronze);
  g.round(0, -2.23, 0, 2.61, 0.099, 2.61, fire);
  g.round(0, -1.58, 0, 0.18, 2.18, 0.18, ink);
  g.facet(0, -2.64, 0, 0.58, 0.71, 0.58, bronze);
  g.box(0, 0, 0, 1.99, 0.43, 0.57, bronze);
  g.round(0, 0, 0, 0.33, 4.34, 0.33, ink, 0, pi / 2);
  return g.mount(parent, 0, 14.35, 0);
}
export function bell(g, parent) {
  belfry(g);
  for (const [x, z, h, c, d] of [
    [-4.61, -4.07, 5.78, pearl, verdigris],
    [0.02, -5.73, 4.21, 0xed8971, blue],
    [4.55, -4.05, 6.73, 0xf7c964, terra],
    [5.53, 0.21, 4.74, 0x73c1b3, blue],
    [4.49, 4.61, 5.68, pearl, terra],
    [-0.31, 5.61, 6.44, 0xf6b559, verdigris],
    [-4.72, 4.36, 4.37, 0xeb7055, pearl],
    [-5.81, 0.08, 6.13, 0x88c6cd, blue],
  ])
    terrace(g, x, z, h, c, d);
  const brass = casting(parent);
  return ({ time, reduced }) => {
    brass.rotation.z = reduced ? 0 : 0.32 * Math.cos((time * pi) / 2);
  };
}

// In section the canvas belly is a shallow arc between the spoke and
// a taut, slanting sheet to the next spoke. Stitch both sides of each strip.
function canvas(t0, t1) {
  const p = [],
    index = [];
  for (const face of [0, 1]) {
    for (let i = 0; i <= 5; i++) {
      const u = i / 5;
      for (const t of [t0, t1])
        p.push(3.2 * u * t, 1.21 + (6.86 - 0.91 * u) * t, (0.16 * u + 0.57 * Math.sin(u * pi)) * t);
      if (!i) continue;
      const a = face * 12 + 2 * i - 2;
      const tris = [a, a + 2, a + 1, a + 1, a + 2, a + 3];
      index.push(...(face ? tris.reverse() : tris));
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(p, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}
function wheel(parent) {
  const g = assembly();
  const cloth = g.form(canvas(0.021, 0.83)),
    border = g.form(canvas(0.83, 0.91)),
    hem = g.form(canvas(0.91, 1));
  for (let i = 0; i < 8; i++) {
    const a = (i * pi) / 4;
    g.box(-4.15 * Math.sin(a), 4.15 * Math.cos(a), 0, 0.164, 8.35, 0.18, bronze, 0, 0, a);
    cloth(0, 0, 0, 1, 1, 1, i % 2 ? 0x4fe5c9 : 0x19ada9, 0, 0, a);
    border(0, 0, 0, 1, 1, 1, pearl, 0, 0, a);
    hem(0, 0, 0, 1, 1, 1, i % 2 ? blue : verdigris, 0, 0, a);
    // Sheet and tip binding.
    const x = 3.2 * Math.cos(a) - 7.16 * Math.sin(a),
      y = 7.16 * Math.cos(a) + 3.2 * Math.sin(a);
    g.beam([x, y, 0.16], [-8.12 * Math.sin(a - pi / 4), 8.12 * Math.cos(a - pi / 4), 0], 0.069, pearl);
    g.box(-8.16 * Math.sin(a), 8.16 * Math.cos(a), 0, 0.25, 0.39, 0.25, fire, 0, 0, a);
  }
  g.round(0, 0, -1.07, 0.9, 2.73, 0.9, bronze, 0, pi / 2);
  g.round(0, 0, 0.25, 1.7, 0.44, 1.7, blue, 0, pi / 2);
  g.round(0, 0, 0.55, 1.23, 0.23, 1.23, gold, 0, pi / 2);
  g.facet(0, 0, 0.72, 0.94, 0.94, 0.69, pearl);
  return g.mount(parent, 0, 9.9, 4.2);
}
function mill(g) {
  g.form(new T.CylinderGeometry(2.64, 3.72, 10.8, 24))(0, 4.85, 0, 1, 1, 1, 0xfff7d6);
  for (const [y, w, h, c] of [
    [0.21, 7.55, 0.73, blue],
    [0.74, 7.48, 0.39, verdigris],
    [8.82, 5.98, 0.41, blue],
    [9.05, 6.06, 0.16, gold],
    [10.13, 6.42, 0.47, blue],
    [10.41, 6.82, 0.17, pearl],
  ])
    g.round(0, y, 0, w, h, w, c);
  g.form(
    lathe(
      [
        [3.46, 10.39],
        [2.63, 10.96],
        [1.72, 12.06],
        [0.36, 12.9],
        [0.08, 13],
      ],
      24,
    ),
  )(0, 0, 0, 1, 1, 1, 0x28678c);
  for (const s of sides) {
    const side = facade(g, (s * pi) / 2);
    side(0, 1.52, 3.43, 1.82, 2.98, 0.53, blue);
    side(0, 1.49, 3.72, 1.41, 2.82, 0.12, verdigris);
    side(0, 3.01, 3.59, 2.29, 0.24, 0.94, blue);
    for (const t of sides) side(t * 1.08, 1.51, 3.95, 0.17, 3.17, 0.18, blue);
  }
  g.round(0, 13, 0, 0.24, 2, 0.24, bronze);
  g.facet(0, 13.76, 0, 0.64, 0.88, 0.64, gold);
  for (let i = 0; i < 8; i++) {
    const place = facade(g, (i * tau) / 8);
    place(0, 6.3, 3.04, 1.29, 2.13, 0.36, blue);
    place(0, 6.3, 3.25, 0.87, 1.71, 0.13, fire);
    place(0, 6.35, 3.35, 0.126, 1.96, 0.07, ink);
    place(0, 6.37, 3.36, 1.17, 0.144, 0.09, ink);
    place(0, 5.18, 3.19, 1.62, 0.27, 0.62, verdigris);
  }
}
function cistern(g, x, z, h, c) {
  g.round(x, h / 2 - 0.19, z, 4.45, h + 0.48, 4.45, pearl);
  g.round(x, 0.29, z, 4.67, 0.68, 4.67, blue);
  g.round(x, h, z, 4.7, 0.39, 4.7, blue);
  g.form(new T.SphereGeometry(1, 16, 5, 0, tau, 0, pi / 2))(x, h, z, 2.21, 1.68, 2.21, c);
  g.facet(x, h + 1.75, z, 0.39, 0.71, 0.39, gold);
  for (let i = 0; i < 6; i++) {
    const place = facade(g, (i * tau) / 6, x, z);
    place(0, h - 1.54, 2.11, 0.92, 1.53, 0.4, blue);
    place(0, h - 1.54, 2.36, 0.57, 1.24, 0.052, fire);
  }
}
export function glass(g, parent) {
  mill(g);
  cistern(g, -6.21, -1.92, 4.63, verdigris);
  cistern(g, 5.63, -3.52, 5.02, 0x3c9bd8);
  cistern(g, 0.48, -7.46, 3.4, 0x37bcbb);
  const sails = wheel(parent);
  return ({ time, reduced }) => {
    sails.rotation.z = reduced ? 0 : -time * 0.4;
  };
}
