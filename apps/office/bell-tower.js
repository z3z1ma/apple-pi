import * as T from "./graphics.js";
import { assembly, pi, tau, pearl, gold, bronze, fire, verdigris, sides } from "./voyage-port-kit.js";
import { casting } from "./voyage-port-town.js";
import { lagoon, lapis, mint, shell, rose, arcade, roof, elevation } from "./bell-masonry.js";

const ochre = 0xf6a658,
  swing = 0x89372c;
function pier(g, x, z) {
  for (const [h, w, y, color] of [
    [0.31, 0.91, 0.135, swing],
    [0.16, 0.89, 0.34, shell],
    [0.53, 0.8, 0.67, lagoon],
    [0.071, 0.824, 0.904, gold],
    [0.17, 0.87, 1, pearl],
    [2.28, 0.72, 2.15, pearl],
    [0.067, 0.74, 1.15, bronze],
    [0.16, 0.78, 3.23, lagoon],
    [0.08, 0.84, 3.337, gold],
    [0.19, 0.93, 3.47, pearl],
  ])
    g.box(x, y, z, w, h, w, color);
  for (const a of sides) for (const b of sides) g.round(x + 0.32 * a, 2.155, z + 0.32 * b, 0.14, 2.04, 0.14, shell);
}
const lower = arcade(1.42, 2.168, 1.89, 15),
  upper = arcade(1.47, 2.093, 1.81, 9);
function loggia(face) {
  const { box, tile } = face;
  lower(face, 3.55, 0.734, ochre);
  for (const sign of sides) {
    const x = sign * 1.8;
    box(x, 2.15, -0.01, 0.46, 1.92, 0.072, lagoon);
    tile(x, 2.15, 0.03, 0.415, 1.848, "flute");
    box(x, 0.65, 0.048, 0.255, 0.255, 0.042, gold, pi / 4);
    box(x, 0.65, 0.077, 0.151, 0.151, 0.022, lagoon, pi / 4);
    box(sign * 1.658, 4.79, 0.024, 0.541, 0.541, 0.122, pearl, pi / 4);
    box(sign * 1.658, 4.79, 0.106, 0.41, 0.41, 0.059, lagoon, pi / 4);
    box(sign * 1.658, 4.79, 0.149, 0.23, 0.23, 0.058, fire, pi / 4);
  }
  box(0, 5.18, 0.159, 0.31, 0.314, 0.093, lagoon, pi / 4);
  box(0, 5.18, 0.226, 0.156, 0.156, 0.09, fire, pi / 4);
}

function sundial(face) {
  const { box, tile, form, jewel } = face;
  const rim = form(new T.CylinderGeometry(0.5, 0.5, 1, 48));
  for (const sign of sides) {
    box(sign * 1.948, 7.926, 0, 0.227, 3.95, 0.19, pearl);
    for (const y of [6.55, 9.36]) box(sign * 1.536, y, 0.105, 0.5, 0.5, 0.19, rose, pi / 4);
  }
  rim(0, 7.93, 0.038, 3.39, 0.24, 3.39, rose, 0, pi / 2);
  rim(0, 7.93, 0.155, 3.23, 0.18, 3.23, pearl, 0, pi / 2);
  rim(0, 7.93, 0.271, 2.89, 0.1, 2.89, gold, 0, pi / 2);
  tile(0, 7.93, 0.33, 2.789, 2.789, "dial");
  for (let j = 0; j < 24; j++) {
    const a = (tau * j) / 24;
    box(
      1.516 * Math.sin(a),
      7.93 + 1.516 * Math.cos(a),
      0.253,
      0.09,
      j % 3 ? 0.154 : 0.261,
      0.115,
      j % 3 ? rose : lagoon,
      -a,
    );
  }
  jewel(0, 7.93, 0.357, 0.62, 0.62, 0.32, fire);
}

function lantern(face) {
  const { box, round } = face;
  upper(face, 13.51, 0.476, pearl);
  box(0, 14.405, 0.175, 0.36, 0.41, 0.36, swing, pi / 4);
  round(0, 14.35, 0.333, 0.35, 0.189, 0.35, gold, 0, pi / 2);
  box(0, 15.31, 0.044, 4.34, 0.175, 0.165, rose);
  for (const sign of sides) {
    const x = sign * 1.79;
    box(x, 12.27, -0.285, 0.612, 2.66, 0.602, pearl);
    for (const y of [11.34, 13.36]) box(x, y, -0.285, 0.74, 0.218, 0.76, rose);
    box(x, 12.34, 0.028, 0.23, 1.652, 0.053, ochre);
    box(x, 12.34, 0.06, 0.118, 1.187, 0.055, lagoon);
  }
}

