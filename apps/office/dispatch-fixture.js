import * as T from "./graphics.js";
import { batch } from "./batch.js";
import { part, pose, paint, decal, brass, ink, iron, flame } from "./ops-model.js";
import { splitFlaps } from "./dispatch-fixture-flaps.js";

const signals = { running: "#84dfbe", waiting: "#95c8ff", held: "#ffc65c", idle: "#aab8bf" };
const states = Object.keys(signals);
const walnut = 0x90452a,
  maple = 0xcb7946,
  gold = 0xffc65c;
const rowY = (i) => 1.903 - i * 0.222;
const dark = "#141c22",
  amber = "#ffc65c",
  cream = "#f8f3e6";
function label(c, text, x, y, font, color, limit) {
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillStyle = color;
  c.font = font;
  c.fillText(text, x, y, limit);
}
function plate(c, x, y, w, h, radius, color) {
  c.fillStyle = color;
  c.beginPath();
  c.roundRect(x, y, w, h, radius);
  c.fill();
}
function wing(c, x, y) {
  c.save();
  c.translate(x, y);
  c.rotate(-0.14);
  c.fillStyle = amber;
  for (let i = 0; i < 3; i++) {
    const left = -119 + 26 * i,
      top = -68 + 56 * i;
    c.beginPath();
    c.moveTo(left, top);
    c.lineTo(115 - i * 21, top);
    c.lineTo(80 - i * 21, top + 40);
    c.lineTo(left + 20, top + 40);
    c.fill();
  }
  c.restore();
}
function face(c, w, h) {
  const enamel = c.createLinearGradient(0, 0, w, h);
  enamel.addColorStop(0, "#283943");
  enamel.addColorStop(0.62, dark);
  enamel.addColorStop(1, "#222a31");
  c.fillStyle = enamel;
  c.fillRect(0, 0, w, h);
  wing(c, 162, 146);
  label(c, "DISPATCH", 706, 170, "900 176px system-ui", cream, 819);
  plate(c, 1168, 58, 468, 199, 40, "#080e12");
  c.fillStyle = "#ba8955";
  for (const y of [300, 1270]) c.fillRect(36, y, w - 72, 5);
  states.forEach((state, i) => {
    const y = Math.round((2.35 - rowY(i)) * 1000);
    plate(c, 30, y - 106, w - 60, 212, 18, "#080e12");
    plate(c, 40, y - 96, 742, 192, 13, "#263139");
    plate(c, 71, y - 46, 90, 92, 12, "#131c21");
    plate(c, 83, y - 34, 66, 68, 7, signals[state]);
    c.fillStyle = "#ffffff70";
    c.fillRect(88, y - 30, 56, 6);
    label(c, state.toUpperCase(), 479, y + 8, "bold 121px monospace", cream, 558);
    plate(c, 1440, y - 90, 181, 180, 37, "#35424b");
  });
  for (let i = 0; i < 10; i++) {
    for (const x of [58, 1390]) {
      c.fillStyle = "#080e12";
      c.fillRect(x + i * 24, 1325, 12, 71);
      c.fillStyle = "#53616a";
      c.fillRect(x + 12 + i * 24, 1325, 3, 71);
    }
  }
  label(c, "R O S T E R   S N A P S H O T", 840, 1368, "bold 64px monospace", amber, 956);
}
function blade(c, w, h) {
  c.fillStyle = amber;
  c.fillRect(0, 0, w, h);
  c.translate(w / 2, h / 2);
  c.rotate(-Math.PI / 2);
  label(c, "DISPATCH", 0, 8, "900 215px system-ui", dark, 1310);
}
function pedestal(m, g) {
  const { box, strip } = m;
  m.shade(g, 0, 0.16, 3.41, 1.57);
  box(g, ink, 0, 0.063, 0.146, 1.871, 0.126, 0.45, 0.039);
  box(g, walnut, 0, 0.431, 0.102, 1.797, 0.65, 0.346, 0.034);
  box(g, brass, 0, 0.139, 0.114, 1.812, 0.036, 0.362, 0.011);
  box(g, ink, 0, 0.423, 0.277, 1.655, 0.429, 0.021);
  for (let i = -15; i <= 15; i++) box(g, maple, 0.052 * i, 0.423, 0.288, 0.025, 0.434, 0.047);
  box(g, ink, 0, 0.433, 0.327, 0.522, 0.295, 0.047, 0.021);
  m.detail.badge(g, 0, 0.433, 0.354, 0.485);
  box(g, walnut, 0, 0.766, 0.147, 1.977, 0.128, 0.46, 0.033);
  box(g, brass, 0, 0.779, 0.38, 1.875, 0.018, 0.013);
  strip(g, 0xffcf8e, 0, 0.692, 0.296, 1.646, 0.025, 0.017);
}
function housing(m, g) {
  const { box, strip, post } = m;
  pedestal(m, g);
  box(g, walnut, 0, 1.629, 0.085, 1.94, 1.69, 0.302, 0.059);
  box(g, brass, 0, 1.62, 0.217, 1.778, 1.569, 0.061, 0.03);
  box(g, ink, 0, 1.62, 0.245, 1.722, 1.501, 0.031, 0.015);
  decal(g, paint(1680, 1460, face), 0, 1.62, 0.263, 1.68, 1.46);
  for (const s of [-1, 1]) {
    box(g, maple, s * 0.916, 1.617, 0.228, 0.085, 1.62, 0.107, 0.026);
    for (const y of [0.96, 2.29]) {
      box(g, brass, s * 0.916, y, 0.238, 0.09, 0.099, 0.107, 0.017);
      post(g, gold, s * 0.916, y, 0.299, 0.02, 0.016).rotation.x = Math.PI / 2;
    }
  }
  box(g, ink, 0, 2.461, 0.139, 1.944, 0.115, 0.391, 0.048);
  strip(g, 0xffdd9e, 0, 2.414, 0.294, 1.76, 0.023, 0.024);
  // An illuminated spine faces the entrance aisle, the sign a visitor
  // sees first when arriving on foot from the courtyard.
  const spine = part(g, 0.965, 1.62, 0.104, Math.PI / 2);
  box(spine, iron, 0, 0, 0, 0.325, 1.551, 0.064, 0.03);
  decal(spine, paint(277, 1460, blade), 0, 0, 0.034, 0.277, 1.46);
}
function masterKey({ box }, moving) {
  const cap = part(moving, 0, 0, 0);
  box(cap, brass, 0, 0, 0.284, 0.424, 0.157, 0.092, 0.018);
  box(cap, gold, 0, 0, 0.327, 0.422, 0.155, 0.039, 0.019, true);
  const faceplate = paint(384, 112, (c, w, h) => {
    c.fillStyle = amber;
    c.fillRect(0, 0, w, h);
    label(c, "ALL CREW", 192, 64, "800 73px system-ui", dark, 377);
  });
  decal(cap, faceplate, 0, 0, 0.348, 0.384, 0.112);
  return (z) => cap.position.set(0.562, 2.193 + z * 0.33, z);
}
function rowKeys({ box, strip }, moving) {
  // Two instanced layers: lacquered keycaps and backlit arrows.
  const cap = new T.Group();
  box(cap, 0xad4328, 0, 0, 0.288, 0.137, 0.14, 0.067, 0.018);
  box(cap, flame, 0, 0.005, 0.325, 0.135, 0.127, 0.04, 0.019);
  for (const s of [-1, 1])
    strip(cap, 0xffedcd, 0.002, 0.005 + s * 0.016, 0.346, 0.018, 0.055, 0.004).rotation.z = s * 0.81;
  const layers = batch(cap).children.map(
    ({ geometry, material }) => new T.InstancedMesh(geometry, material, states.length),
  );
  moving.add(...layers);
  const matrix = new T.Matrix4();
  return (index, z) => {
    for (const layer of layers) {
      layer.setMatrixAt(index, matrix.makeTranslation(0.69, rowY(index) + z * 0.33, z));
      layer.instanceMatrix.needsUpdate = true;
    }
  };
}
function keys(m, moving) {
  const master = masterKey(m, moving),
    setRow = rowKeys(m, moving);
  master(0);
  states.forEach((_, i) => setRow(i, 0));
  let last,
    started,
    index = -1;
  function move(z) {
    if (index < 0) master(z);
    else setRow(index, z);
  }
  return ({ dispatch, time, reduced }) => {
    if (dispatch !== last) {
      move(0);
      last = dispatch;
      index = states.findIndex((state) => dispatch === `dispatch-${state}`);
      started = dispatch ? time : null;
    }
    if (started == null) return;
    const t = reduced ? 1 : Math.min(1, (time - started) / 0.45);
    const down = T.MathUtils.smoothstep(t, 0, 0.26) - T.MathUtils.smoothstep(t, 0.56, 1);
    move(-0.044 * down);
    if (t === 1) started = null;
  };
}
export function dispatchFixture(m) {
  const { kit } = m;
  const g = part(m.root, 4.2, 0, 2.2, Math.PI);
  housing(m, g);
  kit.block(4.2, 2.05, 2, 0.46, 0, 2.52);
  const open = { kind: "dispatch", label: "Open Dispatch · All crew", frontOnly: true };
  const { point } = kit.action({
    ...open,
    ...pose(g, 0, 1.62, 0.25),
    id: "dispatch",
    w: 1.94,
    h: 1.71,
    d: 0.025,
    point: { width: 2.41, height: 1.79, index: -1 },
  });
  // Every control flies to the same framing, not the tiny key it hit.
  kit.action({
    ...open,
    ...pose(g, 0.562, 2.193, 0.306),
    id: "dispatch-all",
    w: 0.464,
    h: 0.195,
    d: 0.092,
  }).point = point;
  kit.action({
    ...open,
    ...pose(g, 1, 1.62, 0.104),
    yaw: g.rotation.y + Math.PI / 2,
    id: "dispatch-sign",
    w: 0.325,
    h: 1.551,
    d: 0.04,
  }).point = point;
  states.forEach((state, i) => {
    const y = rowY(i);
    m.box(g, ink, 0.69, y, 0.275, 0.162, 0.16, 0.037, 0.017);
    kit.action({
      ...open,
      ...pose(g, 0, y, 0.315),
      id: `dispatch-${state}`,
      state,
      label: `Dispatch · Show ${state}`,
      w: 1.62,
      h: 0.196,
      d: 0.105,
    }).point = point;
  });
  const moving = part(kit.group, g.position.x, 0, g.position.z, g.rotation.y);
  const press = keys(m, moving);
  const flip = splitFlaps(part(moving, 0, 0, 0.268), states, rowY);
  return (frame) => {
    press(frame);
    flip(frame);
  };
}
