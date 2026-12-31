import * as T from "./graphics.js";
import { paint } from "./garden-art.js";

const brass = 0xecab4f,
  honey = 0xffd986,
  navy = 0x183046,
  black = 0x0d1d29,
  jade = 0x286367,
  shell = 0xffebbd,
  copper = 0xb75e38;
const pi = Math.PI,
  yaw = (52 * pi) / 180,
  tilt = (24 * pi) / 180,
  pivot = 1.89;

function enamel() {
  // A cool stripe under the sky highlight and a warm band of reflected
  // cedar. Keep the turned end caps flat for the engraved graduations.
  const stock = new T.CylinderGeometry(0.5, 0.5, 1, 24);
  const n = stock.attributes.normal,
    colors = [];
  for (let i = 0; i < n.count; i++) {
    const up = -n.getZ(i);
    const tone = 1 + 0.18 * up - 0.26 * Math.exp(-13 * up * up) + 0.38 * Math.exp(-100 * (up - 0.5) ** 2);
    colors.push(tone, tone * (1 + 0.054 * up), tone * (1 + 0.14 * up));
  }
  stock.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  return stock;
}
// Work in the turning head's frame. +Z is towards the observer; the
// drawtube, finder and objective share the same tilted optical axis.
function lathe(g, x, y, z) {
  const finish = new T.MeshPhongMaterial({ vertexColors: true, specular: 0x997850, shininess: 41 });
  const turned = g.form(enamel(), finish);
  const origin = new T.Vector3(x, y + pivot, z);
  function frame(angle) {
    const q = new T.Quaternion().setFromEuler(new T.Euler(angle, yaw, 0, "YXZ"));
    return (stamp, color, u, h, v, w, d, l, pitch = 0, roll = 0) => {
      const center = new T.Vector3(u, h, v).applyQuaternion(q).add(origin);
      const part = stamp(center.x, center.y, center.z, w, d, l, color, 0, pitch, roll);
      part.quaternion.premultiply(q);
      return part;
    };
  }
  const level = frame(0),
    tube = frame(tilt);
  const can = (color, h, w, d) => turned(x, y + h, z, w, d, w, color);
  const barrel = (color, v, w, d, h = 0, u = 0) => tube(turned, color, u, h, v, w, d, w, pi / 2);
  const wheel = (color, u, w, d, h = 0, v = 0) => level(turned, color, u, h, v, w, d, w, 0, pi / 2);
  return { level, tube, can, barrel, wheel, turned };
}