function campanile(g, print, block) {
  for (const a of sides)
    for (const b of sides) {
      pier(g, 1.8 * a, 1.8 * b);
      block(1.8 * a, 4 + 1.8 * b, 0.88, 0.88);
    }
  for (const [y, h, w, color] of [
    [5.47, 0.13, 4.5, rose],
    [5.63, 0.21, 4.69, pearl],
    [5.89, 0.32, 4.46, lagoon],
    [6.04, 0.118, 4.63, gold],
    [7.932, 3.72, 4.133, ochre],
    [9.844, 0.21, 4.462, pearl],
    [10, 0.18, 4.575, rose],
    [10.29, 0.44, 4.79, pearl],
    [10.52, 0.17, 5, lagoon],
    [10.65, 0.104, 5.09, gold],
    [10.814, 0.239, 5.18, shell],
    [15.48, 0.32, 4.37, ochre],
    [15.71, 0.23, 4.54, lagoon],
  ])
    g.box(0, y, 0, w, h, w, color);
  for (let i = 0; i < 4; i++) {
    const yaw = (i * pi) / 2;
    loggia(elevation(g, print, 0, 0, 2.167, yaw));
    sundial(elevation(g, print, 0, 0, 2.07, yaw));
    lantern(elevation(g, print, 0, 0, 2.083, yaw));
  }
  g.round(0, 14.35, 0, 0.211, 4.87, 0.211, bronze, 0, pi / 2);
  roof(g, 0, 0, 16.1, 5.13, 2.614, verdigris, mint);
  g.round(0, 18.9, 0, 0.16, 1.69, 0.16, bronze);
  g.facet(0, 19.36, 0, 0.79, 0.87, 0.79, gold);
  g.facet(0, 19.41, 0, 0.22, 1.41, 0.22, fire);
}

// The underside is a second sky. As the carillon plays, a brass orrery
// sweeps beneath the zodiac; each of the three voices lights its own stones.
function ceiling(g) {
  const disc = g.form(new T.CylinderGeometry(0.5, 0.5, 1, 36));
  disc(0, 5.363, 0, 3.146, 0.105, 3.146, lagoon);
  disc(0, 5.31, 0, 2.96, 0.06, 2.96, gold);
  disc(0, 5.263, 0, 2.874, 0.05, 2.874, lapis);
  disc(0, 5.232, 0, 2.081, 0.04, 2.081, mint);
  disc(0, 5.2, 0, 2.01, 0.05, 2.01, lagoon);
  for (let j = 0; j < 32; j++) {
    const a = (j * tau) / 32,
      s = Math.sin(a),
      c = Math.cos(a);
    g.box(s * 1.223, 5.232, c * 1.223, 0.031, 0.038, j % 2 ? 0.183 : 0.34, gold, a);
    g.facet(s * 0.79, 5.156, c * 0.79, 0.079, 0.085, 0.079, pearl);
  }
  g.round(0, 4.91, 0, 0.09, 0.7, 0.09, gold);
  g.facet(0, 4.67, 0, 0.511, 0.805, 0.511, fire);
  g.facet(0, 4.72, 0, 0.28, 1.12, 0.281, fire, 0, 0, pi / 2);
}
function orrery(parent) {
  const ring = assembly();
  ring.form(new T.TorusGeometry(1.05, 0.038, 5, 40))(0, 0, 0, 1, 1, 1, gold, 0, pi / 2);
  for (let i = 0; i < 12; i++) {
    const a = (tau * i) / 12,
      x = 1.05 * Math.sin(a),
      z = 1.05 * Math.cos(a),
      l = 0.32 + 0.137 * (i % 4);
    ring.round(x, -l / 2, z, 0.022, l, 0.022, bronze);
    ring.facet(x, -l, z, 0.18, 0.38, 0.18, i % 3 ? mint : fire);
    ring.facet(x, -l, z, 0.114, 0.28, 0.114, gold, 0, 0, pi / 2);
    if (!(i % 3)) ring.beam([0, 0.15, 0], [x, 0, z], 0.027, bronze);
  }
  return ring.mount(parent, 0, 4.92, 0);
}
export function tower({ group, block }, print) {
  const parent = new T.Group();
  parent.position.z = 4;
  group.add(parent);
  const g = assembly();
  campanile(g, (x, y, z, ...args) => print(x, y, z + 4, ...args), block);
  ceiling(g);
  g.mount(parent);
  const brass = casting(parent),
    stars = orrery(parent);
  brass.scale.set(0.9, 0.84, 1);
  return ({ time, reduced, music }) => {
    let swing = 0;
    for (const note of music.notes) {
      if (note.id === "bell") swing += Math.sin(7 * note.age) * Math.exp(-note.age) * note.level;
    }
    brass.rotation.z = reduced ? 0 : 0.071 * Math.cos((time * pi) / 2) + 0.392 * Math.tanh(2 * swing);
    stars.rotation.y = reduced ? 0 : time * 0.15;
    stars.position.y = reduced ? 4.92 : 4.92 - 0.095 * music.level;
  };
}
