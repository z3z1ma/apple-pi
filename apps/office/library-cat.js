import * as T from "./graphics.js";
import { workshop, ink, brass, jade, paper, walnut, honey, vermilion } from "./library-craft.js";
const marmalade = 0xf19444,
  russet = 0xa74929;

function pet(parent, x, y, z, build) {
  const group = new T.Group();
  parent.add(group);
  group.position.set(x, y, z);
  const { frame, finish } = workshop({ group });
  build(frame());
  finish();
  return group;
}
function tabby({ oval }) {
  oval(marmalade, 0, 0.126, -0.04, 0.61, 0.296, 0.392);
  oval(paper, 0.07, 0.068, 0.045, 0.467, 0.126, 0.28);
  for (let i = 0; i < 4; i++)
    oval(russet, 0.145 - i * 0.083, 0.254, -0.043, 0.043, 0.038, 0.157, 0.14, 0, i * 0.09 - 0.08);
  for (const x of [-0.026, 0.106]) oval(paper, x, 0.041, 0.193, 0.101, 0.084, 0.127);
}
function face({ oval }) {
  oval(marmalade, 0, 0, 0, 0.293, 0.255, 0.23);
  for (const side of [-1, 1]) {
    oval(marmalade, 0.088 * side, 0.084, -0.017, 0.075, 0.172, 0.076, 0.03, 0, -side * 0.37);
    oval(0xe96055, 0.088 * side, 0.105, 0.011, 0.04, 0.104, 0.021, 0.05, 0, -side * 0.37);
    oval(paper, 0.036 * side, -0.04, 0.089, 0.103, 0.083, 0.068);
    oval(russet, 0.026 * side, 0.08, 0.081, 0.016, 0.072, 0.021, -0.61, 0, -side * 0.1);
    for (const a of [-1, 1]) {
      oval(ink, (0.056 + a * 0.011) * side, 0.004, 0.108, 0.03, 0.009, 0.012, 0, 0, -0.38 * side * a);
      oval(paper, 0.112 * side, -0.045 + a * 0.013, 0.113, 0.099, 0.003, 0.004, 0, 0, side * a * 0.18);
    }
  }
  oval(0x824141, 0, -0.029, 0.127, 0.029, 0.018, 0.013);
  oval(vermilion, 0, -0.099, 0, 0.236, 0.034, 0.198);
  oval(brass, 0, -0.12, 0.092, 0.033, 0.035, 0.033);
}
function tail({ oval }) {
  for (let i = 0; i < 10; i++)
    oval(
      [marmalade, russet][i % 2],
      0.035 * i,
      0.016 * Math.sin(i * 0.48),
      0.025 * i - 0.002 * i * i,
      0.116,
      0.069,
      0.077,
    );
  oval(paper, 0.351, -0.008, 0.048, 0.086, 0.061, 0.076);
}
export function windowSeat(kit, f) {
  f.box(walnut, 0, 0.21, 0.7, 3.16, 0.367, 0.747);
  f.box(honey, 0, 0.389, 0.7, 3.22, 0.069, 0.802);
  for (const x of [-1, 0, 1]) f.soft(jade, x, 0.47, 0.7, 0.991, 0.131, 0.719);
  f.block(0, 0.7, 3.2, 0.8, 0.535);
  for (const x of [-1, 1]) f.seat(`moon-${x}`, x, 0.53, 0.82, Math.PI);
  const petBed = f.child(0, 0.535, 0.76, -0.3);
  petBed.soft(vermilion, 0, 0.034, 0, 0.81, 0.105, 0.57);
  petBed.soft(0xe9a656, 0, 0.062, 0, 0.783, 0.091, 0.546);
  const cat = f.place(new T.Group(), 0, 0.635, 0.76, 0, -0.3);
  const body = pet(cat, 0, 0, 0, tabby),
    head = pet(cat, 0.173, 0.18, 0.126, face),
    tip = pet(cat, -0.246, 0.058, 0.176, tail);
  let rub = 0;
  f.action("cat", "Pet Mikan", "cat", 0, 0.806, 0.83, 0.76, 0.43, 0.53, {
    run() {
      rub = 4;
      kit.sound("purr");
      return "Mikan purrs.";
    },
  });
  return ({ dt, time, reduced }) => {
    if (reduced) time = 0;
    rub = Math.max(rub - dt, 0);
    const lift = reduced ? 0 : Math.min(1, rub, (4 - rub) * 3);
    body.scale.y = 1 + Math.sin(time * 2.67) * 0.034;
    head.position.y = 0.174 + lift * 0.113 + Math.sin(time * 2.67) * 0.004;
    head.rotation.set(0.22 - 0.58 * lift, 0.29 + lift * 0.43 * Math.sin(time * 3), -0.178 + lift * 0.176);
    tip.rotation.y = -0.128 - 0.16 * Math.sin(time * 1.56) - lift * 0.39;
    tip.rotation.z = 0.23 * lift * (1 + Math.cos(time * 6));
  };
}