function pier(g, x, y, z, { can }) {
  const steps = [
    [navy, 0.075, 1.12, 0.15],
    [brass, 0.17, 1.02, 0.044],
    [jade, 0.242, 0.77, 0.1],
    [black, 0.304, 0.69, 0.042],
    [brass, 0.36, 0.59, 0.08],
    [navy, 0.783, 0.51, 0.784],
    [brass, 1.13, 0.56, 0.06],
    [black, 1.192, 0.62, 0.065],
    [brass, 1.26, 0.76, 0.086],
    [jade, 1.346, 0.71, 0.09],
    [honey, 1.404, 0.72, 0.027],
  ];
  for (const step of steps) can(...step);
  for (let i = 0; i < 12; i++) {
    const a = (pi * i) / 6,
      dx = Math.sin(a),
      dz = Math.cos(a);
    g.box(x + 0.254 * dx, y + 0.75, z + 0.254 * dz, 0.034, 0.71, 0.024, jade, a);
    g.facet(x + 0.461 * dx, y + 0.192, z + 0.461 * dz, 0.078, 0.052, 0.078, honey, a);
  }
  for (let i = 0; i < 48; i++) {
    const a = (pi * i) / 24;
    g.box(x + 0.379 * Math.sin(a), y + 1.26, z + 0.379 * Math.cos(a), 0.013, i % 4 ? 0.041 : 0.079, 0.008, black, a);
  }
  g.ao(x, z, 2.2, 2.2, y + 0.003);
  // Flush amber studs at the eight half-wind points of the inlay.
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) * pi) / 4,
      u = x + (296 / 128) * Math.sin(a),
      v = z + (296 / 128) * Math.cos(a);
    g.glow(u, y + 0.004, v, 0.055, 0.007, 0.055, 0xffdd99, a + pi / 4);
    g.shine(u, v, 0.63, y + 0.013);
  }
}
function fork(g, { level, wheel }) {
  for (const side of [-1, 1]) {
    level(g.box, jade, 0.282 * side, -0.24, 0, 0.122, 0.55, 0.23);
    level(g.box, brass, 0.342 * side, -0.26, 0, 0.02, 0.39, 0.102);
    wheel(black, 0.239 * side, 0.256, 0.14);
    wheel(navy, 0.302 * side, 0.404, 0.135);
    wheel(honey, 0.379 * side, 0.372, 0.044);
    wheel(jade, 0.404 * side, 0.321, 0.016);
    wheel(copper, 0.433 * side, 0.162, 0.056);
    wheel(brass, 0.474 * side, 0.113, 0.04);
    for (let i = 0; i < 32; i++) {
      const a = (i * pi) / 16;
      level(
        g.box,
        honey,
        0.414 * side,
        0.136 * Math.cos(a),
        0.136 * Math.sin(a),
        0.009,
        i % 4 ? 0.019 : 0.041,
        0.009,
        a,
      );
    }
  }
}
function refractor(g, { barrel, tube, turned }) {
  // Enamel tube, clamping bands and a stepped brass dew shield.
  barrel(shell, -0.24, 0.386, 1.82);
  for (const v of [-0.98, -0.51, 0.325, 0.594]) {
    barrel(brass, v, 0.418, 0.079);
    barrel(navy, v, 0.424, 0.045);
  }
  barrel(brass, -1.158, 0.433, 0.114);
  barrel(navy, -1.311, 0.47, 0.287);
  barrel(honey, -1.203, 0.483, 0.024);
  barrel(brass, -1.47, 0.491, 0.088);
  barrel(black, -1.513, 0.445, 0.013);
  barrel(jade, -1.52, 0.393, 0.012);
  // Rack, pinion, focuser and rubber eye cup.
  for (const step of [
    [navy, 0.692, 0.396, 0.09],
    [brass, 0.756, 0.32, 0.066],
    [black, 0.814, 0.26, 0.055],
    [honey, 0.898, 0.19, 0.145],
    [navy, 1.02, 0.127, 0.11],
    [brass, 1.076, 0.155, 0.035],
    [black, 1.133, 0.143, 0.086],
    [jade, 1.178, 0.114, 0.009],
  ])
    barrel(...step);
  tube(turned, black, 0, -0.105, 0.809, 0.038, 0.435, 0.038, 0, pi / 2);
  for (const side of [-1, 1]) {
    tube(g.box, brass, 0.187 * side, -0.054, -0.092, 0.036, 0.051, 0.87);
    tube(turned, brass, 0.211 * side, -0.105, 0.809, 0.127, 0.05, 0.127, 0, pi / 2);
    tube(turned, black, 0.238 * side, -0.105, 0.809, 0.083, 0.01, 0.083, 0, pi / 2);
  }
  // Offset finder, sighted through two saddles.
  for (const v of [-0.175, 0.216]) {
    tube(g.box, navy, 0, 0.236, v, 0.055, 0.108, 0.091);
    barrel(brass, v, 0.148, 0.068, 0.323);
  }
  barrel(jade, 0.034, 0.108, 0.733, 0.323);
  barrel(navy, -0.344, 0.144, 0.101, 0.323);
  barrel(honey, -0.404, 0.15, 0.029, 0.323);
  barrel(black, 0.44, 0.071, 0.104, 0.323);
  barrel(honey, 0.488, 0.087, 0.029, 0.323);
}
function glass(g, { tube }) {
  // Cold anti-reflection coating, with a sky crescent around the edge.
  const map = paint(128, 128, (c) => {
    const gradient = c.createRadialGradient(79, 41, 6, 61, 65, 69);
    gradient.addColorStop(0, "#130f36");
    gradient.addColorStop(0.49, "#253977");
    gradient.addColorStop(0.87, "#00c3c3");
    gradient.addColorStop(1, "#004763");
    c.fillStyle = gradient;
    c.fillRect(0, 0, 128, 128);
    c.lineCap = "round";
    c.lineWidth = 8;
    c.strokeStyle = "#cbfffd";
    c.beginPath();
    c.arc(64, 64, 51, 3.65, 4.64);
    c.stroke();
    c.fillStyle = "#dcfff4";
    c.beginPath();
    c.arc(34, 49, 5, 0, 7);
    c.fill();
  });
  const lens = g.form(
    new T.CircleGeometry(0.5, 24),
    new T.MeshPhongMaterial({ map, emissiveMap: map, emissive: 0x7299ba, specular: 0x252b46, shininess: 24 }),
    false,
    false,
  );
  tube(lens, 0xffffff, 0, 0, -1.529, 0.37, 0.37, 1, pi);
  tube(lens, 0xffffff, 0, 0, 1.185, 0.098, 0.098, 1);
  tube(lens, 0xffffff, 0, 0.323, -0.422, 0.113, 0.113, 1, pi);
  tube(lens, 0xffffff, 0, 0.323, 0.506, 0.061, 0.061, 1);
}
export function telescope(g, x, y, z) {
  const tools = lathe(g, x, y, z);
  pier(g, x, y, z, tools);
  fork(g, tools);
  refractor(g, tools);
  glass(g, tools);
  g.block(x, z, 1.05, 1.08, yaw, y + 2.23);
  // Keep the pick volume inside the pedestrian clearance envelope. A ray
  // starting inside it would aim through the telescope at the far face.
  const u = x - 0.142 * Math.sin(yaw),
    v = z - 0.142 * Math.cos(yaw);
  g.block(u, v, 0.5, 2.56, yaw, y + 2.78);
  g.action({
    id: "telescope",
    kind: "telescope",
    label: "Look through the telescope",
    x: u,
    y: y + 1.63,
    z: v,
    w: 1.01,
    h: 2.16,
    d: 2.62,
    yaw,
  });
}
