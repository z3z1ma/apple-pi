import * as T from "./graphics.js";
import { batch } from "./batch.js";
import { part, ink, iron, brass, paper, flame, pose, paint, decal } from "./ops-model.js";

const navy = 0x193754,
  mint = 0x89ffda,
  gold = 0xffc575,
  nickel = 0xaec7c9,
  tau = Math.PI * 2;

// Everything on the transport is measured from the face of the enamel panel.
function disc(m, g, color, x, y, z, r, depth) {
  const geo = new T.CylinderGeometry(r, r, depth, r > 0.1 ? 48 : 20);
  m.add(g, color, geo, x, y, z).rotation.x = Math.PI / 2;
}
function ring(m, g, color, x, y, z, r, w) {
  m.add(g, color, new T.RingGeometry(r - w, r, 48), x, y, z);
}
function cabinet(m, g) {
  const { box, strip } = m;
  m.shade(g, 0, -0.155, 3.37, 1.61);
  box(g, ink, 0, 0.058, -0.15, 1.75, 0.116, 0.6, 0.04);
  box(g, navy, 0, 0.26, -0.16, 1.56, 0.36, 0.509, 0.04);
  box(g, brass, 0, 0.117, -0.16, 1.595, 0.026, 0.522, 0.01);
  for (let i = -16; i <= 16; i++) box(g, iron, i * 0.044, 0.253, 0.099, 0.019, 0.166, 0.014);
  strip(g, gold, 0, 0.365, 0.116, 1.45, 0.018, 0.016);
  box(g, navy, 0, 1.025, -0.232, 1.924, 1.314, 0.435, 0.083);
  box(g, brass, 0, 1.025, -0.093, 1.931, 1.322, 0.036, 0.016);
  box(g, navy, 0, 1.025, -0.047, 1.936, 1.327, 0.094, 0.046);
  decal(g, paint(1152, 768, enamel), 0, 1.025, 0.002, 1.847, 1.232);
  m.detail.badge(g, 0, 1.51, 0.004, 0.294);
  m.detail.badge(part(g, 0, 1.01, -0.453, Math.PI), 0, 0, 0, 0.665);
  for (const s of [-1, 1]) {
    for (const y of [0.444, 1.602]) {
      disc(m, g, brass, 0.89 * s, y, 0.006, 0.021, 0.013);
      box(g, ink, 0.89 * s, y, 0.014, 0.028, 0.005, 0.004).rotation.z = 0.64 * s;
    }
    for (let i = 0; i < 12; i++) box(g, ink, s * 0.621, 1.372 - i * 0.057, -0.452, 0.425, 0.024, 0.015);
    box(g, brass, s * 0.621, 0.636, -0.455, 0.4, 0.012, 0.021);
    box(g, iron, s * 0.973, 1.016, -0.268, 0.046, 0.513, 0.178, 0.022);
    for (const y of [0.805, 1.227]) box(g, brass, s * 1.016, y, -0.268, 0.101, 0.054, 0.081, 0.024);
    box(g, paper, s * 1.064, 1.016, -0.268, 0.071, 0.443, 0.099, 0.033);
  }
}

function enamel(c, w, h) {
  const glaze = c.createLinearGradient(0, 0, 0, h);
  glaze.addColorStop(0, "#12273c");
  glaze.addColorStop(0.42, "#294a62");
  glaze.addColorStop(1, "#0c1b2d");
  c.fillStyle = glaze;
  c.fillRect(0, 0, w, h);
  c.translate(w / 2, 0);
  for (const side of [-1, 1]) {
    for (let j = 0; j < 7; j++) {
      const x = side * 550 - 12,
        y = 166 + 23 * j;
      c.fillStyle = "#587480";
      c.fillRect(x, y + 2, 24, 10);
      c.fillStyle = "#09182a";
      c.fillRect(x, y, 24, 10);
    }
  }
}

