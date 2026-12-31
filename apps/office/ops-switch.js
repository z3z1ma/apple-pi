import * as T from "./graphics.js";
import { part, pose, ink, paper, brass, paint, decal } from "./ops-model.js";
import { panel, nameplate, signals, lamp, socket } from "./switch-art.js";

const walnut = 0x86452b,
  honey = 0xd38a4c,
  enamel = 0x193b39,
  gilt = 0xffcd77;
// One millimetre on the casting is one pixel on the enamel. Keep the printed
// rings and the projecting plugs in register, including at oblique angles.
const row = (i) => 418 + 150 * i;
const left = 209,
  right = 816;
function legend(c, s, x, y, size, style = "bold", family = "monospace", color = "#fff2ca", limit = 1600) {
  c.fillStyle = color;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.font = `${style} ${size}px ${family}`;
  c.fillText(s, x, y, limit);
}
function rail(c, x, sign) {
  legend(c, sign < 0 ? "FROM" : "TO", x, 306, 39);
  for (let i = 0; i < 6; i++) {
    const y = row(i),
      label = x + sign * 105;
    nameplate(c, label - 48, y - 32, 96, 64);
    legend(c, "0" + (i + 1), label, y + 2, 42, "bold", "monospace", "#183a38");
    socket(c, x, y, 50);
  }
}
function fascia(curves, c, w, h) {
  panel(c, w, h);
  c.fillStyle = "#ddb26e";
  for (const side of [-1, 1])
    for (let i = 0; i < 4; i++) c.fillRect(800 + side * 520, 86 + 24 * i, side * (225 - 29 * i), 9);
  legend(c, "Switchboard", 800, 129, 142, "italic bold", "Georgia, serif", "#fff2ca", 935);
  c.fillStyle = "#e0c08495";
  c.fillRect(51, 235, w - 102, 4);
  c.fillRect(984, 280, 4, 1054);
  // The enamel is unlit. Project the same curves onto it for soft contact shadows.
  c.save();
  c.lineWidth = 33;
  c.lineCap = "round";
  c.strokeStyle = "#03181557";
  c.filter = "blur(13px)";
  for (const line of curves) {
    c.beginPath();
    for (const p of line.getPoints(32)) c.lineTo(800 + p.x * 1000, 2280 - p.y * 1000 + 24);
    c.stroke();
  }
  c.restore();
  rail(c, left, -1);
  rail(c, right, 1);
  for (let i = 0; i < 4; i++) lamp(c, 416 + i * 65, 305, 23, { on: true, color: signals[i] });
  legend(c, "O B S E R V A T O R Y", 571, 1338, 34, "bold", "monospace", "#f9c986");
  for (let i = 0; i < 24; i++) {
    const x = 1057 + i * 20;
    c.fillStyle = "#071e21";
    c.fillRect(x, 1178, 10, 124);
    c.fillStyle = "#43615a";
    c.fillRect(x + 10, 1178, 3, 124);
  }
}
function docket(c, w, h) {
  const page = c.createLinearGradient(0, 0, 0, h);
  page.addColorStop(0, "#a77d51");
  page.addColorStop(0.13, "#fff1ca");
  page.addColorStop(0.8, "#ffe8b9");
  page.addColorStop(1, "#eec989");
  c.fillStyle = page;
  c.fillRect(0, 0, w, h);
  const type = "#223834",
    red = "#b43b27";
  c.strokeStyle = type;
  c.lineWidth = 3;
  c.strokeRect(18, 19, w - 36, h - 38);
  legend(c, "EXCHANGE", w / 2, 133, 58, "bold", "Georgia, serif", type, 388);
  legend(c, "D I R E C T   L I N E S", w / 2, 188, 24, "bold", "monospace", red);
  for (const sign of [-1, 1]) {
    const y = h * 0.41,
      dy = sign * 54;
    c.beginPath();
    c.moveTo(82, y + dy);
    c.bezierCurveTo(206, y + dy, w - 206, y - dy, w - 82, y - dy);
    c.lineWidth = 11;
    c.strokeStyle = sign > 0 ? type : red;
    c.stroke();
    socket(c, 82, y + dy, 26);
    socket(c, w - 82, y - dy, 26);
  }
  ["Pick a cord", "See delivery", "Trace links"].forEach((line, i) =>
    legend(c, line, w / 2, 473 + i * 66, 43, "bold", "monospace", type),
  );
  c.fillStyle = "#7a4939";
  for (let x = 0; x < w; x += 21) c.fillRect(x, 662, 9, 3);
  c.translate(w / 2, 725);
  c.rotate(-0.074);
  c.strokeStyle = red;
  c.lineWidth = 4;
  c.strokeRect(-140, -38, 280, 76);
  legend(c, "OPS   № 03", 0, 2, 42, "bold", "monospace", red);
}
function casework(m, g) {
  const { box, strip } = m;
  m.shade(g, 0, 0.22, 3.33, 1.43);
  box(g, ink, 0, 0.059, 0.191, 1.78, 0.118, 0.438, 0.033);
  box(g, walnut, 0, 0.418, 0.161, 1.695, 0.698, 0.374, 0.037);
  box(g, brass, 0, 0.125, 0.164, 1.726, 0.033, 0.396, 0.013);
  box(g, ink, 0, 0.423, 0.347, 1.478, 0.467, 0.019);
  for (let i = -15; i <= 15; i++) box(g, honey, 0.047 * i, 0.42, 0.371, 0.021, 0.478, 0.036);
  box(g, enamel, 0, 0.482, 0.383, 0.545, 0.289, 0.057, 0.025);
  m.detail.badge(g, 0, 0.48, 0.414, 0.482);
  box(g, walnut, 0, 1.552, 0.097, 1.872, 1.692, 0.252, 0.067);
  box(g, gilt, 0, 1.58, 0.213, 1.69, 1.49, 0.053, 0.026);
  box(g, enamel, 0, 1.58, 0.234, 1.661, 1.464, 0.037, 0.018);
  const shelf = part(g, 0, 0.049, 0.384);
  shelf.scale.set(0.562, 1, 0.237);
  m.detail.grain(shelf);
  box(g, walnut, 0, 0.752, 0.247, 1.88, 0.12, 0.546, 0.037);
  box(g, honey, 0, 0.81, 0.245, 1.858, 0.041, 0.541, 0.018);
  strip(g, 0xffcd78, 0, 0.691, 0.42, 1.57, 0.018, 0.037);
  box(g, brass, 0, 0.746, 0.52, 1.79, 0.016, 0.008);
  for (const s of [-1, 1]) {
    box(g, honey, s * 0.881, 1.565, 0.23, 0.077, 1.51, 0.096, 0.028);
    for (const y of [0.965, 2.178]) {
      box(g, brass, s * 0.881, y, 0.237, 0.082, 0.06, 0.099, 0.018);
      m.post(g, gilt, s * 0.881, y, 0.291, 0.016, 0.014).rotation.x = Math.PI / 2;
    }
    box(g, brass, s * 0.882, 1.571, 0.279, 0.012, 1.104, 0.006);
    box(g, brass, s * 0.928, 1.581, 0.08, 0.018, 1.447, 0.032);
  }
  box(g, ink, 0.492, 1.555, 0.277, 0.506, 0.866, 0.046, 0.023);
  box(g, brass, 0.492, 1.554, 0.299, 0.483, 0.842, 0.024, 0.011);
  decal(g, paint(448, 800, docket), 0.492, 1.554, 0.314, 0.448, 0.8);
  box(g, ink, 0.492, 1.934, 0.324, 0.285, 0.071, 0.033, 0.013);
  box(g, gilt, 0.492, 1.923, 0.349, 0.229, 0.069, 0.027, 0.012);
}
function plug(m, g, x, y, color) {
  function barrel(z, r, h, c) {
    m.post(g, c, x, y, z, r, h).rotation.x = Math.PI / 2;
  }
  barrel(0.268, 0.038, 0.025, gilt);
  barrel(0.292, 0.033, 0.029, ink);
  barrel(0.32, 0.029, 0.039, color);
  barrel(0.318, 0.03, 0.005, ink);
  barrel(0.328, 0.03, 0.005, ink);
  barrel(0.34, 0.024, 0.014, gilt);
}
function lead(m, g, from, to, color, depth, slack) {
  const x = left / 1000 - 0.8,
    u = right / 1000 - 0.8,
    y = 2.28 - row(from) / 1000,
    v = 2.28 - row(to) / 1000;
  plug(m, g, x, y, color);
  plug(m, g, u, v, color);
  const curve = new T.CatmullRomCurve3([
    new T.Vector3(x, y, 0.345),
    new T.Vector3(x + 0.048, y - 0.031, depth),
    new T.Vector3((u + x) / 2, (y + v) / 2 - slack, depth + 0.026),
    new T.Vector3(u - 0.048, v - 0.031, depth),
    new T.Vector3(u, v, 0.345),
  ]);
  m.add(g, color, new T.TubeGeometry(curve, 34, 0.017, 8), 0, 0, 0);
  return curve;
}
function loom(m, g) {
  const curves = [
    lead(m, g, 0, 2, signals[0], 0.383, 0.12),
    lead(m, g, 2, 0, signals[1], 0.437, 0.14),
    lead(m, g, 3, 5, signals[2], 0.388, 0.131),
    lead(m, g, 5, 3, signals[3], 0.448, 0.143),
  ];
  decal(g, paint(1600, 1400, fascia.bind(null, curves)), 0, 1.58, 0.255, 1.6, 1.4);
  // A glint travels down one cord at a time as the visitor approaches.
  const glow = m.orb(part(m.kit.group, g.position.x, 0, g.position.z, g.rotation.y), paper, 0, 0, 0, 0.023, true);
  glow.visible = false;
  return ({ eye, time, reduced }) => {
    const near = Math.hypot(eye.x - g.position.x, eye.z - g.position.z) < 4 && eye.z < g.position.z;
    const step = time * 0.64;
    glow.visible = near && !reduced;
    if (!glow.visible) return;
    const t = step % 1;
    glow.scale.setScalar(Math.min(1, t * 10, (1 - t) * 10));
    curves[Math.floor(step) % curves.length].getPointAt(t, glow.position);
  };
}
export function switchboard(m) {
  const g = part(m.root, -4.2, 0, 2.2, Math.PI);
  casework(m, g);
  m.kit.block(g.position.x, g.position.z - 0.245, 1.88, 0.56, 0, 2.4);
  m.kit.action({
    ...pose(g, 0, 1.53, 0.342),
    id: "switchboard",
    kind: "switchboard",
    label: "Open Switchboard",
    frontOnly: true,
    w: 1.88,
    h: 1.708,
    d: 0.36,
    point: { width: 2.64, height: 1.9, index: -1 },
  });
  return loom(m, g);
}
