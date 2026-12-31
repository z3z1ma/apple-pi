import * as T from "./graphics.js";
import { part, paint, brass, ink, paper, flame, pose, decal } from "./ops-model.js";

const bands = 3,
  perBand = 24,
  capacity = perBand * bands;
const modes = [
  ["agents", "Running agents", 0x85ffe0],
  ["commands", "Recent commands", 0xffb38b],
  ["decisions", "Decision sample", 0xc8beff],
];
const circle = Math.PI * 2;
function orbit(m, pivot, radius, slope) {
  const ring = part(pivot, 0, 0, 0);
  ring.rotation.x = slope;
  m.add(ring, brass, new T.TorusGeometry(radius, 0.034, 6, 96), 0, 0, 0).rotation.x = Math.PI / 2;
  m.add(ring, 0xffde99, new T.TorusGeometry(radius - 0.01, 0.009, 5, 96), 0, -0.031, 0, true).rotation.x = Math.PI / 2;
  for (let i = 0; i < perBand; i++) {
    const angle = (i * circle) / perBand;
    m.box(
      ring,
      i % 6 ? ink : flame,
      Math.sin(angle) * radius,
      0,
      Math.cos(angle) * radius,
      0.029,
      0.08,
      0.113,
    ).rotation.y = angle;
  }
}
function pendant(m) {
  const g = part(m.root, 0, 3.44, 0.34);
  for (let i = 0; i < bands; i++) orbit(m, g, 1.21 + i * 0.611, (i - 1) * 0.228);
  for (let i = 0; i < 6; i++) {
    const angle = (i * circle) / 6;
    const wire = part(g, 0, 0, 0, angle);
    m.box(wire, ink, 0, 0.478, 1.823, 0.013, 0.954, 0.013);
    const tip = Math.cos(angle) * 0.548;
    m.box(wire, brass, 0, (0.96 - tip) * 0.5, 2.381, 0.013, 0.96 + tip, 0.013);
    m.box(wire, brass, 0, 0.635, 1.18, 0.013, 1.27, 0.013);
  }
  m.post(g, ink, 0, 0.58, 0, 0.046, 0.96);
  m.orb(g, 0xffda84, 0, 0, 0, 0.427, true);
  for (let i = -4; i <= 4; i++) {
    const y = i * 0.096,
      r = Math.sqrt(0.428 ** 2 - y * y);
    m.post(g, brass, 0, y, 0, r * 1.025, 0.014);
  }
  m.post(g, ink, 0, -0.42, 0, 0.097, 0.054);
  m.post(g, flame, 0, -0.547, 0, 0.026, 0.234, 0.046);
}
function lights(group) {
  const bulbs = new T.InstancedMesh(new T.IcosahedronGeometry(0.074, 1), new T.MeshBasicMaterial(), capacity);
  group.add(bulbs);
  bulbs.count = 0;
  bulbs.boundingSphere = new T.Sphere(new T.Vector3(0, 3.44, 0.34), 2.6);
  const matrix = new T.Matrix4();
  return (count, phase, color) => {
    bulbs.material.color.setHex(color);
    bulbs.count = Math.min(count, capacity);
    for (let i = 0; i < bulbs.count; i++) {
      const band = i % bands,
        r = 1.21 + band * 0.611,
        a =
          (phase * (band === 1 ? -1 : 1)) / (1 + 0.4 * band) +
          (circle * Math.floor(i / bands)) / Math.ceil((bulbs.count - band) / bands),
        tilt = (band - 1) * 0.228;
      const z = Math.cos(a) * r;
      bulbs.setMatrixAt(
        i,
        matrix.makeTranslation(Math.sin(a) * r, 3.44 - Math.sin(tilt) * z, 0.34 + Math.cos(tilt) * z),
      );
    }
    bulbs.instanceMatrix.needsUpdate = true;
  };
}
function readout(material, mode, count, moving) {
  const c = material.map.image.getContext("2d");
  c.fillStyle = "#122636";
  c.fillRect(0, 0, 768, 188);
  c.fillStyle = "#" + mode[2].toString(16);
  c.font = "bold 54px sans-serif";
  c.fillText(mode[1], 24, 74);
  c.textAlign = "right";
  c.fillText(count === null ? "—" : String(count), 732, 74);
  c.textAlign = "left";
  c.fillStyle = "#fce5b9";
  c.font = "32px monospace";
  c.fillText(
    count === null
      ? "NO READING"
      : `1 PER CARD  /  ${count > capacity ? "FIRST " + capacity : "SHOWN"}  /  ${moving ? "ORBIT" : "STILL"}`,
    24,
    148,
  );
  material.map.needsUpdate = true;
}
function controls(m, g, device, side, cycle, toggle) {
  const { kit, box, post } = m;
  const x = -side * 1.23,
    z = 0.168;
  box(g, ink, x, 0.818, z, 0.542, 0.08, 0.419, 0.027);
  box(g, brass, x, 0.861, z, 0.515, 0.024, 0.382, 0.012);
  const label = decal(g, device, x, 0.876, z - 0.088, 0.465, 0.114);
  label.rotation.x = -Math.PI / 2;
  for (const s of [-1, 1]) {
    const key = x + s * 0.128;
    post(g, ink, key, 0.88, z + 0.072, 0.071, 0.021);
    post(g, s === -1 ? paper : flame, key, 0.909, z + 0.072, 0.056, 0.046, 0.068);
    kit.action({
      ...pose(g, key, 0.923, z + 0.072),
      w: 0.217,
      h: 0.11,
      d: 0.154,
      id: `orbit-${s}-${side}`,
      kind: "light",
      ...(s === -1 ? cycle : toggle),
    });
  }
}
export function orrery(m) {
  pendant(m);
  const update = lights(m.kit.group);
  const device = paint(768, 188, () => {});
  let phase = 0,
    moving,
    index = 0,
    last = "",
    count = null;
  function refresh() {
    const key = `${index}:${count}:${moving}`;
    if (last === key) return;
    readout(device, modes[index], count, moving);
    last = key;
  }
  const cycle = {
    label: () => `Map ${modes[(index + 1) % modes.length][1].toLowerCase()} in lights`,
    run() {
      index = (index + 1) % modes.length;
      m.kit.sound("chime");
      return "Orrery · " + modes[index][1];
    },
  };
  const toggle = {
    label: () => (moving ? "Still the orrery" : "Turn the orrery"),
    run() {
      moving = !moving;
      m.kit.sound("light");
    },
  };
  refresh();
  return {
    panel: (g, side) => controls(m, g, device, side, cycle, toggle),
    tick({ dt, data, reduced }) {
      moving ??= !reduced;
      const mode = modes[index];
      count = data?.errors?.[mode[0]] ? null : (data?.[mode[0]]?.length ?? null);
      refresh();
      if (moving) phase += dt * 0.216;
      update(count ?? 0, phase, mode[2]);
    },
  };
}
