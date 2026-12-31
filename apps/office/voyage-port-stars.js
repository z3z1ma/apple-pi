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

const marble = 0xffdfb1,
  sandstone = 0xd2955a,
  slate = 0x424e6e,
  night = 0x263e62;
function column(g, a, h) {
  const r = 13,
    x = Math.sin(a) * r,
    z = Math.cos(a) * r;
  g.round(x, h / 2, z, 2.14, h, 2.14, marble);
  g.box(x, 0.41, z, 3.24, 0.89, 3.18, sandstone, a);
  g.round(x, 0.91, z, 2.76, 0.39, 2.76, pearl);
  for (let y = 2.42; y < h - 1; y += 2.19) g.round(x, y, z, 2.23, 0.17, 2.23, sandstone);
  if (h < 10) return;
  g.round(x, h - 0.43, z, 2.46, 0.49, 2.46, sandstone);
  g.box(x, h, z, 3.15, 0.67, 3.14, pearl, a);
  g.box(x, h + 0.44, z, 3.34, 0.22, 3.29, bronze, a);
}
function colonnade(g) {
  const step = tau / 14;
  for (const s of sides) {
    const a = (s * pi) / 2;
    for (const [i, h] of [2.56, 5.62, 10.73, 10.73, 10.73, 3.72].entries()) column(g, a + s * (i - 3) * step, h);
    for (const sign of sides) {
      const b = a + (sign * step) / 2;
      const place = facade(g, b);
      place(0, 11.86, 12.68, 6.59, 1.34, 2.76, marble);
      place(0, 12.54, 12.68, 6.64, 0.39, 3.22, sandstone);
      for (let j = -2; j <= 2; j++) place(j * 1.31, 11.89, 14.06, 0.47, 0.83, 0.37, night);
    }
  }
}
// The outer ring is fixed to a stepped altar. Both faces carry the same
// twenty-eight hour marks; the crescent turns on a pair of slender pivots.
function halo(g) {
  for (const [y, w, h, d, c] of [
    [0.24, 14, 0.82, 8, slate],
    [0.88, 12, 0.54, 6.95, marble],
    [1.39, 10.72, 0.59, 5.82, sandstone],
    [2.11, 9, 0.93, 4.53, night],
    [2.7, 8.76, 0.38, 4.1, gold],
    [3.01, 7.9, 0.43, 3.48, slate],
  ])
    g.box(0, y, 0, w, h, d, c);
  g.form(new T.TorusGeometry(8.64, 0.89, 8, 56))(0, 11, 0, 1, 1, 1, gold);
  const inlay = g.form(new T.TorusGeometry(8.64, 0.18, 5, 56));
  for (const s of sides) {
    inlay(0, 11, s * 0.84, 1, 1, 1, night);
    for (let i = 0; i < 28; i++) {
      const a = (i * tau) / 28,
        x = -Math.sin(a) * 8.64,
        y = 11 + Math.cos(a) * 8.64;
      g.box(x, y, s * 0.9, 0.27, i % 7 ? 0.71 : 1.38, 0.38, i % 7 ? pearl : fire, 0, 0, a);
    }
    g.round(0, 11 + s * 7.19, 0, 0.39, 1.62, 0.39, bronze);
  }
}
function crescent(parent) {
  const g = assembly();
  // Intersecting circular arcs. The rim follows both faces so the moon
  // still reads clearly against a pale horizon.
  const r = 6.47,
    offset = 5.11,
    dx = r / 2 - offset,
    dy = r * Math.sin(pi / 3),
    inner = Math.hypot(dx, dy),
    angle = Math.atan2(dy, dx);
  const shape = new T.Shape();
  shape.absarc(0, 0, r, pi / 3, (5 * pi) / 3, false);
  shape.absarc(offset, 0, inner, -angle, angle, true);
  const outside = g.form(new T.TorusGeometry(r, 0.136, 4, 26, (4 * pi) / 3)),
    inside = g.form(new T.TorusGeometry(inner, 0.136, 4, 19, tau - 2 * angle));
  const moon = g.form(
    new T.ExtrudeGeometry(shape, {
      depth: 0.85,
      bevelEnabled: true,
      bevelSegments: 2,
      bevelThickness: 0.18,
      bevelSize: 0.15,
      curveSegments: 22,
    }),
  );
  moon(0, 0, -0.425, 1, 1, 1, new T.Color(2.17, 1.78, 1.07));
  for (const s of sides) {
    outside(0, 0, s * 0.55, 1, 1, 1, night, 0, 0, pi / 3);
    inside(offset, 0, s * 0.55, 1, 1, 1, night, 0, 0, angle);
    g.facet(3.25, s * 5.59, 0, 0.92, 1.02, 1.06, gold);
    for (let i = -5; i <= 5; i++) {
      const a = i * 0.296;
      g.box(
        -4.15 * Math.cos(a),
        4.15 * Math.sin(a),
        0.67 * s,
        0.66,
        0.66,
        0.18,
        i % 2 ? bronze : gold,
        0,
        0,
        pi / 4 - a,
      );
    }
  }
  g.round(3.22, 3.4, 0, 0.086, 4.57, 0.086, bronze);
  for (const a of [0, pi / 2]) g.facet(3.22, 0, 0, 1.1, 4.1, 1.12, fire, 0, 0, a);
  g.facet(3.22, 0, 0, 2.32, 2.32, 1.66, gold, 0, 0, pi / 4);
  return g.mount(parent, 0, 11, 0);
}
export function moon(g, parent) {
  colonnade(g);
  halo(g);
  const moonlet = crescent(parent);
  return ({ time, reduced }) => {
    moonlet.rotation.y = reduced ? 0 : 0.67 * Math.sin(time * 0.16);
  };
}

