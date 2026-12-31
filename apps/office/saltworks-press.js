import * as T from "./graphics.js";
import { place, mesh, box, beam } from "./architecture-kit.js";
import { batch } from "./batch.js";

const both = [-1, 1],
  enamel = 0x16605a,
  iron = 0x202834,
  black = 0x12232c,
  gold = 0xf6ba55,
  red = 0xcd4130,
  steel = 0xa8b5ad;
function shaft(g, c, x, y, z, r, h) {
  return mesh(g, new T.CylinderGeometry(r, r, h, 16), c, x, y, z);
}
function axle(g, c, x, y, z, r, h) {
  shaft(g, c, x, y, z, r, h).rotation.z = Math.PI / 2;
}
function bolt(g, x, y, z, r = 0.031) {
  mesh(g, new T.CylinderGeometry(r, r, 0.035, 6), gold, x, y, z).rotation.x = Math.PI / 2;
}
function rim(g, x, y, z, r, t, c) {
  mesh(g, new T.TorusGeometry(r, t, 6, 36), c, x, y, z).rotation.y = Math.PI / 2;
}
function foot(g) {
  for (const s of both) {
    const x = s * 0.588;
    box(g, iron, x, 0.117, 0, 0.33, 0.152, 1.344);
    box(g, gold, x, 0.201, 0, 0.297, 0.026, 1.27);
    for (const a of both) {
      beam(g, enamel, [x, 0.2, a * 0.462], [x, 0.789, a * 0.223], 0.209, 0.165);
      shaft(g, steel, x, 0.209, a * 0.558, 0.048, 0.052);
    }
    box(g, enamel, x, 0.702, 0, 0.26, 0.29, 0.96);
    box(g, black, x, 0.851, 0, 0.291, 0.041, 1.011);
  }
  box(g, iron, 0, 0.376, 0, 1.216, 0.154, 0.756);
  for (let j = 0; j < 6; j++) box(g, j % 2 ? red : iron, 0, 0.447 + j * 0.024, 0.166, 0.692, 0.022, 0.953);
  box(g, gold, 0, 0.762, 0.01, 1.59, 0.069, 1.211);
  box(g, iron, 0, 0.872, 0.01, 1.73, 0.159, 1.285);
  box(g, black, 0, 0.96, 0.07, 1.374, 0.065, 1.342);
}
function frame(g, k) {
  for (const s of both) {
    const x = s * 0.712;
    for (const a of both) {
      shaft(g, iron, x, 1.467, a * 0.426, 0.099, 1.167);
      for (const h of [1.036, 1.824]) shaft(g, gold, x, h, a * 0.426, 0.112, 0.072);
    }
    box(g, enamel, x, 1.499, -0.401, 0.247, 0.914, 0.294);
    beam(g, enamel, [x, 1.42, -0.411], [x, 1.94, 0.339], 0.152, 0.167);
    box(g, enamel, x, 1.983, 0, 0.335, 0.271, 1.236);
    for (const h of [1.91, 2.046]) bolt(g, x, h, 0.625);
    axle(g, gold, s * 0.929, 1.335, -0.185, 0.132, 0.171);
  }
  box(g, enamel, 0, 1.981, 0, 1.434, 0.214, 0.336);
  for (const s of both) axle(g, iron, s * 0.945, 1.335, -0.185, 0.081, 0.575);
  box(g, enamel, 0, 1.982, 0.524, 1.396, 0.306, 0.168);
  box(g, gold, 0, 1.982, 0.618, 1.062, 0.304, 0.042);
  k.print(g, "mark", 0, 1.982, 0.641, 1.031, 0.266);
  shaft(g, iron, 0, 1.932, 0, 0.167, 0.608);
  shaft(g, enamel, 0, 2.222, 0, 0.262, 0.131);
  shaft(g, gold, 0, 2.296, 0, 0.193, 0.03);
  shaft(g, iron, 0, 2.415, 0, 0.061, 0.231);
  mesh(g, new T.TorusGeometry(0.288, 0.032, 6, 24), red, 0, 2.532, 0).rotation.x = Math.PI / 2;
  for (let i = 0; i < 3; i++) box(g, iron, 0, 2.532, 0, 0.027, 0.032, 0.556).rotation.y = (i * Math.PI) / 3;
  shaft(g, gold, 0, 2.54, 0, 0.077, 0.069);
}
function feed(g, k) {
  box(g, 0x915332, 0, 1.003, 0.446, 1.092, 0.056, 1.125);
  box(g, 0xe8b775, 0, 1.032, 0.446, 1.1, 0.015, 1.134);
  const sheet = place(g, 0, 1.043, 0.493);
  sheet.rotation.x = -Math.PI / 2;
  k.print(sheet, 0, 0, 0, 0, 0.634, 0.95);
  for (const s of both) {
    box(g, iron, s * 0.519, 1.082, 0.467, 0.055, 0.088, 1.106);
    for (let i = 0; i < 5; i++) box(g, steel, s * 0.475, 1.05, 0.079 + 0.18 * i, 0.047, 0.012, 0.014);
  }
  axle(g, iron, 0, 1.146, 0.931, 0.061, 1.209);
  axle(g, red, 0, 1.146, 0.931, 0.058, 1.409);
  for (const s of both) axle(g, gold, s * 0.483, 1.146, 0.931, 0.084, 0.061);
}
function wheel(root, s) {
  const wheel = place(root, s * 1.078, 1.335, -0.185);
  rim(wheel, 0, 0, 0, 0.701, 0.064, red);
  rim(wheel, s * 0.046, 0, 0, 0.718, 0.015, gold);
  rim(wheel, 0, 0, 0, 0.58, 0.017, iron);
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI * i) / 4;
    beam(wheel, red, [0, 0, 0], [0, 0.687 * Math.sin(a), 0.687 * Math.cos(a)], 0.056, 0.065);
  }
  axle(wheel, red, 0, 0, 0, 0.179, 0.145);
  axle(wheel, gold, 0.08 * s, 0, 0, 0.13, 0.048);
  axle(wheel, iron, 0.13 * s, 0, 0, 0.073, 0.072);
  axle(wheel, red, 0.091 * s, 0.458, 0, 0.075, 0.113);
  axle(wheel, black, 0.201 * s, 0.458, 0, 0.047, 0.201);
  axle(wheel, gold, 0.298 * s, 0.458, 0, 0.051, 0.031);
  return batch(wheel);
}
function platen(root) {
  const ram = place(root, 0, 0, 0);
  box(ram, black, 0, 0, 0.124, 0.984, 0.124, 0.764);
  box(ram, gold, 0, 0.069, 0.124, 0.962, 0.025, 0.75);
  box(ram, enamel, 0, 0.138, 0.124, 0.883, 0.126, 0.671);
  for (let j = -3; j <= 3; j++) bolt(ram, 0.112 * j, 0.134, 0.467, 0.024);
  shaft(ram, steel, 0, 0.402, 0, 0.109, 0.546);
  for (const s of both) beam(ram, enamel, [s * 0.4, 0.178, 0], [0, 0.401, 0], 0.064, 0.09);
  return batch(ram);
}
// Keep the sweeping crank and stock inside the same oriented footprint as the pick.
export function press(root, k) {
  const yaw = 0.37;
  const chassis = place(root, 0, 0, 0, yaw),
    rigid = place(chassis, 0, 0, 0);
  foot(rigid);
  frame(rigid, k);
  feed(rigid, k);
  const metal = new T.MeshPhongMaterial({ vertexColors: true, specular: 0x917055, shininess: 27, side: T.DoubleSide });
  const ram = platen(chassis),
    wheels = both.map((s) => wheel(chassis, s));
  batch(rigid);
  chassis.traverse((m) => {
    if (m.isMesh && m.geometry.attributes.color) m.material = metal;
  });
  k.block(0, 0.02, 2.82, 2.05, 2.541, yaw);
  k.shade(0, 0, 4, 3.24);
  k.action(yaw);
  return (time) => {
    const phase = time * Math.PI * 0.8;
    for (const ring of wheels) ring.rotation.x = phase;
    ram.position.y = 1.275 - 0.154 * Math.cos(phase);
  };
}
