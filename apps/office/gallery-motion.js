import * as T from "./graphics.js";
import { paint, place } from "./architecture-kit.js";
import { batch } from "./batch.js";
import { prints, stagePose } from "./gallery-motion-print.js";
import { opening } from "./motion-cast.js";
import { experiences } from "./places.js";

const ink = 0x17253b,
  jade = 0x126467,
  cherry = 0x823826,
  red = 0xe64e36,
  brass = 0xf2ac48,
  ivory = 0xffdf9a;
const sides = [-1, 1],
  tau = 2 * Math.PI;
function shadow(g) {
  const map = paint(128, 128, (c) => {
    const wash = c.createRadialGradient(64, 64, 12, 64, 64, 64);
    wash.addColorStop(0, "#31132baf");
    wash.addColorStop(1, "#31132b00");
    c.fillStyle = wash;
    c.fillRect(0, 0, 128, 128);
  });
  const material = new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false });
  function pool(x, z, w, h) {
    const m = new T.Mesh(new T.PlaneGeometry(w, h), material);
    m.position.set(x, 0.003, z);
    m.rotation.x = -tau / 4;
    g.add(m);
  }
  pool(0, 0, 2.72, 1.44);
  for (const x of sides) for (const z of sides) pool(x * 0.82, z * 0.318, 0.45, 0.29);
}
function cabinet(g, { box, lathe }, p) {
  for (const x of sides)
    for (const z of sides) {
      lathe(g, cherry, x * 0.82, 0.138, z * 0.318, 0.092, 0.25, 0.051, 8);
      lathe(g, brass, x * 0.82, 0.041, z * 0.318, 0.065, 0.082, 0.059, 8);
    }
  box(g, ink, 0, 0.497, -0.043, 1.908, 0.56, 0.788, 0.034);
  box(g, cherry, 0, 0.23, -0.043, 1.99, 0.084, 0.853, 0.021);
  box(g, brass, 0, 0.278, -0.043, 1.94, 0.023, 0.829);
  box(g, jade, 0, 0.51, -0.04, 1.941, 0.422, 0.814, 0.017);
  box(g, brass, 0, 0.742, -0.043, 1.96, 0.035, 0.84);
  box(g, cherry, 0, 0.797, -0.012, 2.062, 0.08, 0.94, 0.02);
  box(g, brass, 0, 0.851, -0.012, 2.084, 0.028, 0.94, 0.012);
  box(g, ink, 0, 0.903, -0.012, 2.037, 0.077, 0.932, 0.011);
  for (const side of sides) {
    const panel = place(g, 0, 0.506, side * 0.408 - 0.04, side === 1 ? 0 : Math.PI);
    box(panel, brass, 0, 0, 0.013, 1.178, 0.26, 0.028, 0.012);
    p.sheet(panel, p.name, 0, 0, 0.028, 1.157, 0.238);
    for (const x of sides) {
      box(panel, ink, x * 0.785, 0, 0.008, 0.273, 0.369, 0.018, 0.007);
      box(panel, brass, x * 0.785, 0, 0.019, 0.165, 0.165, 0.01).rotation.z = tau / 8;
      box(panel, red, x * 0.785, 0, 0.026, 0.126, 0.126, 0.008).rotation.z = tau / 8;
      lathe(panel, ivory, x * 0.785, 0, 0.033, 0.034, 0.01).rotation.x = tau / 4;
    }
  }
}
// The dock is under Marmalade’s feet in the landing of Flying Lesson.
function jetty(g, { box, lathe }) {
  for (let j = 0; j < 8; j++) box(g, j % 2 ? cherry : red, -0.825 + j * 0.073, 1.194, -0.035, 0.072, 0.027, 0.086);
  box(g, ink, -0.571, 1.169, -0.035, 0.59, 0.024, 0.054);
  for (const x of [-0.818, -0.632, -0.446, -0.273]) {
    lathe(g, cherry, x, 1.052, -0.023, 0.019, 0.221, 0.022, 8);
    lathe(g, ivory, x, 1.124, -0.023, 0.02, 0.014, 0.02, 8);
  }
}
function proscenium(g, { box, lathe, lamp }, p) {
  box(g, ink, 0, 1.502, -0.384, 1.958, 1.152, 0.088, 0.019);
  p.sheet(g, p.sky, 0, 1.49, -0.337, 1.844, 1.11);
  p.sheet(g, p.shore, 0, 1.321, -0.208, 1.84, 0.35);
  p.sheet(g, p.tide, 0, 1.055, 0.265, 1.837, 0.197);
  for (const side of sides) {
    const x = side * 0.948;
    box(g, jade, x, 1.502, -0.018, 0.087, 1.145, 0.701);
    box(g, ink, x, 1.512, 0.342, 0.134, 1.112, 0.091, 0.018);
    box(g, red, x, 1.512, 0.392, 0.094, 1, 0.022);
    p.sheet(g, p.drape, side * 0.731, 1.51, 0.319, -side * 0.382, 1.13);
    for (let i = -3; i <= 3; i++)
      lathe(g, lamp, x, 1.508 + i * 0.122, 0.411, 0.021, 0.019, 0.022, 10).rotation.x = tau / 4;
    for (const y of [1.002, 2.02]) {
      box(g, brass, x, y, 0.342, 0.174, 0.084, 0.132, 0.012);
      box(g, ivory, x, y, 0.41, 0.057, 0.057, 0.015).rotation.z = tau / 8;
    }
    for (const z of [-0.365, 0.271]) box(g, brass, side * 0.998, 1.494, z, 0.017, 1.133, 0.027);
    for (let i = -1; i <= 1; i++)
      box(g, i ? brass : red, side * 0.995, 1.51 + i * 0.236, -0.055, 0.019, 0.173, 0.173).rotation.x = tau / 8;
  }
  for (const z of [-0.081, 0.028, 0.169]) box(g, brass, 0, 2.025, z, 1.81, 0.018, 0.02);
  box(g, brass, 0, 0.974, 0.386, 1.773, 0.07, 0.114);
  for (let i = -8; i <= 8; i++) lathe(g, lamp, 0.102 * i, 1.018, 0.405, 0.024, 0.024, 0.024, 10);
  box(g, brass, 0, 1.519, -0.437, 1.665, 0.704, 0.026, 0.012);
  p.sheet(g, p.reel, 0, 1.519, -0.452, 1.629, 0.667).rotation.y = Math.PI;
}
function crown(g, { box, lathe, lamp, rod }) {
  box(g, cherry, 0, 2.07, -0.014, 2.061, 0.079, 0.884, 0.017);
  box(g, brass, 0, 2.124, -0.014, 2.089, 0.03, 0.91, 0.013);
  box(g, jade, 0, 2.172, -0.014, 2.008, 0.072, 0.84, 0.014);
  for (const side of sides) {
    const panel = place(g, 0, 2.141, side * 0.412 - 0.014, side === 1 ? 0 : Math.PI);
    for (let i = -10; i <= 10; i++) {
      const a = i * 0.149;
      rod(
        panel,
        brass,
        [0, 0, 0],
        [Math.sin(a) * (0.36 - 0.085 * (i % 2) ** 2), Math.cos(a) * (0.241 - 0.07 * (i % 2) ** 2), 0],
        0.013,
      );
    }
    for (const [color, r, z] of [
      [ink, 0.164, 0.009],
      [brass, 0.145, 0.025],
      [red, 0.125, 0.037],
    ])
      lathe(panel, color, 0, 0, z, r, 0.026, r, 32).rotation.x = tau / 4;
    lathe(panel, lamp, -0.009, 0, 0.055, 0.084, 0.018, 0.084, 3).rotation.set(tau / 4, tau / 4, 0);
    for (const sign of sides) {
      for (let i = 0; i < 6; i++)
        box(panel, i % 2 ? ivory : brass, sign * (0.416 + i * 0.089), 0.025, 0.013, 0.037, 0.037, 0.02).rotation.z =
          tau / 8;
      lathe(panel, brass, sign * 0.931, 0.106, -0.075, 0.058, 0.083, 0.029, 8);
      lathe(panel, red, sign * 0.931, 0.176, -0.075, 0.001, 0.066, 0.047, 8);
    }
  }
}
function crank(g, { lathe, rod, solid }) {
  const wheel = place(g, 0.785, 0.506, 0.423);
  solid(wheel, brass, 0, 0, 0, new T.TorusGeometry(0.15, 0.016, 6, 32));
  for (let i = 0; i < 6; i++)
    rod(wheel, brass, [0, 0, 0], [0.15 * Math.cos((i * tau) / 6), 0.15 * Math.sin((i * tau) / 6), 0], 0.01);
  lathe(wheel, ink, 0, 0, 0, 0.044, 0.06).rotation.x = tau / 4;
  lathe(wheel, ivory, 0, 0, 0.033, 0.021, 0.01, 0.021, 6).rotation.x = tau / 4;
  lathe(wheel, red, 0, 0.15, 0.046, 0.027, 0.097, 0.032).rotation.x = tau / 4;
  return batch(wheel);
}
// Lift the starter reel out of the editor: each subject runs in its own
// physical groove. Keep the handle and paw only one card thickness apart.
function players(stage, p) {
  const unit = 1.68 / 960;
  const wires = new T.BufferGeometry();
  const threads = new T.BufferAttribute(new Float32Array(6 * p.cards.length), 3);
  wires.setAttribute("position", threads);
  wires.boundingSphere = new T.Sphere(new T.Vector3(0, 1.49, 0), 1.15);
  stage.add(
    new T.LineSegments(
      wires,
      new T.LineBasicMaterial({ color: 0xffdfa8, transparent: true, opacity: 0.46, depthWrite: false }),
    ),
  );
  const depths = { petrel: -0.156, butterfly: -0.081, parasol: 0.028, tabby: 0.036, bird: 0.169 };
  let count = 0;
  const actors = p.cards.map(({ object, cell, w, h }) => {
    // The paw grips the parasol, so those two pieces share one wire.
    const i = object.asset === "tabby" ? -1 : count++;
    const z = depths[object.asset];
    const card = p.sheet(stage, cell, 0, 0, z, w * unit, h * unit);
    return (time) => {
      const { x, y, r, s } = stagePose(object, time);
      const u = (x - 480) * unit,
        v = 1.484 + (270 - y) * unit;
      card.position.set(u, v, z);
      card.rotation.z = (-r * tau) / 360;
      card.scale.setScalar(s);
      if (i < 0) return;
      threads.setXYZ(2 * i, u, v, z - 0.002);
      threads.setXYZ(2 * i + 1, u, object.asset === "petrel" ? 0.94 : 2.025, z - 0.002);
    };
  });
  wires.setDrawRange(0, 2 * count);
  return (time) => {
    for (const move of actors) move(time);
    threads.needsUpdate = true;
  };
}
export function motion(kit, f) {
  const x = 3.92,
    z = -1.54;
  const film = opening(),
    p = prints(film);
  const g = place(f.base, x, 0, z);
  shadow(g);
  cabinet(g, f, p);
  proscenium(g, f, p);
  jetty(g, f);
  crown(g, f);
  const stage = place(kit.group, x, 0, z),
    wheel = crank(stage, f),
    actors = players(stage, p);
  const { key, label } = experiences.motion;
  kit.block(x, z, 2.09, 1.056, 0, 2.39);
  kit.action({ id: "motion", kind: "motion", label: `${label} · ${key}`, x, y: 1.274, z, w: 2.09, h: 2.216, d: 1.056 });
  let time = 0;
  function advance() {
    actors(time);
    wheel.rotation.z = -tau * time * 0.2;
  }
  advance();
  return (dt, reduced) => {
    if (reduced) return;
    time = (time + dt) % film.duration;
    advance();
  };
}
