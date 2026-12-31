import * as T from "./graphics.js";
import { part, paint, decal, ink, brass, paper } from "./ops-model.js";

function compass(c, w, h) {
  c.translate(w / 2, h / 2);
  for (const [r, stroke, width] of [
    [454, "#775d4088", 4],
    [432, "#18474c90", 7],
    [369, "#9b6a438f", 3],
    [131, "#9b6a438f", 3],
    [22, "#875534ce", 7],
  ]) {
    c.beginPath();
    c.arc(0, 0, r, 0, Math.PI * 2);
    c.lineWidth = width;
    c.strokeStyle = stroke;
    c.stroke();
  }
  for (let i = 1; i <= 120; i++) {
    c.rotate(Math.PI / 60);
    c.fillStyle = "#4d5458a0";
    c.fillRect(-1.5, -418, 3, i % 5 ? 14 : 35);
    if (i % 15 === 0) {
      c.beginPath();
      c.moveTo(0, -347);
      c.lineTo(26, -82);
      c.lineTo(0, -43);
      c.lineTo(-26, -82);
      c.closePath();
      c.fillStyle = i === 120 ? "#bc512dcc" : "#245359a6";
      c.fill();
    }
  }
}
export function inlay({ root, kit }) {
  kit.action({ id: "compass", kind: "map", label: "Campus map", x: 0, y: 0.008, z: 0.34, w: 1.84, h: 0.016, d: 1.84 });
  const rose = paint(1024, 1024, compass);
  rose.transparent = true;
  rose.depthWrite = false;
  decal(root, rose, 0, 0.003, 0.34, 4.11, 4.11).rotation.x = -Math.PI / 2;
}
// Fold each leaf down its length. The lacquered planter is also the end
// stop on the video wall; leave the aisle in front of the glazing clear.
function leaf(m, g, i) {
  const a = i * 2.4,
    layer = i % 8,
    length = 0.564 + 0.08 * layer;
  const stem = part(g, 0, 0.551 + 0.114 * layer, 0, a);
  stem.rotation.x = 1.09 - 0.094 * layer;
  const shade = [0x4c8959, 0x76a858, 0x346959, 0x9cbb57, 0x39715a];
  const geo = new T.SphereGeometry(1, 7, 5),
    p = geo.getAttribute("position");
  for (let j = 0; j < p.count; j++) {
    const t = 0.5 + p.getY(j) * 0.5,
      d = Math.sin(t * Math.PI);
    p.setXYZ(j, p.getX(j) * 0.144 * d, t * length, 0.021 * p.getZ(j) + 0.42 * t * t - 0.029 * Math.abs(p.getX(j)));
  }
  geo.computeVertexNormals();
  m.add(stem, shade[i % 5], geo, 0, 0, 0);
}
export function foliage(m, side) {
  const { root, post, kit, shade } = m;
  const x = side * 7.73,
    z = -3.73;
  kit.block(x, z, 0.829, 0.829, 0, 1.35);
  const g = part(root, x, 0, z);
  shade(g, 0, 0, 1.38, 1.38);
  post(g, ink, 0, 0.047, 0, 0.32, 0.094);
  post(g, paper, 0, 0.322, 0, 0.426, 0.48, 0.32);
  post(g, brass, 0, 0.49, 0, 0.426, 0.034);
  post(g, ink, 0, 0.568, 0, 0.39, 0.018);
  post(g, 0x4f8547, 0, 0.986, 0, 0.025, 0.817, 0.045);
  for (let i = 0; i < 35; i++) leaf(m, g, i);
}

// Transparent ink above shaped keycaps and the rounded desktop. Both
// panels share these decals, including the knot near the inward edge.
function keycaps(c) {
  c.fillStyle = "#242237";
  c.font = "500 32px monospace";
  c.textAlign = "center";
  ["⎋1234567890-=⌫", "⇥QWERTYUIOP[]↵", "⇪ASDFGHJKL;'╱↵", "⇧ZXCVBNM,./↑⇧↵", "⌃⌥⌘       ←↓→◆"].forEach((row, i) => {
    let x = 32;
    for (const key of row) {
      c.fillText(key, x, 41 + i * 64);
      x += 64;
    }
  });
}
function grain(c, w, h) {
  for (let i = 0; i < 425; i++) {
    const x = (i * 457) % w,
      y = (i * 37) % h;
    c.fillStyle = i % 3 ? "#85401a31" : "#ffe1a43e";
    c.fillRect(x, y, 12 + ((i * 71) % 120), 1);
  }
  for (let i = 0; i < 6; i++) {
    c.beginPath();
    c.ellipse(329, 133, i * 19 + 9, 2 + i * 3, 0.013, 0, Math.PI * 2);
    c.strokeStyle = "#6f391f3b";
    c.stroke();
  }
}
// A single maker’s mark stamped on the recorder and the satellite consoles.
function wings(c, w, h) {
  c.translate(w / 2, h / 2);
  c.fillStyle = "#ffd284";
  for (const side of [-1, 1]) {
    for (let j = 0; j < 3; j++) c.fillRect(side * 48, -22 + 20 * j, side * (124 - j * 25), 10);
  }
  c.beginPath();
  for (let j = 0; j < 8; j++) {
    const r = j % 2 === 0 ? 42 : 14;
    c.lineTo(Math.cos((j * Math.PI) / 4) * r, Math.sin((j * Math.PI) / 4) * r);
  }
  c.fill();
  c.strokeStyle = "#bad2d4";
  c.lineWidth = 3;
  c.beginPath();
  c.arc(0, 0, 51, 0, 2 * Math.PI);
  c.stroke();
}
export function detailing() {
  const mark = paint(360, 120, wings),
    legends = paint(896, 320, keycaps),
    timber = paint(1280, 384, grain);
  mark.alphaTest = 0.42;
  legends.transparent = timber.transparent = true;
  legends.depthWrite = timber.depthWrite = false;
  return {
    badge(g, x, y, z, w) {
      decal(g, mark, x, y, z, w, w / 3);
    },
    keys(g) {
      const face = decal(g, legends, 0, 0.854, 0, 0.434, 0.15);
      face.rotation.x = -Math.PI / 2 + 0.033;
    },
    grain(g) {
      decal(g, timber, 0, 0.7831, 0, 3.208, 0.979).rotation.x = -Math.PI / 2;
    },
  };
}