// Three kidney-shaped windows are real cutouts: you can see both edges of
// the flange and the different amounts of tape left on the two packs.
function flange() {
  const face = new T.Shape();
  face.absarc(0, 0, 0.363, 0, tau);
  for (let i = 0; i < 3; i++) {
    const a = (tau * i) / 3,
      b = a + 1.31;
    const cut = new T.Path();
    cut.absarc(0, 0, 0.299, a, b);
    cut.absarc(0.226 * Math.cos(b), 0.226 * Math.sin(b), 0.073, b, b + Math.PI);
    cut.absarc(0, 0, 0.153, b, a, true);
    cut.absarc(0.226 * Math.cos(a), 0.226 * Math.sin(a), 0.073, a + Math.PI, a + tau);
    face.holes.push(cut);
  }
  const geo = new T.ExtrudeGeometry(face, {
    depth: 0.012,
    bevelSize: 0.004,
    bevelThickness: 0.004,
    bevelSegments: 1,
    curveSegments: 16,
  });
  const { position, uv, normal } = geo.attributes;
  const colors = [];
  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, 0.5 + position.getX(i) / 0.75, 0.5 + position.getY(i) / 0.75);
    const light = 0.27 + 0.73 * Math.max(0, normal.getZ(i));
    colors.push(light, light, light);
  }
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  return geo;
}
// Counter-rotate the brushed reflection. The studio light stays put as the
// windows in the spinning metal reveal the tape underneath.
function steel(c, w, h) {
  const glow = c.createConicGradient(-0.36, w / 2, h / 2);
  ["#8d9d9f", "#edead3", "#fffae4", "#c1c4ba", "#eef1df", "#b8c3b7", "#fff3d2", "#8d9d9f"].forEach((color, i) =>
    glow.addColorStop(i / 7, color),
  );
  c.fillStyle = glow;
  c.fillRect(0, 0, w, h);
}
function reel(m, g, shape, metal, side, r) {
  const x = side * 0.465,
    y = 1.233;
  tape(m, g, x, y, r);
  const spindle = part(g, x, y, 0);
  disc(m, spindle, ink, 0, 0, 0.014, 0.389, 0.029);
  disc(m, spindle, nickel, 0, 0, 0.044, 0.368, 0.025);
  disc(m, spindle, 0x542d24, 0, 0, 0.083, r, 0.053);
  for (let i = 0; i < 8; i++) ring(m, spindle, 0x92503a, 0, 0, 0.111, r - 0.013 * i, 0.003);
  const rotor = part(m.kit.group, x, y, g.position.z + 0.119);
  rotor.add(new T.Mesh(shape, metal));
  ring(m, rotor, brass, 0, 0, 0.017, 0.355, 0.007);
  disc(m, rotor, iron, 0, 0, 0.024, 0.119, 0.027);
  disc(m, rotor, brass, 0, 0, 0.044, 0.089, 0.021);
  disc(m, rotor, ink, 0, 0, 0.063, 0.054, 0.023);
  for (let i = 0; i < 3; i++) {
    const arm = part(rotor, 0, 0, 0);
    arm.rotation.z = 0.133 + (i * tau) / 3;
    disc(m, arm, ink, 0, 0.132, 0.019, 0.012, 0.009);
    m.box(arm, nickel, 0, 0.048, 0.069, 0.032, 0.058, 0.028, 0.009);
    m.add(arm, i ? iron : flame, new T.RingGeometry(0.318, 0.337, 12, 1, 1.24, 0.66), 0, 0, 0.018);
    disc(m, arm, iron, 0, 0.243, 0.018, 0.022, 0.006);
    disc(m, arm, nickel, 0, 0.243, 0.023, 0.012, 0.004);
  }
  batch(rotor);
  rotor.rotation.z = side * 1.06;
  metal.map.rotation = -rotor.rotation.z;
  return (distance) => {
    rotor.rotation.z += distance / r;
    metal.map.rotation = -rotor.rotation.z;
  };
}
function gear(m, g, y, n) {
  const r = n * 0.005;
  const cog = part(m.kit.group, 0, y, g.position.z + 0.055);
  disc(m, cog, brass, 0, 0, 0, r - 0.009, 0.024);
  disc(m, cog, ink, 0, 0, 0.014, r * 0.67, 0.01);
  for (let i = 0; i < n; i++) {
    const spoke = part(cog, 0, 0, 0);
    spoke.rotation.z = (tau * i) / n;
    m.box(spoke, gold, 0, r, 0.001, 0.013, 0.018, 0.022);
    if (i % 3 === 0) m.box(spoke, brass, 0, r * 0.37, 0.019, 0.015, r * 0.7, 0.006);
  }
  disc(m, cog, nickel, 0, 0, 0.025, 0.018, 0.012);
  batch(cog);
  return (distance) => {
    cog.rotation.z += distance / r;
  };
}
function tape(m, g, axleX, axleY, r) {
  const side = Math.sign(axleX),
    x = 0.744 * side,
    y = 0.824,
    dx = Math.abs(x - axleX),
    dy = axleY - y;
  // External common tangent from each pack to its guide roller.
  const a = Math.atan2(dx, dy) - Math.asin((r - 0.05) / Math.hypot(dx, dy));
  const u = side * Math.cos(a),
    v = Math.sin(a);
  const from = new T.Vector2(axleX + r * u, axleY + r * v),
    to = new T.Vector2(x + 0.05 * u, y + 0.05 * v);
  const center = from.clone().lerp(to, 0.5);
  m.box(g, 0x99452b, center.x, center.y, 0.083, 0.011, from.distanceTo(to), 0.049).rotation.z = side * a;
  disc(m, g, ink, x, y, 0.071, 0.055, 0.117);
  for (let i = 0; i < 4; i++) m.box(g, brass, x - side * (0.145 + 0.04 * i), 0.822, 0.016, 0.023, 0.006, 0.014);
  disc(m, g, nickel, x, y, 0.139, 0.069, 0.023);
  disc(m, g, brass, x, y, 0.16, 0.031, 0.018);
  disc(m, g, ink, x, y, 0.173, 0.016, 0.01);
}
function inscription(c, w, h) {
  c.fillStyle = "#13253a";
  c.fillRect(0, 0, w, h);
  c.fillStyle = "#ffbe73";
  c.font = "bold 31px monospace";
  c.letterSpacing = "7px";
  c.fillText("OBSERVATORY", 26, 40);
  c.fillStyle = "#fff3da";
  c.font = "600 96px system-ui";
  c.letterSpacing = "-1px";
  c.fillText("Flight recorder", 19, 142, w - 34);
}
function position(c, w, h) {
  c.fillStyle = "#0c252a";
  c.fillRect(0, 0, w, h);
  c.shadowBlur = 9;
  c.shadowColor = "#46ffc4";
  c.fillStyle = "#99ffcd";
  c.font = "bold 53px monospace";
  c.fillText("REPLAY", 27, 65);
  for (let i = 0; i <= 32; i++) c.fillRect(26 + i * 14, 89, 4, i % 4 ? 15 : 26);
  c.fillStyle = "#ff8456";
  c.fillRect(214, 81, 8, 39);
  for (let i = 0; i < 2; i++) {
    c.beginPath();
    c.moveTo(442 - i * 44, 23);
    c.lineTo(405 - i * 44, 47);
    c.lineTo(442 - i * 44, 71);
    c.fill();
  }
}
function arrow(m, g, x, w) {
  const shape = new T.Shape();
  shape.moveTo(w / 2, 0);
  shape.lineTo(-w / 2, 0.046);
  shape.lineTo(-w / 2, -0.046);
  m.add(g, ink, new T.ShapeGeometry(shape), x, 0.589, 0.138);
}
function controls(m, g) {
  const { box } = m;
  box(g, ink, 0, 0.586, 0.02, 1.726, 0.289, 0.062, 0.029);
  box(g, brass, -0.385, 0.584, 0.055, 0.9, 0.226, 0.016, 0.007);
  decal(g, paint(768, 172, inscription), -0.385, 0.584, 0.065, 0.88, 0.207);
  for (let i = 0; i < 3; i++) {
    const x = 0.207 + 0.172 * i;
    box(g, [paper, flame, mint][i], x, 0.589, 0.086, 0.154, 0.199, 0.101, 0.023);
    if (i === 0) {
      for (const shift of [-0.025, 0.025]) arrow(m, g, x + shift, -0.046);
    } else if (i === 1) box(g, ink, x, 0.589, 0.138, 0.069, 0.069, 0.006);
    else arrow(m, g, x, 0.079);
  }
  for (let i = -6; i <= 6; i++) {
    const marker = part(g, 0.732, 0.59, 0.058);
    marker.rotation.z = i * 0.38;
    box(marker, i === -6 ? flame : paper, 0, 0.105, 0, 0.005, i % 3 ? 0.011 : 0.022, 0.008);
  }
  disc(m, g, brass, 0.732, 0.59, 0.082, 0.09, 0.054);
  disc(m, g, iron, 0.732, 0.59, 0.136, 0.078, 0.072);
  box(g, paper, 0.732, 0.635, 0.174, 0.011, 0.052, 0.004);
  box(g, 0xa3542c, 0, 0.774, 0.083, 1.49, 0.011, 0.049);
  box(g, brass, 0, 0.846, 0.086, 0.59, 0.178, 0.103, 0.029);
  box(g, ink, 0, 0.846, 0.14, 0.565, 0.159, 0.034, 0.016);
  decal(g, paint(512, 128, position), 0, 0.846, 0.16, 0.536, 0.135);
}
export function recorder(m) {
  const g = part(m.root, 0, 0, -1.925);
  cabinet(m, g);
  const shape = flange(),
    metal = paint(256, 256, steel);
  metal.vertexColors = true;
  metal.map.center.set(0.5, 0.5);
  const other = metal.clone();
  other.map = metal.map.clone();
  const left = reel(m, g, shape, metal, -1, 0.292),
    right = reel(m, g, shape, other, 1, 0.208);
  const large = gear(m, g, 1.23, 15),
    small = gear(m, g, 1.35, 9);

  controls(m, g);
  m.kit.block(0, g.position.z - 0.14, 2.18, 0.692, 0, 1.69);
  m.kit.action({
    ...pose(g, 0, 1.035, 0.055),
    id: "replay",
    kind: "replay",
    frontOnly: true,
    label: "Replay workspace history",
    w: 1.955,
    h: 1.333,
    d: 0.27,
    point: { width: 2.36, height: 1.62, index: -1 },
  });
  return ({ eye, dt, reduced }) => {
    if (reduced) return;
    const proximity = 1 - T.MathUtils.smoothstep(Math.hypot(eye.x, eye.z - g.position.z), 2.2, 8);
    if (!proximity) return;
    const travel = dt * 0.17 * proximity;
    left(travel);
    right(travel);
    large(-travel);
    small(travel);
  };
}
