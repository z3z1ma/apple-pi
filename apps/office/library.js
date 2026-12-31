import * as T from "./graphics.js";
import { workshop, canvas, oak, honey, walnut, jade, vermilion, brass, ink, paper } from "./library-craft.js";
import { stacks } from "./library-stacks.js";
import { moon } from "./library-print.js";
import { windowSeat } from "./library-cat.js";

function banker(kit, f, id) {
  const { box, drum } = f;
  drum(ink, 0, 0.022, 0, 0.24, 0.044, 0.24);
  drum(brass, 0, 0.049, 0, 0.208, 0.024, 0.208);
  drum(brass, 0, 0.209, 0, 0.026, 0.302, 0.026);
  drum(ink, 0, 0.283, 0, 0.046, 0.036, 0.046);
  box(brass, 0, 0.358, 0, 0.438, 0.018, 0.02);
  for (const x of [-0.209, 0.209]) box(brass, x, 0.441, 0, 0.017, 0.18, 0.02);
  const shade = new T.Mesh(
    new T.CylinderGeometry(0.098, 0.098, 0.394, 20, 1, false, 0, Math.PI),
    new T.MeshLambertMaterial({ color: 0x216652 }),
  );
  f.place(shade, 0, 0.508, 0, 0, 0, Math.PI / 2);
  const lamp = new T.Mesh(new T.BoxGeometry(0.38, 0.017, 0.189), new T.MeshBasicMaterial());
  f.place(lamp, 0, 0.495, 0);
  const { ctx, material } = canvas(64, 64);
  const light = ctx.createRadialGradient(32, 32, 1, 32, 32, 31);
  light.addColorStop(0, "#ffdd77be");
  light.addColorStop(1, "#ffbf3900");
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, 64, 64);
  material.transparent = true;
  material.depthWrite = false;
  const spill = f.place(new T.Mesh(new T.PlaneGeometry(1, 1.3), material), 0, 0.002, 0, -Math.PI / 2);
  function set(lit) {
    spill.visible = lit;
    shade.material.emissive.set(lit ? 0x1f7e57 : 0);
    lamp.material.color.set(lit ? 0xffef9e : 0x41564a);
  }
  set(true);
  f.action(
    id,
    () => (spill.visible ? "Switch off reading light" : "Switch on reading light"),
    "light",
    0,
    0.325,
    0,
    0.46,
    0.63,
    0.27,
    {
      run() {
        kit.sound("light");
        set(!spill.visible);
      },
    },
  );
}
function chair(f, id) {
  for (const x of [-0.244, 0.244]) {
    f.box(walnut, x, 0.225, -0.218, 0.044, 0.461, 0.052, -0.18);
    f.box(oak, x, 0.425, 0.225, 0.043, 0.843, 0.056, 0.08);
    f.box(brass, x, 0.41, 0, 0.045, 0.064, 0.48);
  }
  f.soft(jade, 0, 0.437, 0, 0.554, 0.107, 0.51);
  f.soft(oak, 0, 0.768, 0.246, 0.548, 0.167, 0.048, 0.08);
  f.soft(honey, 0, 0.862, 0.255, 0.583, 0.031, 0.061, 0.08);
  f.block(0, 0, 0.565, 0.56, 0.865);
  f.seat(id, 0, 0.485, 0);
}
function folios(f, count) {
  f.shade(0, 0.003, 0, 0.58, 0.56);
  for (let i = 0; i < count; i++) {
    const { box } = f.child((f.random() - 0.5) * 0.044, 0.042 * i, 0, f.random() * 0.42 - 0.21);
    const color = [jade, vermilion, ink, honey][i % 4];
    box(paper, 0, 0.021, 0, 0.239, 0.036, 0.302);
    box(color, -0.121, 0.021, 0, 0.013, 0.042, 0.317);
    for (const y of [0.002, 0.04]) box(color, 0, y, 0, 0.247, 0.004, 0.317);
    box(brass, -0.123, 0.043, 0.1, 0.01, 0.002, 0.019);
    box(brass, 0, 0.043, 0.01, 0.13, 0.002, 0.004);
    box(color, 0.034, 0.02, 0.16, 0.018, 0.002, 0.062);
  }
}
function study(kit, f) {
  const { box, soft, random } = f;
  soft(honey, 0, 0.719, 0, 4.92, 0.122, 1.63);
  box(walnut, 0, 0.607, 0, 4.338, 0.14, 1.14);
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) {
      f.shade(1.99 * a, 0.007, 0.465 * b, 0.533, 0.533);
      box(oak, 1.99 * a, 0.323, 0.465 * b, 0.14, 0.655, 0.14);
      box(brass, 1.99 * a, 0.04, 0.465 * b, 0.15, 0.077, 0.15);
    }
    banker(kit, f.child(1.677 * a, 0.78, 0), `lamp-${a}`);
    folios(f.child(2.112 * a, 0.78, -0.26 * a), 4);
    f.action(
      `pile-${a}`,
      a < 0 ? "Read field notes" : "Review Direction",
      a < 0 ? "observations" : "direction",
      2.112 * a,
      0.868,
      -0.26 * a,
      0.342,
      0.217,
      0.362,
    );
    for (let i = 0; i < 3; i++)
      chair(f.child((i - 1) * 1.2, 0, a * 1.16, (a < 0 ? Math.PI : 0) + random() * 0.14 - 0.07), `desk-${a}-${i}`);
  }
  for (let i = 0; i < 128; i++)
    box(
      i % 3 ? 0xe2a763 : 0xffcb87,
      random() * 4.15 - 2.075,
      0.78,
      (random() - 0.5) * 1.371,
      0.12 + random() * 0.461,
      0.0008,
      0.003,
    );
  f.block(0, 0, 4.87, 1.61, 0.78);
}
function armchair(f, id, fabric) {
  for (const x of [-0.351, 0.351]) {
    f.box(walnut, x, 0.145, 0, 0.084, 0.295, 0.714);
    f.soft(oak, x, 0.289, 0, 0.141, 0.072, 0.798);
    f.soft(fabric, x, 0.488, 0.018, 0.164, 0.382, 0.754, 0.04);
    f.soft(honey, x, 0.655, 0.013, 0.161, 0.06, 0.755, 0.04);
  }
  f.soft(fabric, 0, 0.285, 0, 0.814, 0.145, 0.741);
  f.soft(fabric, 0, 0.401, -0.058, 0.637, 0.143, 0.626, 0.05);
  f.soft(fabric, 0, 0.678, 0.312, 0.799, 0.767, 0.172, 0.16);
  f.soft(fabric, 0, 0.754, 0.217, 0.641, 0.542, 0.142, 0.16);
  f.soft(fabric === jade ? vermilion : jade, 0.107, 0.602, 0.086, 0.341, 0.279, 0.147, 0.255, 0, -0.305);
  f.seat(id, 0, 0.462, -0.05);
  f.shade(0, 0.032, 0, 1.62, 1.66);
  f.block(0, 0, 0.865, 0.876, 1.061);
}
function lounge(kit, f) {
  const { drum, child } = f;
  for (const [diameter, color, height] of [
    [5.23, 0x783633, 0.011],
    [5.13, vermilion, 0.014],
    [4.97, 0xf5bb78, 0.017],
    [4.89, 0x23484c, 0.019],
    [4.68, 0x47716b, 0.021],
    [3.32, 0x558177, 0.024],
  ]) {
    drum(color, 0, height, 0, diameter, 0.005, diameter * 0.87);
  }
  for (let j = 0; j < 36; j++) {
    const a = (j * Math.PI) / 18;
    child(Math.sin(a) * 2.25, 0.026, Math.cos(a) * 1.94, a).box(0x92a07d, 0, 0, 0, 0.088, 0.003, 0.088, 0, 0.785);
  }
  for (const a of [0, 2.04, -2.04])
    armchair(child(Math.sin(a) * 1.55, 0, Math.cos(a) * 1.5, a), `arm-${a}`, a ? jade : 0xe4ac6b);
  drum(walnut, 0, 0.216, 0, 0.651, 0.41, 0.651);
  drum(honey, 0, 0.438, 0, 1.35, 0.071, 1.35);
  drum(brass, 0, 0.411, 0, 1.356, 0.009, 1.356);
  f.shade(0, 0.032, 0, 1.78, 1.78);
  f.block(0, 0, 1.15, 1.15, 0.47);
  folios(child(0.22, 0.474, 0.086, 0.2), 3);
  f.action("sketches", "Leaf through ideas", "ideas", 0.22, 0.56, 0.086, 0.374, 0.195, 0.344);
  const cup = child(-0.217, 0.474, 0.11);
  cup.drum(paper, 0, 0.01, 0, 0.217, 0.021, 0.217);
  cup.drum(jade, 0, 0.081, 0, 0.146, 0.133, 0.146);
  cup.drum(0x903e24, 0, 0.149, 0, 0.129, 0.006, 0.129);
  cup.action("tea", "Sip roasted green tea", "drink", 0, 0.104, 0, 0.211, 0.204, 0.211, {
    run() {
      kit.sound("sip");
      return "Hōjicha · Toasted barley and caramel.";
    },
  });
}
function tree(f) {
  const { drum, box, random } = f;
  drum(0xb6613e, 0, 0.336, 0, 0.63, 0.656, 0.63);
  drum(0xf2ac68, 0, 0.63, 0, 0.663, 0.086, 0.663);
  drum(walnut, 0, 0.677, 0, 0.581, 0.014, 0.581);
  box(walnut, 0, 1.264, 0, 0.084, 1.26, 0.084, 0, 0, -0.144);
  for (let i = 0; i < 11; i++) {
    const t = f.child(0.055, 1.126 + i * 0.103, 0, 2.39 * i);
    t.box(0x7a5836, 0, 0.183, 0.211, 0.027, 0.62, 0.033, 0.882);
    for (let j = 0; j < 10; j++) {
      const leaf = t.child(0, 0.363, 0.425, random() * 6.28);
      leaf.shape(
        "leaf",
        [0x365742, 0x728e43, 0x97b74f, 0x496f44][j % 4],
        0,
        random() * 0.185,
        0.128,
        0.155,
        0.11,
        0.401,
        random() - 0.3,
        0.15,
        random(),
      );
    }
  }
  f.block(0, 0, 0.635, 0.635, 2.25);
}
function pendants(frame) {
  for (const x of [-4.75, 4.75]) {
    for (const [offset, y, width] of [
      [-1.25, 2.745, 0.71],
      [0.092, 3.09, 0.945],
      [1.25, 2.523, 0.582],
    ]) {
      const t = frame(x + offset, 0, 3.862);
      t.drum(ink, 0, (4.55 + y) / 2, 0, 0.014, 4.55 - y, 0.014);
      t.shape("silk", 0xffe5a6, 0, y, 0, width, width * 0.82, width);
      for (const side of [-1, 1]) t.drum(walnut, 0, y + side * width * 0.387, 0, width * 0.331, 0.037, width * 0.331);
    }
  }
}
export function library(kit) {
  const { frame, finish } = workshop(kit);
  const refresh = stacks(kit, frame);
  const center = frame(0, 0, -6.2);
  moon(kit, center);
  const purr = windowSeat(kit, center);
  for (const side of [-1, 1]) {
    tree(frame(side * 7.98, 0, 5.81));
    tree(frame(side * 7.991, 0, -2.331));
  }
  study(kit, frame(-4.75, 0, 3.92));
  lounge(kit, frame(4.73, 0, 3.92));
  pendants(frame);
  finish();
  return (state) => {
    purr(state);
    refresh(state.data);
  };
}
