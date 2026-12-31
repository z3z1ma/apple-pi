import { workshop, part, ink, jade, leaf, oak, honey, walnut, brass, paper, red } from "./cafe-craft.js";
import { prints } from "./cafe-print.js";
import { counter, records, soda } from "./cafe-counter.js";

function lamp({ room, round, glow }, x, z, length, r) {
  const y = 4.5 - length,
    g = part(room, x, y, z);
  round(g, ink, 0, length * 0.5, 0, 0.012, length, 0.012, 6);
  round(g, brass, 0, 0.21, 0, 0.05, 0.22);
  round(g, ink, 0, 0.125, 0, r * 0.3, 0.26, r, 24);
  round(g, brass, 0, -0.008, 0, r, 0.025, r, 24);
  round(g, glow, 0, -0.025, 0, r * 0.96, 0.016, r * 0.96, 24);
  round(g, glow, 0, -0.058, 0, r * 0.64, 0.062, r * 0.53);
}
function shelves(k, x) {
  const { room, box, round, random } = k,
    g = part(room, x, 0, -6.4);
  box(g, walnut, 0, 1.9, 0, 2.55, 2.8, 0.15);
  for (const side of [-1, 1]) box(g, honey, side * 1.24, 2.1, 0.23, 0.065, 2.4, 0.47);
  for (let row = 0; row < 4; row++) {
    const y = 1.07 + row * 0.59;
    box(g, oak, 0, y, 0.24, 2.46, 0.062, 0.47);
    box(g, k.glow, 0, y - 0.038, 0.42, 2.34, 0.012, 0.03);
    for (let i = 0; i < 7; i++) {
      const cx = (i - 3) * 0.34,
        h = 0.22 + random() * 0.2;
      if (row % 2) {
        round(g, i % 2 ? jade : ink, cx, y + 0.03 + h * 0.5, 0.28, 0.133, h, 0.133, 10);
        round(g, brass, cx, y + h + 0.04, 0.28, 0.138, 0.03, 0.138, 10);
        box(g, paper, cx, y + 0.04 + h * 0.5, 0.41, 0.12, 0.09, 0.01);
      } else {
        box(g, [red, paper, jade, honey][(row + i) % 4], cx, y + 0.03 + h * 0.5, 0.25, 0.285, h, 0.16);
        box(g, ink, cx, y + h + 0.03, 0.25, 0.288, 0.025, 0.164);
        box(g, brass, cx, y + 0.03 + h * 0.5, 0.331, 0.19, 0.059, 0.01);
      }
    }
  }
}
function backbar(k) {
  const { kit, room, box, round, random, occlusion } = k;
  kit.block(0, -6.15, 14.7, 1.06);
  box(room, walnut, 0, 0.5, -6.14, 14.68, 1, 0.88);
  box(room, honey, 0, 1, -6.12, 14.76, 0.09, 1);
  for (let i = -8; i <= 8; i++) {
    const x = i * 0.85;
    box(room, i % 2 ? jade : 0x276867, x, 0.55, -5.69, 0.83, 0.77, 0.055);
    box(room, brass, x, 0.86, -5.65, 0.18, 0.025, 0.05);
  }
  box(room, walnut, 0, 2.37, -6.59, 7.76, 2.06, 0.15);
  box(room, brass, 0, 2.37, -6.51, 7.66, 1.96, 0.03);
  for (const x of [-5.3, 5.3]) shelves(k, x);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 8; i++) {
      const x = (i * 0.27 + 1.7) * side,
        y = 1.045 + 0.145;
      round(room, i % 3 ? paper : jade, x, y, -5.96, 0.093, 0.29, 0.08, 10);
      round(room, ink, x, y + 0.17, -5.96, 0.082, 0.05, 0.082, 10);
    }
    for (let i = 0; i < 6; i++) {
      const x = (0.12 + i * 0.24) * side;
      for (let j = 0; j < 2 + random() * 2; j++)
        round(room, i % 2 ? paper : jade, x, 1.09 + j * 0.074, -5.98, 0.1, 0.09, 0.075, 10);
    }
  }
  occlusion(room, 0, 0, -5.6, 19, 1.46);
}
function bar(k) {
  const { kit, room, box, occlusion, random, round } = k;
  kit.block(0, -2.97, 7.7, 1.36, 0, 1.02);
  box(room, ink, 0, 0.47, -2.97, 7.48, 0.94, 1.16);
  for (let i = -37; i <= 37; i++) {
    const color = [oak, 0xcd8349, 0xdd995a][Math.floor(random() * 3)];
    box(room, color, i * 0.1, 0.503, -2.383, 0.09, 0.86, 0.057);
  }
  for (const side of [-1, 1]) {
    box(room, oak, side * 3.745, 0.503, -2.97, 0.08, 0.86, 1.225);
    box(room, brass, side * 3.6, 0.23, -2.24, 0.034, 0.034, 0.25);
  }
  box(room, walnut, 0, 0.94, -2.97, 7.64, 0.064, 1.32);
  box(room, honey, 0, 0.988, -2.97, 7.71, 0.064, 1.36, 0.018);
  box(room, k.glow, 0, 0.917, -2.331, 7.54, 0.012, 0.018);
  for (let x = -3; x <= 3; x++) occlusion(room, x, 0, -2.32, 2.97, 1.08);
  for (let i = 0; i < 125; i++) {
    const w = 0.08 + random() * 0.5;
    box(
      room,
      i % 2 ? 0xe4a464 : 0xf4ba7a,
      (random() - 0.5) * (7.6 - w),
      1.0203,
      -2.97 + (random() - 0.5) * 1.29,
      w,
      0.0003,
      0.002 + random() * 0.005,
    );
  }
  round(room, brass, 0, 0.23, -2.14, 0.024, 7.33).rotation.z = Math.PI / 2;
  occlusion(room, 0, 0, -2.79, 11, 2.74);
  box(room, walnut, -2.23, 2.37, -3.419, 1.61, 1.27, 0.126, 0.035);
  for (const x of [-2.88, -1.58]) round(room, ink, x, 3.7, -3.42, 0.015, 1.58);
  for (const x of [-3.35, -0.75, 1.3, 3.35]) lamp(k, x, -2.9, 1.79, 0.32);
}
function leaves(k, g, height, count) {
  const { oval, rod, random } = k;
  for (let i = 0; i < count; i++) {
    const a = i * 2.4,
      t = height * (0.3 + 0.7 * random()),
      x = 0.22 * t * Math.cos(a),
      z = 0.22 * t * Math.sin(a);
    rod(g, 0x557443, [0, 0, 0], [x, t * 0.7, z], 0.008 * height);
    const b = part(g, x, t * 0.7, z, -a);
    const frond = oval(
      b,
      [jade, 0x366f48, leaf, 0x8fa64b][i % 4],
      0.13 * t,
      0.08 * t,
      0,
      0.255 * t,
      0.035 * t,
      0.096 * t,
      6,
    );
    frond.rotation.z = 0.1 + random() * 0.9;
  }
}
function plant(k, x, z, index) {
  const { room, kit, occlusion, round, oval, mobile, timers } = k;
  kit.block(x, z, 0.73, 0.73, 0, 0.7);
  occlusion(room, x, 0, z, 1.62, 1.62);
  round(room, paper, x, 0.31, z, 0.387, 0.62, 0.29);
  round(room, oak, x, 0.58, z, 0.4, 0.09);
  round(room, walnut, x, 0.632, z, 0.36, 0.03);
  const bush = mobile(x, 0.64, z),
    buds = mobile(x, 0.64, z);
  leaves(k, bush, 1.62, 20);
  for (let i = 0; i < 8; i++) {
    const y = 0.8 + 0.55 * Math.sin(i * 13),
      stem = part(buds, 0.36 * Math.cos(i * 2.4), y, 0.36 * Math.sin(i * 2.4));
    k.rod(stem, leaf, [0, -y, 0], [0, 0, 0], 0.008);
    for (let j = 0; j < 4; j++)
      oval(
        stem,
        i % 2 ? red : brass,
        0.045 * Math.cos(j * 1.57),
        0.03,
        0.045 * Math.sin(j * 1.57),
        0.05,
        0.074,
        0.05,
        6,
      );
  }
  let open = 0,
    water = false;
  buds.visible = false;
  kit.action({
    id: `water${index}`,
    kind: "drink",
    x,
    z,
    y: 1,
    w: 1,
    h: 2,
    d: 1,
    label: () => (water ? "Prune the blooms" : "Water the oxalis"),
    run() {
      water = !water;
      kit.sound(water ? "pour" : "crunch");
      return water ? "A flush of flowers." : "New shoots for tomorrow.";
    },
  });
  timers.push(({ time, dt, reduced }) => {
    open += (Number(water) - open) * Math.min(1, dt * 2);
    bush.rotation.z = reduced ? 0 : 0.024 * Math.sin(time + index);
    buds.visible = open > 0.005;
    buds.scale.setScalar(open);
    buds.rotation.z = bush.rotation.z;
  });
}
function chair(k, x, z, yaw, id) {
  const { kit, room, box, occlusion, rod } = k,
    g = part(room, x, 0, z, yaw);
  kit.block(x, z, 0.54, 0.53, yaw, 0.83);
  kit.seat(`chair${id}`, x, 0.465, z, yaw);
  occlusion(g, 0, 0, 0, 0.96, 0.95);
  box(g, oak, 0, 0.395, 0, 0.56, 0.06, 0.52, 0.028);
  box(g, jade, 0, 0.435, 0, 0.535, 0.063, 0.487, 0.03);
  for (const side of [-1, 1]) {
    rod(g, walnut, [side * 0.235, 0.01, -0.225], [side * 0.18, 0.39, -0.146], 0.027);
    rod(g, walnut, [side * 0.24, 0.01, 0.206], [side * 0.195, 0.83, 0.24], 0.025);
  }
  box(g, honey, 0, 0.774, 0.254, 0.568, 0.15, 0.071, 0.034).rotation.x = 0.12;
}
function communal(k) {
  const { kit, room, box, occlusion } = k;
  kit.block(-5.5, 4, 3.6, 1.3, 0, 0.77);
  occlusion(room, -5.5, 0, 4, 5.5, 3.23);
  box(room, honey, -5.5, 0.736, 4, 3.6, 0.068, 1.3, 0.022);
  box(room, walnut, -5.5, 0.695, 4, 3.52, 0.024, 1.22);
  for (const x of [-6.84, -4.16]) {
    box(room, ink, x, 0.35, 4, 0.09, 0.7, 0.92);
    box(room, brass, x, 0.07, 4, 0.105, 0.08, 0.96);
    lamp(k, x, 4, 1.98, 0.395);
  }
  for (let i = 0; i < 4; i++)
    for (const side of [-1, 1]) chair(k, -6.85 + i * 0.9, 4 + side * 0.97, side === 1 ? 0 : Math.PI, `${i}.${side}`);
}
function couch(k, x, z, side) {
  const { room, kit, box, occlusion } = k,
    yaw = side === 1 ? Math.PI / 2 : -Math.PI / 2,
    g = part(room, x, 0, z, yaw);
  kit.block(x, z, 2.87, 0.91, yaw, 0.95);
  occlusion(g, 0, 0.039, 0, 4.15, 1.95);
  box(g, walnut, 0, 0.18, 0, 2.84, 0.22, 0.84, 0.05);
  box(g, jade, 0, 0.59, 0.323, 2.85, 0.78, 0.24, 0.102);
  for (const end of [-1, 1]) box(g, jade, end * 1.34, 0.43, 0, 0.185, 0.59, 0.9, 0.084);
  for (let i = -1; i <= 1; i++) {
    box(g, 0x44857b, i * 0.827, 0.351, -0.089, 0.827, 0.197, 0.72, 0.071);
    box(g, 0x36766c, i * 0.827, 0.704, 0.175, 0.818, 0.49, 0.18, 0.086).rotation.x = 0.14;
    kit.seat(`lounge${side}.${i}`, x - side * 0.08, 0.45, z - side * i * 0.827, yaw);
  }
  const cushion = box(g, side === 1 ? brass : red, 1, 0.664, -0.065, 0.48, 0.446, 0.192, 0.095);
  cushion.rotation.set(0.18, -0.43, -0.29);
}
function lounge(k) {
  const { room, kit, box, occlusion, round } = k;
  box(room, 0xc66842, 5.5, 0.012, 4, 4.61, 0.021, 3.89, 0.01);
  box(room, 0xffc677, 5.5, 0.024, 4, 4.46, 0.008, 3.75);
  box(room, 0xb85737, 5.5, 0.031, 4, 4.39, 0.007, 3.68);
  for (const side of [-1, 1]) {
    couch(k, 5.5 + side * 1.64, 4, side);
    for (let i = 0; i < 3; i++)
      box(room, i === 1 ? honey : paper, 5.5, 0.036, 4 + side * (1.52 + i * 0.07), 4.17, 0.004, 0.03);
  }
  kit.block(5.5, 4, 1.05, 1.86, 0, 0.449);
  occlusion(room, 5.5, 0.038, 4, 1.8, 2.65);
  box(room, walnut, 5.5, 0.406, 4, 1.07, 0.083, 1.88, 0.041);
  box(room, honey, 5.5, 0.449, 4, 1.055, 0.012, 1.85);
  for (const z of [3.4, 4.6]) round(room, ink, 5.5, 0.185, z, 0.232, 0.37, 0.285);
  for (let i = 0; i < 3; i++) {
    const book = part(room, 5.72, 0.478 + i * 0.049, 4.47, i * 0.157);
    box(book, paper, 0, 0, 0, 0.22, 0.04, 0.3);
    box(book, [red, jade, ink][i], 0, 0.022, 0, 0.236, 0.005, 0.312);
    box(book, honey, 0, 0.025, 0.038, 0.16, 0.003, 0.023);
  }
  round(room, paper, 5.32, 0.54, 3.48, 0.091, 0.17, 0.078);
  leaves(k, part(room, 5.32, 0.62, 3.48), 0.31, 9);
  lamp(k, 5.5, 4, 1.78, 0.53);
}
function correspondence(k) {
  const { room, box, kit } = k;
  kit.block(2.95, -2.95, 1.39, 0.21, 0, 1.85);
  box(room, walnut, 2.95, 1.46, -2.95, 1.48, 0.91, 0.11, 0.045);
  box(room, brass, 2.95, 1.46, -2.89, 1.415, 0.845, 0.023, 0.009);
  kit.display({
    kind: "inbox",
    id: "post",
    label: "Read correspondence",
    x: 2.95,
    y: 1.46,
    z: -2.873,
    w: 1.38,
    h: 0.81,
  });
}
export function cafe(kit) {
  const k = workshop(kit);
  prints(k.room, k.random);
  backbar(k);
  bar(k);
  counter(k);
  records(k);
  soda(k);
  communal(k);
  lounge(k);
  correspondence(k);
  [
    [-8, 2.23],
    [8, 5.72],
    [-2.99, 2.25],
    [7.95, -2.74],
  ].forEach(([x, z], i) => plant(k, x, z, i));
  return k.finish();
}