function rotunda(g) {
  for (const [y, w, h, c] of [
    [0.17, 15.91, 0.91, slate],
    [0.74, 15.22, 0.56, pearl],
    [1.18, 14.49, 0.46, bronze],
    [3.43, 13.07, 4.61, night],
    [5.78, 13.66, 0.39, verdigris],
    [6.02, 15.11, 0.34, bronze],
    [6.36, 15.63, 0.39, pearl],
    [7.48, 12.07, 2.11, slate],
    [8.54, 12.62, 0.38, gold],
    [8.95, 12.99, 0.51, ink],
  ])
    g.round(0, y, 0, w, h, w, c);
  for (let i = 0; i < 12; i++) {
    const a = ((i + 0.5) * tau) / 12,
      place = facade(g, a);
    place(0, 3.65, 6.32, 1.79, 2.81, 0.49, bronze);
    place(0, 3.67, 6.61, 1.23, 2.38, 0.17, fire);
    place(0, 3.67, 6.76, 0.14, 2.47, 0.16, ink);
    place(0, 4.01, 6.75, 1.28, 0.14, 0.18, ink);
    place(1.64, 3.51, 6.12, 0.51, 4.26, 0.57, pearl);
    place(0, 7.54, 5.87, 0.84, 0.84, 0.34, gold, pi / 4);
    place(0, 7.54, 6.03, 0.57, 0.57, 0.31, ink, pi / 4);
    place(1.97, 7.1, 7.13, 0.12, 1.35, 0.16, night);
    place(0, 7.69, 7.13, 4.06, 0.21, 0.18, bronze);
  }
}
// Telescope along local +Z, with a deep dew shield and a turquoise lens.
function telescope(g) {
  const tilt = 0.86;
  for (const [along, w, h, c] of [
    [7.22, 2.54, 6.18, bronze],
    [5.95, 3.41, 1.68, night],
    [6.83, 3.26, 0.41, gold],
    [7.39, 2.72, 0.31, ink],
    [9.42, 2.87, 0.33, gold],
    [10.64, 3.44, 1.78, night],
    [11.39, 3.73, 0.56, gold],
    [11.76, 3.25, 0.24, ink],
    [11.89, 2.78, 0.19, new T.Color(0.23, 2.29, 2.51)],
  ]) {
    g.round(0, along * Math.sin(tilt), along * Math.cos(tilt), w, h, w, c, 0, pi / 2 - tilt);
  }
}
function dome(parent) {
  const g = assembly();
  g.form(new T.SphereGeometry(1, 32, 12, 0, tau, 0, pi / 2))(0, 0, 0, 6.09, 6.09, 6.09, verdigris);
  // A copper rolling shutter, framed on both sides by raised tracks.
  const tracks = g.form(new T.TorusGeometry(5.89, 0.17, 6, 24, pi));
  for (const s of sides) tracks(s * 1.76, 0, 0, 1, 1, 1, gold, pi / 2);
  const shutter = g.form(new T.CylinderGeometry(6.18, 6.18, 2.94, 24, 1, true, 0, pi));
  shutter(0, 0, 0, 1, 1, 1, ink, 0, 0, pi / 2);
  g.form(
    lathe(
      [
        [0.78, 0],
        [0.83, 0.39],
        [0.48, 0.62],
        [0.09, 2.47],
        [0.031, 3.18],
      ],
      12,
    ),
  )(0, 6.01, 0, 1, 1, 1, bronze);
  g.facet(0, 8.46, 0, 0.77, 1.07, 0.77, fire);
  const rib = g.form(new T.TorusGeometry(6.09, 0.069, 4, 18, pi));
  for (let i = -2; i <= 2; i++) rib(0, 0, 0, 1, 1, 1, 0x24515c, (i * pi) / 6);
  telescope(g);
  return g.mount(parent, 0, 9.13, 0);
}
export function star(g, parent) {
  rotunda(g);
  const scope = dome(parent);
  return ({ time, reduced }) => {
    scope.rotation.y = reduced ? pi : pi + time * 0.081;
  };
}
