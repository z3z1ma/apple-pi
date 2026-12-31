import * as T from "./graphics.js";
import { materials, mesh, place, box, beam } from "./architecture-kit.js";

const both = [-1, 1],
  green = 0x2f6865,
  ink = 0x283342,
  walnut = 0x693630,
  cedar = 0xb76c43,
  honey = 0xedab55,
  cream = 0xffe3a9;
const colors = [0xa72d34, 0x25666a, 0xe4a024, 0x27394b];
function cylinder(g, c, x, y, z, r, h) {
  return mesh(g, new T.CylinderGeometry(r, r, h, 12), c, x, y, z);
}
function pendant(g, k, x, z, c) {
  const lamp = place(g, x, 3.089, z);
  cylinder(lamp, ink, 0, 0.496, 0, 0.018, 0.567);
  cylinder(lamp, honey, 0, 0.246, 0, 0.081, 0.192);
  mesh(lamp, new T.CylinderGeometry(0.114, 0.364, 0.211, 16), c, 0, 0.087, 0);
  cylinder(lamp, honey, 0, -0.018, 0, 0.368, 0.044);
  cylinder(lamp, materials().glow, 0, -0.044, 0, 0.349, 0.027);
  mesh(lamp, new T.SphereGeometry(0.116, 10, 6), materials().glow, 0, -0.083, 0);
  k.light(x, z, 4.622);
}
function pinboard(g, k) {
  const wall = place(g, 0, 0, -4.279);
  box(wall, walnut, 0, 1.922, 0, 10.464, 2.313, 0.065);
  box(wall, green, 0, 1.922, 0.042, 10.292, 2.158, 0.049);
  box(wall, honey, 0, 3.054, 0.054, 10.45, 0.047, 0.064);
  for (let j = -2; j <= 2; j++) {
    const x = j * 1.972;
    if (!j) {
      k.print(wall, "specimen", 0, 1.9, 0.078, 2.39, 1.194);
      continue;
    }
    const print = place(wall, x, 1.928, 0.088);
    print.rotation.z = 0.039 * j;
    k.print(print, j + 2 - (j > 0 ? 1 : 0), 0, 0, 0, 1.112, 1.668);
    for (const s of both) box(print, honey, s * 0.523, 0.796, 0.018, 0.039, 0.039, 0.04);
  }
  box(wall, walnut, 0, 0.428, 0.005, 10.511, 0.864, 0.125);
  box(wall, cedar, 0, 0.861, 0.066, 10.563, 0.113, 0.244);
}
function hang(g, k) {
  const height = (x) => 3.687 + 0.006 * x * x;
  for (let i = -5; i <= 5; i++) {
    const x = i * 0.963,
      x0 = x - 0.488,
      x1 = x + 0.488;
    beam(g, ink, [x0, height(x0), -2.154], [x1, height(x1), -2.154], 0.018);
    const print = place(g, x, height(x), -2.154);
    print.rotation.z = 0.012 * x;
    print.rotation.x = Math.sin(i * 3.66) * 0.135;
    k.print(print, (i + 5) % 4, 0, -0.423, 0.012, 0.592, 0.889);
    for (const a of both) box(print, cedar, a * 0.187, 0, 0.033, 0.029, 0.138, 0.047);
  }
}
function cabinet(g, width) {
  box(g, walnut, 0, 0.5, 0, width, 0.904, 0.853);
  box(g, cedar, 0, 0.945, 0, width + 0.129, 0.13, 1.023);
  box(g, honey, 0, 0.876, 0, width + 0.109, 0.036, 0.966);
  box(g, ink, 0, 0.121, 0, width + 0.096, 0.115, 0.963);
  for (let j = -1; j <= 1; j++) {
    const pane = place(g, (j * width) / 3, 0, 0);
    for (let i = 0; i < 5; i++) {
      const y = 0.252 + i * 0.132;
      box(pane, i % 2 ? 0x8a4a33 : 0x985634, 0, y, 0.44, width / 3 - 0.058, 0.111, 0.056);
      box(pane, honey, 0, y, 0.479, 0.217, 0.073, 0.036);
      box(pane, ink, 0, y + 0.012, 0.498, 0.161, 0.02, 0.013);
    }
  }
}
function sorts(g, k) {
  const desk = place(g, -4.686, 0, 0.16, Math.PI / 2);
  cabinet(desk, 4.163);
  for (const s of both) {
    const tray = place(desk, 0.996 * s, 1.241, 0.008);
    tray.rotation.x = -1.154;
    box(tray, walnut, 0, 0, -0.026, 1.796, 0.936, 0.124);
    k.print(tray, "tray", 0, 0, 0.039, 1.742, 0.871);
    box(desk, walnut, s * 0.996, 1.223, -0.392, 1.216, 0.432, 0.114);
  }
  k.block(-4.686, 0.16, 1.082, 4.317, 1.49);
  k.shade(-4.686, 0.16, 2.214, 5.512);
}
function roller(g, x, z) {
  const kit = place(g, x, 1.101, z, -0.329);
  cylinder(kit, ink, 0, 0, 0, 0.089, 0.426).rotation.z = Math.PI / 2;
  for (const s of both) {
    box(kit, honey, s * 0.222, 0, 0.069, 0.02, 0.038, 0.173);
    cylinder(kit, honey, s * 0.232, 0, 0, 0.027, 0.05).rotation.z = Math.PI / 2;
  }
  box(kit, honey, 0, 0, 0.152, 0.465, 0.038, 0.034);
  cylinder(kit, walnut, 0, 0, 0.277, 0.049, 0.244).rotation.x = Math.PI / 2;
}
function paper(g, k) {
  const desk = place(g, 4.694, 0, -0.605, -Math.PI / 2);
  cabinet(desk, 4.634);
  for (let i = 0; i < 4; i++) {
    const x = -1.984 + i * 0.36;
    cylinder(desk, ink, x, 1.167, -0.236, 0.139, 0.297);
    cylinder(desk, cream, x, 1.153, -0.236, 0.141, 0.142);
    cylinder(desk, honey, x, 1.316, -0.236, 0.146, 0.039);
    cylinder(desk, colors[i], x, 1.338, -0.236, 0.122, 0.012);
    box(desk, colors[i], x, 1.161, -0.092, 0.165, 0.093, 0.018);
  }
  roller(desk, -1.685, 0.133);
  for (let j = -1; j <= 1; j++) {
    const stack = place(desk, 0.943 + j * 0.912, 1.017, -0.017, j * 0.084);
    const count = (j + 4) * 2;
    for (let i = 0; i < count; i++)
      box(stack, i % 2 ? cream : 0xe8c58d, 0, i * 0.019, 0, 0.675, 0.019, 0.936).rotation.y = 0.054 * Math.sin(i * 17);
    k.print(stack, j + 2, 0, count * 0.019, 0, 0.632, 0.95).rotation.x = -Math.PI / 2;
  }
  k.block(4.694, -0.605, 1.066, 4.795, 1.363);
  k.shade(4.694, -0.605, 2.088, 5.594);
}
function stock(g, k, x, z) {
  const crate = place(g, x, 0, z);
  box(crate, walnut, 0, 0.392, 0, 0.886, 0.699, 0.897);
  for (let i = 0; i < 12; i++) {
    const px = 0.259 * ((i % 3) - 1),
      pz = 0.217 * (Math.floor(i / 3) - 1.5),
      h = 1.056 + 0.276 * Math.sin(5 * i);
    cylinder(crate, i % 3 ? cream : honey, px, h - 0.309, pz, 0.109, 0.742);
    cylinder(crate, walnut, px, h + 0.061, pz, 0.082, 0.006);
    cylinder(crate, colors[i % 4], px, h - 0.11, pz, 0.112, 0.088);
  }
  for (const y of [0.179, 0.702]) box(crate, cedar, 0, y, 0, 0.965, 0.143, 0.94);
  k.block(x, z, 0.973, 0.957, 1.402);
  k.shade(x, z, 1.561, 1.516);
}
function proof(g, k, s) {
  const rack = place(g, s * 3.17, 0, 3.818, Math.PI);
  box(rack, green, 0, 1.406, 0, 2.882, 2.676, 0.532);
  for (let i = -2; i <= 2; i++) {
    box(rack, walnut, 0, 1.392 + i * 0.51, 0.14, 2.742, 0.436, 0.315);
    box(rack, cedar, 0, 1.145 + i * 0.51, 0.139, 2.955, 0.064, 0.581);
    for (let j = -2; j <= 2; j++) {
      const pile = place(rack, j * 0.526, 1.177 + i * 0.51, 0.238);
      const h = 0.16 + 0.121 * Math.sin(i * 37 + j * 2.323);
      box(pile, colors[(i + j + 4) % 4], 0, h / 2, 0, 0.475, h, 0.344);
      box(pile, cream, 0, h / 2, 0.171, 0.094, h, 0.019);
    }
  }
  k.block(s * 3.17, 3.818, 2.984, 0.921, 2.791);
  k.shade(s * 3.17, 3.818, 4.216, 1.878);
}
export function workroom(g, k) {
  pinboard(g, k);
  hang(g, k);
  sorts(g, k);
  paper(g, k);
  for (const s of both) {
    proof(g, k, s);
    pendant(g, k, 3.52 * s, 0, green);
  }
  pendant(g, k, 0, 0, 0xbd3a2e);
  stock(g, k, -4.518, -3.297);
  stock(g, k, 4.664, 2.54);
}
