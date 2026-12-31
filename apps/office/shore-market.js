import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
import { stallRows } from "./shore-plan.js";

const ink = 0x313840,
  oak = 0x874431,
  rice = 0xffe6b5,
  honey = 0xecac51;
const sides = [-1, 1];
export function local(x, z, a) {
  const c = Math.cos(a),
    s = Math.sin(a);
  return (form) =>
    (u, y, v, w, h, d, color, yaw = 0, pitch = 0, roll = 0) =>
      form(x + c * u + s * v, y, z - s * u + c * v, w, h, d, color, yaw + a, pitch, roll);
}
function paper(c) {
  c.fillStyle = "#fff3d1";
  c.fillRect(0, 0, 256, 256);
  for (let j = 0; j < 25; j++) {
    c.fillStyle = "#61202575";
    c.fillRect(0, j * 10, 256, 2);
    c.fillStyle = "#fffde7";
    c.fillRect(0, j * 10 + 2, 256, 2);
  }
  for (let j = 0; j < 4; j++) {
    c.fillStyle = "#913336";
    c.beginPath();
    c.arc(32 + j * 64, 128, 26, 0, 7);
    c.fill();
    c.fillStyle = "#ffdf9f";
    c.beginPath();
    c.arc(32 + j * 64, 128, 16, 0, 7);
    c.fill();
  }
}
export function lanterns(g) {
  const map = paint(256, 256, paper);
  const material = new T.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0xff9c45 });
  const globe = g.form(new T.SphereGeometry(0.5, 10, 7), material, false);
  function hang(frame, x, y, z, color) {
    const box = frame(g.box);
    frame(globe)(x, y, z, 0.39, 0.58, 0.39, color);
    for (const s of sides) box(x, y + 0.25 * s, z, 0.23, 0.067, 0.23, ink);
    box(x, y - 0.34, z, 0.068, 0.15, 0.068, honey);
  }
  return {
    hang,
    light: ({ night }) => {
      material.emissiveIntensity = 0.23 + night * 1.8;
    },
  };
}
function tent(g, frame, dye) {
  const box = frame(g.box);
  for (const s of sides) {
    for (const j of sides) {
      box(s * 1.53, 1.41, j * 0.87, 0.12, 2.82, 0.12, oak);
      box(s * 1.53, 0.18, j * 0.87, 0.19, 0.36, 0.19, ink);
    }
    box(0, 2.77, s * 0.9, 3.69, 0.16, 0.17, ink);
    box(0, 1.41 + s * 0.55, -0.867, 3.09, 0.058, 0.057, honey);
    for (let k = -4; k <= 4; k++) {
      const x = k * 0.419,
        color = k % 2 ? rice : dye;
      box(x, 3.03, s * 0.61, 0.419, 0.069, 1.35, color, 0, s * 0.41);
      box(x, 2.64, s * 1.2, 0.418, 0.27, 0.06, color);
      box(x, 2.55, s * 1.24, 0.416, 0.027, 0.024, k % 2 ? dye : rice);
    }
  }
  box(0, 3.329, 0, 3.89, 0.094, 0.129, oak);
  box(0, 1.45, -0.911, 3.11, 1.88, 0.056, dye);
  box(0, 0.44, 0.49, 3.1, 0.86, 0.89, oak);
  box(0, 0.88, 0.5, 3.29, 0.095, 1.069, 0xc5834e);
  for (let j = -5; j <= 5; j++) box(0.278 * j, 0.563, 0.951, 0.27, 0.63, 0.033, dye);
  for (const s of sides) {
    box(1.21 * s, 2.67, 1.043, 0.019, 0.48, 0.019, ink);
    g.hang(frame, 1.21 * s, 2.18, 1.043, rice);
  }
}
function harvest(g, frame, x, kind) {
  const ball = frame(g.facet),
    box = frame(g.box);
  for (let j = 0; j < 14; j++) {
    const a = j * 2.4,
      r = 0.345 * Math.sqrt(j / 13),
      u = x + r * Math.cos(a),
      v = 0.53 + r * Math.sin(a);
    const y = 1.194 - r * 0.42;
    ball(u, y, v, 0.23, 0.217, 0.224, kind % 2 ? 0xf69a22 : 0xc63134);
    ball(u + 0.031, y + 0.116, v, 0.111, 0.045, 0.068, 0x4c8045, a, 0, 0.25);
  }
  box(x, 0.997, 0.5, 1, 0.11, 0.89, 0x965c3d);
}
function catchOfDay(g, frame, x) {
  const ball = frame(g.facet),
    box = frame(g.box);
  for (let k = -1; k <= 1; k++) {
    const u = x + k * 0.26;
    ball(u, 1.047, 0.51, 0.243, 0.189, 0.74, 0x9bcfd3);
    ball(u, 1.092, 0.498, 0.171, 0.133, 0.67, 0x467580);
    box(u + 0.059, 1.115, 0.728, 0.039, 0.03, 0.042, ink);
    for (const s of sides) ball(u + 0.046 * s, 1.055, 0.183, 0.107, 0.068, 0.221, 0x3f6580, s * 0.62);
  }
}
function ceramics(g, frame, x, kind) {
  const ball = frame(g.pot);
  for (let j = 0; j < 3; j++)
    for (const k of sides) {
      const u = x + (j - 1) * 0.294,
        v = 0.49 + k * 0.183,
        h = 0.22 + 0.18 * g.r();
      const color = [0x417981, 0x1e4357, 0xc95c36, 0x679d84][(kind + j + k) % 4];
      ball(u, 1 + h * 0.5, v, 0.25, h, 0.25, color);
      ball(u, 1 + h, v, 0.129, 0.11, 0.129, rice);
      ball(u, 1.07 + h, v, 0.154, 0.055, 0.154, color);
    }
}
function tray(g, frame, x, kind) {
  const box = frame(g.box);
  box(x, 0.964, 0.5, 0.993, 0.08, 0.872, 0xe8c990);
  for (const s of sides) {
    box(x, 0.989, 0.5 + s * 0.429, 1, 0.146, 0.048, 0xc28b5c);
    box(x + s * 0.48, 0.989, 0.5, 0.039, 0.146, 0.899, 0xb87c53);
  }
  if (kind === 0) catchOfDay(g, frame, x);
  else if (kind === 3) ceramics(g, frame, x, kind);
  else harvest(g, frame, x, kind);
}
function bazaar(g) {
  const pot = g.form(new T.CylinderGeometry(0.42, 0.5, 1, 9), new T.MeshLambertMaterial());
  const colors = [0x387580, 0xd6492f, 0xe69939, 0x30597b, 0xc84a42, 0x418076, 0x83474f, 0x339399];
  for (const side of sides)
    for (const [j, z] of stallRows.entries()) {
      const x = side * 3.78,
        yaw = (-side * Math.PI) / 2,
        frame = local(x, z, yaw),
        kind = j + (side + 1) * 2;
      g.block(x, z, 3.78, 2.48, yaw, 3.36);
      g.ao(x, z, 4.45, 5.66);
      g.shine(x - side * 0.73, z, 4);
      tent(g, frame, colors[kind]);
      for (let k = -1; k <= 1; k++) tray({ ...g, pot }, frame, k * 1.04, (kind + Math.abs(k) * (j % 2)) % 4);
    }
}

