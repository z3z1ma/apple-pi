import { dispatchFixture } from "./dispatch-fixture.js";
import { switchboard } from "./ops-switch.js";
import { recorder } from "./ops-recorder.js";
import { charts } from "./ops-charts.js";
import { foliage, inlay, detailing } from "./ops-finish.js";
import { model, part, pose, ink, iron, jade, brass, flame, paper } from "./ops-model.js";
import { vault } from "./ops-vault.js";
import { orrery } from "./ops-orrery.js";
import { titles } from "./places.js";

function viewer(m, g, x, y, z, w, kind) {
  const { box, strip, kit } = m,
    h = (w * 9) / 16,
    edge = w * 0.018;
  box(g, iron, x, y, z - edge * 1.36, w + edge * 1.84, h + edge * 1.83, edge * 2.3, edge * 0.48);
  box(g, ink, x, y, z - edge * 0.29, w + edge * 2, h + edge * 2, edge * 0.5, edge * 0.21);
  strip(g, 0xbbffdf, x + w * 0.462, y - h / 2 - edge * 0.5, z - edge * 0.025, edge * 0.95, edge * 0.17, edge * 0.045);
  // A thin, continuous brass gasket around the glass.
  for (const s of [-1, 1]) {
    box(g, brass, x, y + s * (h * 0.5 + edge * 0.19), z, w + 0.6 * edge, 0.22 * edge, 0.09 * edge);
    box(g, brass, x + s * (w * 0.5 + edge * 0.19), y, z, 0.22 * edge, h + 0.6 * edge, 0.09 * edge);
  }
  kit.display({
    ...pose(g, x, y, z),
    id: `monitor-${kind}`,
    label: titles[kind],
    paint: charts[kind],
    kind,
    w,
    h,
    frontOnly: true,
  });
}
function videoWall(m, side, kind) {
  const { box, strip, root, kit } = m;
  const w = 4.84,
    pitch = 5.116,
    yaw = -side * 0.393;
  const x = (side * pitch * (1 + Math.cos(yaw))) / 2,
    z = -6.32 + (Math.abs(Math.sin(yaw)) * pitch) / 2;
  const g = part(root, x, 0, z, yaw);
  m.shade(g, 0, 0.11, pitch * 1.42, 1.43);
  kit.block(x, z, pitch, 0.65, yaw, 4.12);
  box(g, ink, 0, 2.065, -0.21, pitch, 4.13, 0.205);
  // The three instruments share the recorder’s fluted plinth and dial scale.
  for (let i = -17; i <= 17; i++) {
    const tick = i % 5 === 0;
    box(g, iron, i * 0.145, 0.31, -0.069, 0.064, 0.405, 0.086);
    box(g, tick ? brass : paper, i * 0.145, 0.774, -0.092, tick ? 0.032 : 0.018, tick ? 0.247 : 0.09, 0.051);
  }
  for (const s of [-1, 1]) {
    box(g, paper, s * 2.497, 2.237, 0.025, 0.078, 3.404, 0.104, 0.032);
    box(g, brass, s * 2.497, 1.014, 0.079, 0.078, 0.342, 0.033);
  }
  box(g, ink, 0, 0.063, 0, pitch, 0.123, 0.534);
  box(g, brass, 0, 0.526, 0.085, pitch, 0.047, 0.395);
  strip(g, 0xffca82, 0, 0.477, 0.175, pitch, 0.027, 0.037);
  box(g, iron, 0, 4.104, -0.027, pitch, 0.09, 0.4);
  strip(g, 0xffe7b1, 0, 4.037, 0.111, pitch, 0.051, 0.04);
  viewer(m, g, 0, 2.525, 0.153, w, kind);
}
function chair(m, g) {
  const { kit, post, box, orb } = m;
  const { x, y, z, yaw } = pose(g, 0, 0.466, 0.94);
  kit.block(x, z, 0.64, 0.61, yaw, 1.063);
  kit.seat(`pilot-${Math.sign(x)}`, x, y, z, yaw);
  const base = part(g, 0, 0, 0.94);
  for (let i = 0; i < 5; i++) {
    const arm = part(base, 0, 0, 0, i * Math.PI * 0.4);
    box(arm, iron, 0, 0.122, 0.157, 0.044, 0.041, 0.32, 0.009).rotation.x = 0.17;
    post(arm, ink, 0, 0.054, 0.303, 0.041, 0.092);
  }
  post(base, ink, 0, 0.248, 0, 0.062, 0.329);
  post(base, brass, 0, 0.302, 0, 0.065, 0.041);
  box(base, ink, 0, 0.375, 0.017, 0.521, 0.086, 0.508, 0.041);
  box(base, flame, 0, 0.437, 0, 0.541, 0.102, 0.49, 0.049);
  box(base, iron, 0, 0.583, 0.244, 0.087, 0.422, 0.064, 0.021).rotation.x = 0.18;
  for (const sign of [-1, 1]) {
    box(base, iron, sign * 0.289, 0.516, 0.033, 0.036, 0.254, 0.036, 0.011);
    box(base, 0x9b5841, sign * 0.289, 0.645, 0.044, 0.069, 0.046, 0.282, 0.022);
  }
  const back = part(base, 0, 0.78, 0.246);
  back.rotation.x = 0.185;
  box(back, 0x953c31, 0, 0, 0.039, 0.511, 0.599, 0.091, 0.044);
  box(back, flame, 0, 0, -0.021, 0.508, 0.576, 0.107, 0.046);
  for (let i = 0; i < 4; i++) box(back, 0xba4930, 0, 0.195 - 0.125 * i, -0.075, 0.438, 0.006, 0.004);
  orb(back, brass, 0, 0.137, 0.078, 0.025);
}
function input(m, g, x, kind) {
  const { kit, box, orb } = m;
  box(g, ink, x, 0.792, 0.196, 0.731, 0.015, 0.338, 0.007);
  const keys = part(g, x - 0.069, 0, 0.209);
  box(keys, iron, 0, 0.821, 0, 0.467, 0.044, 0.176, 0.01);
  m.detail.keys(keys);
  for (let row = 0; row < 5; row++) {
    const y = 0.847 - row * 0.001;
    for (let i = 0; i < 14; i++) {
      if (row === 4 && i > 2 && i < 10) continue;
      const accent = i === 13 || (!row && !i);
      const tone = accent ? flame : row === 4 ? brass : paper;
      box(keys, tone, (i - 6.5) * 0.031, y, (row - 2) * 0.03, 0.028, 0.016, 0.026);
    }
  }
  box(keys, paper, -0.0155, 0.843, 0.06, 0.214, 0.016, 0.026);
  orb(g, paper, x + 0.253, 0.809, 0.23, 0.048).scale.set(0.79, 0.62, 1.32);
  box(g, iron, x + 0.253, 0.838, 0.218, 0.008, 0.009, 0.017);
  kit.action({
    ...pose(g, x, 0.831, 0.2),
    w: 0.715,
    h: 0.107,
    d: 0.313,
    id: `keys-${kind}`,
    label: titles[kind],
    kind,
  });
}
function desk(m, side, device, kinds) {
  const { kit, root, box, path, strip } = m;
  const x = side * 3.72,
    z = -2.485,
    yaw = -side * 0.169;
  const g = part(root, x, 0, z, yaw);
  m.detail.grain(g);
  m.shade(g, 0, 0, 4.89, 2.32);
  m.shade(g, 0, 0.94, 1.45, 1.45);
  kit.block(x, z, 3.266, 1.031, yaw, 0.785);
  const screen = pose(g, 0, 0, -0.21);
  kit.block(screen.x, screen.z, 2.12, 0.085, yaw, 1.48);
  box(g, ink, 0, 0.691, 0, 3.196, 0.081, 0.977, 0.034);
  box(g, 0xe4a762, 0, 0.754, 0, 3.266, 0.057, 1.031, 0.026);
  for (const s of [-1, 1]) {
    m.shade(g, s * 1.278, 0, 1.22, 1.69);
    box(g, iron, s * 1.278, 0.362, 0, 0.45, 0.679, 0.866, 0.032);
    box(g, 0x193754, s * 1.278, 0.39, 0.432, 0.408, 0.539, 0.036, 0.015);
    m.detail.badge(g, s * 1.278, 0.394, 0.453, 0.298);
    box(g, brass, s * 1.278, 0.598, 0.466, 0.156, 0.025, 0.045, 0.011);
    const center = s * 0.535;
    box(g, ink, center, 0.799, -0.249, 0.396, 0.038, 0.273, 0.017);
    box(g, iron, center, 0.991, -0.323, 0.073, 0.361, 0.086, 0.015);
    path(
      g,
      ink,
      [
        [center + 0.19, 1.21, -0.291],
        [center + 0.24, 1.08, -0.344],
        [center + 0.17, 0.866, -0.382],
        [center, 0.792, -0.41],
      ],
      0.009,
    );
    viewer(m, g, center, 1.163, -0.182, 0.993, kinds[(s + 1) / 2]);
    input(m, g, center, kinds[(s + 1) / 2]);
  }
  box(g, ink, 0, 0.565, -0.33, 2.7, 0.24, 0.139);
  strip(g, 0xffc173, 0, 0.669, 0.476, 2.264, 0.014, 0.015);
  chair(m, g);
  device.panel(g, side);
  tea(m, g, side);
}
function tea({ kit, post, box }, g, side) {
  const x = side * 1.281;
  box(g, 0x415156, x, 0.791, 0.206, 0.264, 0.013, 0.226, 0.005);
  post(g, paper, x, 0.878, 0.204, 0.087, 0.162, 0.069);
  post(g, 0x805333, x, 0.96, 0.204, 0.077, 0.003);
  post(g, jade, x, 0.835, 0.204, 0.076, 0.039, 0.074);
  kit.action({
    ...pose(g, x, 0.887, 0.206),
    w: 0.241,
    h: 0.229,
    d: 0.214,
    id: `tea-${side}`,
    label: "Sip roasted tea",
    kind: "drink",
    run() {
      kit.sound("sip");
      return "Hōjicha · Toasted rice and cedar";
    },
  });
}
export function ops(kit) {
  const m = { ...model(kit), detail: detailing() },
    device = orrery(m);
  videoWall(m, -1, "hosts");
  videoWall(m, 0, "usage");
  videoWall(m, 1, "services");
  desk(m, -1, device, ["work", "agents"]);
  desk(m, 1, device, ["commands", "decisions"]);
  const racks = vault(m),
    transport = recorder(m),
    exchange = switchboard(m),
    dispatch = dispatchFixture(m);
  inlay(m);
  foliage(m, -1);
  foliage(m, 1);
  m.finish();
  return (state) => {
    device.tick(state);
    racks(state);
    transport(state);
    exchange(state);
    dispatch(state);
  };
}
