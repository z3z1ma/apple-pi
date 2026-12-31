import * as T from "./graphics.js";
import { ink, brass, honey, walnut, oak, jade, vermilion, paper } from "./library-craft.js";
import { mesh, box, place } from "./architecture-kit.js";
import { batch } from "./batch.js";
import { proofs } from "./library-bindery-print.js";
const sides = [-1, 1],
  half = Math.PI / 2,
  pine = 0x0d4c45,
  gilt = 0xffcc72,
  oxblood = 0x882c24;
function drawers(drawer) {
  for (let j = 0; j < 3; j++) {
    const y = 0.239 + j * 0.185;
    drawer.box(oak, 0, y, 0, 0.766, 0.17, 0.059);
    drawer.box(walnut, 0, y, 0.031, 0.644, 0.103, 0.01);
    drawer.box(brass, 0, y, 0.039, 0.146, 0.076, 0.02);
    drawer.box(paper, 0, y + 0.009, 0.052, 0.119, 0.035, 0.008);
    for (const t of sides) drawer.drum(brass, 0.234 * t, y, 0.05, 0.042, 0.049, 0.042, half);
  }
}
function cabinet(f) {
  const { box, soft } = f;
  f.block(0, 0, 2.92, 1.16, 1.94);
  box(walnut, 0, 0.418, 0, 2.723, 0.624, 1.001);
  for (const s of sides) {
    for (const t of sides) {
      const leg = f.child(s * 1.302, 0, t * 0.45);
      leg.box(oak, 0, 0.373, 0, 0.152, 0.746, 0.152);
      leg.box(brass, 0, 0.067, 0, 0.161, 0.072, 0.161);
    }
    for (let i = -1; i <= 1; i++) {
      const drawer = f.child(i * 0.791, 0, s * 0.521, s < 0 ? Math.PI : 0);
      drawers(drawer);
    }
  }
  soft(walnut, 0, 0.735, 0, 2.907, 0.077, 1.143);
  box(brass, 0, 0.763, 0, 2.919, 0.016, 1.149);
  box(honey, 0, 0.794, 0, 2.917, 0.06, 1.158);
  box(pine, 0, 0.829, 0, 2.798, 0.012, 1.064);
  for (const s of sides) {
    box(gilt, 0, 0.836, s * 0.499, 2.741, 0.002, 0.005);
    box(gilt, s * 1.358, 0.836, 0, 0.004, 0.002, 0.999);
  }
}
function press(f, print) {
  f.shade(0, 0.838, 0, 1.273, 1.217);
  f.soft(ink, 0, 0.873, 0, 0.987, 0.073, 0.738);
  for (const s of sides) for (const t of sides) f.drum(gilt, s * 0.413, 0.976, t * 0.256, 0.043, 0.019, 0.043);
  f.box(brass, 0, 0.91, 0, 0.985, 0.026, 0.739);
  f.box(pine, 0, 0.944, 0, 0.951, 0.048, 0.706);
  f.box(oxblood, 0, 0.975, 0, 0.464, 0.014, 0.548);
  for (let j = 0; j < 4; j++) f.box(j % 2 ? paper : 0xecc182, 0, 0.99 + j * 0.011, 0, 0.448, 0.011, 0.523);
  f.box(oxblood, 0, 1.033, 0, 0.464, 0.016, 0.548);
  print.paste(f, "paper", 0, 1.043, 0, 0.448, 0.527, -half);
  for (const s of sides) {
    const pillar = f.child(s * 0.395, 0, 0);
    pillar.drum(brass, 0, 1.266, 0, 0.094, 0.61, 0.094);
    for (const y of [1.001, 1.067, 1.391, 1.46, 1.639]) pillar.drum(ink, 0, y, 0, 0.126, 0.038, 0.126);
    for (const y of [1.029, 1.424, 1.659]) pillar.drum(gilt, 0, y, 0, 0.154, 0.034, 0.154);
    pillar.oval(brass, 0, 1.681, 0, 0.103, 0.084, 0.103);
    pillar.drum(gilt, 0, 1.713, 0, 0.085, 0.019, 0.085);

    f.box(brass, 0, 1.556, s * 0.099, 0.985, 0.188, 0.046);
    print.paste(f.child(0, 0, 0, s < 0 ? Math.PI : 0), "sign", 0, 1.556, 0.125, 0.948, 0.169);
  }
  f.box(ink, 0, 1.556, 0, 0.939, 0.15, 0.187);
  f.drum(brass, 0, 1.564, 0, 0.18, 0.225, 0.18);
  for (const y of [1.45, 1.675]) f.drum(gilt, 0, y, 0, 0.206, 0.023, 0.206);
}
// A true leading thread. One revolution advances the platen by its pitch;
// it lands on the folded signatures, holds, then backs out on the same helix.
function screw(g) {
  const spindle = place(g, 0, 0, 0);
  mesh(spindle, new T.CylinderGeometry(0.04, 0.04, 0.607, 20), ink, 0, 1.508, 0);
  const path = [];
  for (let i = 0; i <= 126; i++) {
    const a = (i * Math.PI) / 7;
    path.push(new T.Vector3(0.043 * Math.cos(a), 1.216 + (i * 0.064) / 14, 0.043 * Math.sin(a)));
  }
  mesh(spindle, new T.TubeGeometry(new T.CatmullRomCurve3(path), 126, 0.009, 5), brass, 0, 0, 0);
  mesh(spindle, new T.CylinderGeometry(0.084, 0.084, 0.095, 20), brass, 0, 1.856, 0);
  mesh(spindle, new T.CylinderGeometry(0.023, 0.023, 0.824, 12), gilt, 0, 1.862, 0).rotation.z = half;
  for (const s of sides) {
    mesh(spindle, new T.SphereGeometry(0.055, 14, 8), walnut, s * 0.409, 1.862, 0).scale.x = 1.32;
    mesh(spindle, new T.CylinderGeometry(0.037, 0.037, 0.031, 12), brass, s * 0.346, 1.862, 0).rotation.z = half;
  }
  return batch(spindle);
}
function machine(f) {
  const platen = f.place(new T.Group(), 0, 0, 0);
  box(platen, brass, 0, 1.124, 0, 0.615, 0.036, 0.614);
  box(platen, pine, 0, 1.166, 0, 0.621, 0.055, 0.618);
  mesh(platen, new T.CylinderGeometry(0.071, 0.136, 0.051, 24), brass, 0, 1.218, 0);
  batch(platen);
  const spindle = screw(platen);
  const center = f.pos(0, 0, 0);
  let elapsed = 3,
    ready = true;
  return ({ dt, eye, reduced }) => {
    const d = Math.hypot(eye.x - center.x, eye.z - center.z);
    if (d > 4.3) ready = true;
    if (ready && d < 3.2) {
      ready = false;
      elapsed = 0;
    }
    elapsed = reduced ? 3 : Math.min(3, elapsed + dt);
    const stroke = T.MathUtils.smoothstep(elapsed, 0, 1.25) - T.MathUtils.smoothstep(elapsed, 1.75, 3);
    platen.position.y = -0.064 * stroke;
    spindle.rotation.y = 0.218 + 2 * Math.PI * stroke;
  };
}
function volume(f, cover, print) {
  const cloth = cover === "pine" ? pine : oxblood;
  f.box(cloth, 0, 0, -0.019, 0.373, 0.49, 0.009);
  f.box(paper, 0, 0, 0.011, 0.365, 0.476, 0.054);
  f.box(cloth, 0, 0, 0.043, 0.373, 0.49, 0.012);
  f.drum(cloth, -0.182, 0, 0.014, 0.078, 0.493, 0.078);
  for (const z of [-0.023, 0.018]) f.box(brass, -0.18, 0, z, 0.012, 0.465, 0.009);
  print.paste(f, cover, 0.008, 0, 0.051, 0.367, 0.487);
}
function drying(f, print) {
  f.shade(0, 0.84, 0.015, 0.901, 0.698);
  f.box(walnut, 0, 0.875, -0.073, 0.688, 0.078, 0.366);
  for (const s of sides) {
    f.box(brass, s * 0.124, 1.089, -0.08, 0.025, 0.494, 0.021, 0.069);
    f.box(honey, s * 0.124, 0.948, 0.013, 0.059, 0.137, 0.055);
  }
  volume(f.child(0, 1.159, 0), "pine", print);
  volume(f.child(0, 1.159, -0.151, Math.PI), "clay", print);
}
function spool(f, color) {
  for (const y of [0.013, 0.159]) f.drum(honey, 0, y, 0, 0.121, 0.021, 0.121);
  f.drum(walnut, 0, 0.095, 0, 0.044, 0.19, 0.044);
  f.drum(color, 0, 0.086, 0, 0.101, 0.128, 0.101);
  for (let i = 0; i < 9; i++)
    f.drum(i % 4 ? color : brass, 0, 0.033 + i * 0.013, 0, 0.106, 0.005, 0.106, i % 2 ? 0.11 : -0.052);
}
function tools(f) {
  for (let j = 0; j < 3; j++) spool(f.child(j * 0.153, 0.839, -0.113), [vermilion, paper, jade][j]);
  // Leave the first bobbin threaded; follow it from the spindle, down
  // onto the blotter and through the eye of the binding needle.
  const pins = [
    [-0.048, 0.939, -0.097],
    [-0.078, 0.868, -0.055],
    [-0.056, 0.84, 0.016],
    [0.092, 0.84, 0.035],
    [0.058, 0.84, 0.122],
    [-0.066, 0.84, 0.19],
    [-0.102, 0.84, 0.11],
    [-0.042, 0.84, 0.082],
    [0.072, 0.84, 0.14],
  ];
  const path = new T.CatmullRomCurve3(pins.map((point) => new T.Vector3(...point))).getPoints(40);
  for (let i = 1; i < path.length; i++) {
    const [x, y, z] = path[i - 1],
      [a, b, c] = path[i];
    const segment = f.child((x + a) * 0.5, (y + b) * 0.5, (z + c) * 0.5, Math.atan2(a - x, c - z));
    segment.box(
      vermilion,
      0,
      0,
      0,
      0.005,
      0.005,
      Math.hypot(a - x, b - y, c - z) + 0.003,
      Math.atan2(y - b, Math.hypot(a - x, c - z)),
    );
  }
  const needle = f.child(0.001, 0.841, 0.13, -0.14);
  needle.drum(0xfde2a0, 0, 0, 0, 0.006, 0.177, 0.006, 0, 0, half);
  const awl = f.child(0.256, 0.864, 0.134, 0.228);
  awl.shade(0, -0.025, 0, 0.47, 0.123);
  awl.oval(walnut, -0.091, 0, 0, 0.168, 0.059, 0.059);
  awl.drum(brass, -0.018, 0, 0, 0.041, 0.037, 0.041, 0, 0, half);
  awl.drum(0xb5c6c7, 0.076, 0, 0, 0.008, 0.177, 0.008, 0, 0, half);
  const bone = f.child(0.198, 0.85, 0.226, -0.063);
  bone.oval(paper, 0, 0, 0, 0.262, 0.025, 0.054);
  bone.oval(paper, -0.105, 0, 0, 0.103, 0.021, 0.037);
}
function sewing(f) {
  f.shade(0, 0.839, 0, 1.187, 0.746);
  f.box(honey, 0, 0.87, 0, 0.681, 0.065, 0.397);
  for (const s of sides) {
    f.drum(walnut, 0.296 * s, 1.209, -0.112, 0.038, 0.68, 0.038);
    f.drum(brass, 0.296 * s, 1.515, -0.112, 0.07, 0.057, 0.07);
  }
  f.box(oak, 0, 1.453, -0.112, 0.668, 0.052, 0.059);
  for (const x of [-0.158, 0, 0.158]) {
    f.box(paper, x, 1.178, -0.112, 0.026, 0.519, 0.012);
    f.box(brass, x, 1.444, -0.112, 0.035, 0.071, 0.067);
  }
  for (let j = 0; j < 10; j++) {
    const y = 0.912 + j * 0.017;
    f.box(j % 2 ? paper : 0xfed59a, 0, y, 0.018, 0.421, 0.017, 0.261);
    f.drum(paper, 0, y, 0.149, 0.018, 0.421, 0.018, 0, 0, half);
  }
  for (const x of [-0.158, 0, 0.158]) {
    for (let j = 0; j < 9; j++)
      f.box(oxblood, x, 0.92 + j * 0.017, 0.159, 0.006, 0.026, 0.006, 0, 0, j % 2 ? 0.686 : -0.686);
  }
}
function stock(f, print) {
  f.shade(0, 0.839, 0, 0.772, 0.444);
  for (let i = 0; i < 6; i++) {
    const sheet = f.child(0, 0.844 + 0.011 * i, 0, 0.034 * i - 0.097);
    sheet.box(i % 2 ? paper : vermilion, 0, 0, 0, 0.482, 0.011, 0.272);
    if (i === 5) print.paste(sheet, "paper", 0, 0.006, 0, 0.472, 0.264, -half);
  }
}
export function bindery(f) {
  const print = proofs(f);
  cabinet(f);
  press(f, print);
  drying(f.child(-0.947, 0, -0.129, 0.192), print);
  sewing(f.child(0.947, 0, -0.249, -0.092));
  stock(f.child(-0.972, 0, 0.309, -0.04), print);
  tools(f.child(0.683, 0, 0.221, 0.037));
  print.finish();
  f.action("bindery", "Open the Bindery", "bindery", 0, 1.309, 0, 2.904, 1.25, 1.155);
  return machine(f);
}