// Hand-drawn carp: both sides of the cloth carry the same eye.
function scales(c) {
  c.fillStyle = "#fff";
  c.fillRect(0, 0, 512, 512);
  c.strokeStyle = "#372c3e87";
  c.lineWidth = 5;
  for (let i = 0; i < 7; i++)
    for (let j = -1; j < 10; j++) {
      c.beginPath();
      c.arc(136 + i * 46, 57 * j + 28 * (i % 2), 29, -1.52, 1.52);
      c.stroke();
    }
  for (const u of [0, 24, 116, 449, 484]) {
    c.fillStyle = "#45323a";
    c.fillRect(u, 0, 8, 512);
  }
  for (const y of [128, 384])
    for (const [r, tint] of [
      [48, "#35273b"],
      [42, "#ffe3a9"],
      [29, "#22192c"],
    ]) {
      c.fillStyle = tint;
      c.beginPath();
      c.arc(73, y, r, 0, 7);
      c.fill();
    }
}
function streamer(geo, root, l, color) {
  const { pos, uv, colors, index, motion } = geo;
  const tint = new T.Color(color);
  for (let j = 0; j <= 12; j++)
    for (let k = 0; k <= 12; k++) {
      const t = j / 12,
        rad = (0.139 - 0.079 * t + (j === 12 ? 0.049 : 0)) * l,
        angle = (k * Math.PI) / 6;
      const y = Math.cos(angle) * rad,
        z = Math.sin(angle) * rad;
      const n = pos.length / 3;
      pos.push(root.x + t * l, root.y + y, root.z + z);
      motion.push(t * l);
      uv.push(t, k / 12);
      colors.push(tint.r, tint.g, tint.b);
      if (j && k) index.push(n - 14, n - 1, n, n, n - 13, n - 14);
    }
}
function carp(g) {
  const parts = { pos: [], index: [], uv: [], colors: [], motion: [] };
  for (const [j, z] of stallRows.entries()) {
    const s = j % 2 ? -1 : 1,
      x = -3.78 * s;
    g.box(x, 3.43, z, 0.09, 6.86, 0.09, oak);
    g.facet(x, 6.89, z, 0.24, 0.28, 0.24, honey);
    for (let k = 0; k < 3; k++) {
      const y = 6.47 - k * 0.97,
        l = (3.41 - 0.58 * k) * s;
      streamer(parts, new T.Vector3(x, y, z), l, [0xde583d, 0x308597, 0xf5b94d][k]);
    }
  }
  const { pos, index, colors, uv, motion } = parts;
  const geo = new T.BufferGeometry();
  const p = new T.Float32BufferAttribute(pos, 3);
  geo.setAttribute("position", p);
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  const material = new T.MeshLambertMaterial({ side: T.DoubleSide, map: paint(512, 512, scales), vertexColors: true });
  const mesh = new T.Mesh(geo, material);
  g.group.add(mesh);
  return ({ time, reduced }) => {
    if (reduced) return;
    for (let i = 0; i < motion.length; i++) {
      const a = motion[i],
        wave = 3 * time - 3.2 * Math.abs(a) + pos[3 * i + 1] * 0.57;
      p.setY(i, pos[3 * i + 1] + a * 0.054 * Math.sin(wave));
      p.setZ(i, pos[3 * i + 2] + a * 0.13 * Math.cos(wave));
    }
    p.needsUpdate = true;
  };
}
export function market(g) {
  bazaar(g);
  return carp(g);
}
