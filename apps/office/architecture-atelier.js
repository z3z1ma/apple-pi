import * as T from "./graphics.js";
import { paint, place, box, pane, panel, beam, mesh, materials } from "./architecture-kit.js";

const clay = 0xc75231,
  steel = 0x284448,
  zinc = 0x497173,
  butter = 0xffca7b,
  plaster = 0xffebcb,
  elm = 0xc87c45;
const sides = [-1, 1];

// Six-metre mill bays. The short face is entirely glazed; the long one
// carries a standing-seam roof, timber soffit and exposed Warren trusses.
function tooth(g, h) {
  const pitch = Math.atan(h / 5.2),
    length = Math.hypot(h, 5.2);
  const slope = place(g, 3.4, h / 2, 0);
  slope.rotation.z = -pitch;
  box(slope, zinc, 0, 0.054, 0, length + 0.27, 0.133, 15.42);
  box(slope, elm, 0, -0.067, 0, length + 0.2, 0.116, 15.36);
  for (let i = -9; i <= 9; i++) box(slope, steel, 0, 0.141, i * 0.806, length + 0.23, 0.047, 0.055);
  for (let i = 0; i < 6; i++) box(slope, butter, (i / 6 - 0.437) * length, -0.14, 0, 0.093, 0.05, 15.32);
  const light = place(g, 0.4, h / 2, 0, -Math.PI / 2);
  light.rotation.order = "YXZ";
  light.rotation.x = -Math.atan(0.8 / h);
  const d = Math.hypot(0.8, h);
  pane(light, 0, 0, 0, 14, d);
  for (let i = -7; i <= 7; i++) box(light, steel, i, 0, 0, 0.094, d, 0.139);
  box(light, steel, 0, 0, 0, 14, 0.096, 0.114);
  box(g, steel, 0.8, h, 0, 0.326, 0.322, 15.51);
  box(g, butter, 0.8, h + 0.184, 0, 0.351, 0.069, 15.59);
  for (const s of sides) {
    const z = s * 7;
    panel(g, materials().glass, [0, 0, z], [6, 0, z], [0.8, h, z], [0.8, h, z]);
    beam(g, steel, [0, 0, z], [0.8, h, z], 0.22);
    beam(g, steel, [0.8, h, z], [6, 0, z], 0.22);
    beam(g, clay, [0, 0, z * 1.031], [0.8, h, z * 1.031], 0.14);
    for (let i = 1; i <= 6; i++) {
      const x = 0.8 + (i - 1) * 0.8;
      box(g, steel, x, (h * (6 - x)) / 10.4, z, 0.076, (h * (6 - x)) / 5.2, 0.136);
    }
    box(g, steel, 3, 0, z, 6, 0.208, 0.22);
    for (const t of [0.33, 0.67]) box(g, steel, 0.8 * t + 3 * (1 - t), h * t, z, 6 * (1 - t), 0.077, 0.094);
  }
  for (let i = -2; i <= 2; i++) truss(g, h, i * 2.33);
}
function truss(g, h, z) {
  box(g, clay, 3, 0, z, 6, 0.131, 0.147);
  beam(g, clay, [0.8, h, z], [6, 0, z], 0.106);
  for (let i = 0; i < 3; i++) {
    const peak = [0.8 + i * 1.8, (h * (5.2 - i * 1.8)) / 5.2, z];
    for (const s of sides) beam(g, butter, peak, [0.8 + i * 1.8 + s * 0.8, 0, z], 0.074);
  }
}
function flue(g) {
  const shaft = place(g, 7.74, 0, -5.71);
  mesh(shaft, new T.CylinderGeometry(0.49, 0.74, 6.27, 12), clay, 0, 7.65, 0);
  for (let i = 0; i < 8; i++) {
    const r = 0.69 - i * 0.022;
    mesh(shaft, new T.CylinderGeometry(r, r, 0.053, 12), steel, 0, 6.18 + i * 0.568, 0);
  }
  for (const [y, r, h, c] of [
    [9.33, 0.562, 0.383, plaster],
    [9.96, 0.536, 0.383, plaster],
    [10.66, 0.606, 0.235, steel],
    [10.84, 0.565, 0.172, clay],
    [10.935, 0.436, 0.046, steel],
  ])
    mesh(shaft, new T.CylinderGeometry(r, r, h, 12), c, 0, y, 0);
}
function rear(g) {
  const bronze = 0x664939,
    timber = 0xe6a468,
    ink = 0x303a40;
  box(g, 0xffefd6, 0, 1.7, -7, 18, 3.4, 0.18);
  box(g, bronze, 0, 0.09, -6.9, 18, 0.18, 0.06);
  box(g, timber, 0, 3.41, -7, 18, 0.14, 0.24);
  pane(g, 0, 3.9, -7, 18, 1);
  for (let i = -3; i <= 3; i++) box(g, ink, i * 2.25, 3.94, -7, 0.08, 1, 0.14);
}
export function factory(g, roof) {
  rear(g);
  elevation(place(g, 0, 0, 7), 9, 2);
  for (const s of sides) elevation(place(g, s * 9, 0, 0, (s * Math.PI) / 2), 7, 1.6);
  porch(g);
  for (const s of sides) {
    box(roof, steel, 0, 4.44, s * 7, 18.42, 0.29, 0.45);
    box(roof, clay, 0, 4.458, s * 7.24, 18.48, 0.18, 0.105);
    box(roof, butter, 0, 4.58, s * 7.26, 18.51, 0.055, 0.134);
  }
  for (const x of [-9, -3, 3, 9]) box(roof, steel, x, 4.45, 0, 0.312, 0.324, 14.65);
  for (const x of [-9, -3, 3]) {
    tooth(place(roof, x, 4.57, 0), x === -3 ? 4.22 : 3.12);
    for (const z of [-3.29, 1.17, 3.49]) {
      box(roof, steel, x + 3, 4.37, z, 6, 0.153, 0.202);
      box(roof, materials().glow, x + 3, 4.275, z, 4.38, 0.05, 0.112);
    }
  }
  // Pot hangers hook over the runners ahead of the window heads.
  box(roof, elm, 0, 4.56, -6.353, 18, 0.115, 0.119);
  for (const x of [-8.224, 8.168]) box(roof, elm, x, 4.56, 0, 0.118, 0.117, 14);
  // The koi wires end on this slatted rig, not in mid-air.
  for (const z of [-4.82, -3.9]) box(roof, steel, 0, 4.552, z, 12, 0.112, 0.103);
  for (let i = 0; i < 7; i++) box(roof, elm, -4.43 + 1.325 * i, 4.54, -4.35, 0.087, 0.13, 1.203);
  flue(roof);
}
function elevation(g, span, w) {
  const bay = span - w;
  pane(g, 0, 3.665, 0, 2 * span, 1.36);
  box(g, steel, 0, 2.98, 0, 2 * span, 0.124, 0.174);
  box(g, elm, 0, 4.25, 0, 2 * span, 0.19, 0.269);
  box(g, steel, 0, 3.67, 0, 2 * span, 0.052, 0.108);
  for (let i = -1; i <= 1; i++) box(g, steel, (i * w) / 2, 3.66, 0, 0.058, 1.322, 0.134);
  for (const s of sides) {
    const x = s * (span + w) * 0.5;
    pane(g, x, 1.567, 0, bay, 2.81);
    box(g, clay, x, 0.22, 0, bay, 0.44, 0.184);
    box(g, butter, x, 0.456, 0, bay, 0.048, 0.196);
    for (let i = 0; i <= 6; i++) {
      const post = s * (w + (bay * i) / 6);
      box(g, steel, post, 2.37, 0, i % 3 ? 0.059 : 0.128, 3.86, 0.136);
    }
    for (const post of [s * (w + 0.105), s * (span - 0.181)]) {
      box(g, steel, post, 2.19, 0, 0.195, 4.38, 0.164);
      box(g, clay, post, 2.29, 0.082, 0.082, 4.09, 0.029);
    }
    const corner = s * (span - 0.391);
    box(g, clay, corner, 2.15, 0, 0.725, 4.3, 0.29);
    for (const y of [0.234, 4.14]) box(g, steel, corner, y, 0, 0.796, 0.38, 0.335);
    for (let i = 0; i < 4; i++) box(g, butter, corner + s * (i - 1.5) * 0.161, 2.16, 0.151, 0.04, 3.6, 0.03);
  }
}
function enamel(c) {
  c.fillStyle = "#be4129";
  c.fillRect(0, 0, 1536, 256);
  c.fillStyle = "#ffebc4";
  for (let i = 0; i < 3; i++) {
    const x = 158 + i * 62;
    c.beginPath();
    c.moveTo(x, 182);
    c.lineTo(x + 7, i === 1 ? 63 : 88);
    c.lineTo(x + 65, 145);
    c.lineTo(x + 65, 182);
    c.closePath();
    c.fill();
  }
  c.font = "700 160px system-ui,sans-serif";
  c.letterSpacing = "33px";
  c.textAlign = "center";
  c.fillText("ATELIER", 913, 185, 945);
  for (const x of [38, 1498])
    for (const y of [37, 219]) {
      c.beginPath();
      c.arc(x, y, 8, 0, Math.PI * 2);
      c.fill();
    }
}
function porch(g) {
  const sign = new T.MeshBasicMaterial({ map: paint(1536, 256, enamel) });
  box(g, steel, 0, 3.54, 8.053, 6.6, 0.168, 2.44);
  box(g, clay, 0, 3.468, 8.053, 6.64, 0.06, 2.465);
  for (let i = -7; i <= 7; i++) box(g, elm, i * 0.421, 3.39, 8.09, 0.106, 0.128, 2.29);
  box(g, steel, 0, 3.322, 9.29, 4.81, 0.846, 0.158);
  mesh(g, new T.PlaneGeometry(4.68, 0.78), sign, 0, 3.322, 9.377);
  for (const s of sides) {
    beam(g, steel, [s * 2.93, 4.37, 7.058], [s * 2.93, 3.57, 9.13], 0.068);
    box(g, materials().glow, s * 1.473, 3.414, 8.13, 0.117, 0.063, 2.01);
    const door = place(g, s * 9, 3.047, 0, (s * Math.PI) / 2);
    box(door, steel, 0, 0, 0.21, 2.54, 0.471, 0.109);
    mesh(door, new T.PlaneGeometry(2.43, 0.405), sign, 0, 0, 0.27);
  }
}
