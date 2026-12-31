import * as T from "./graphics.js";
import { batch } from "./batch.js";

const ink = 0x393747,
  walnut = 0x935941,
  honey = 0xd99b60,
  rice = 0xffeed1,
  brass = 0xe6ac5e,
  jade = 0x428985,
  clay = 0xdf6945,
  ochre = 0xffbf53;
const covers = [jade, walnut, clay, ochre, rice, ink, 0x879db1, 0xc89c98];
const greens = [0x346359, 0x468468, 0x759f52, 0x9ebc61, 0xb0c969];
const pi = Math.PI;

function parquet(rand) {
  const canvas = document.createElement("canvas");
  canvas.width = 2800;
  canvas.height = 2000;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#a37458";
  ctx.fillRect(0, 0, 2800, 2000);
  for (let y = 0; y < 2000; y += 40) {
    for (let x = -Math.floor(rand() * 360); x < 2800; x += 360) {
      ctx.fillStyle = `hsl(${31 + rand() * 4} 57% ${68 + rand() * 9}%)`;
      ctx.fillRect(x, y, 359, 39);
      ctx.fillStyle = "#fff6d965";
      ctx.fillRect(x, y, 359, 1);
      for (let k = 0; k < 34; k++) {
        ctx.fillStyle = rand() < 0.4 ? "#fff7e033" : "#a466371a";
        ctx.fillRect(x + rand() * 260, y + rand() * 38, rand() * 96, rand() * 1.7);
      }
    }
  }
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 8;
  return new T.MeshLambertMaterial({ map });
}

// A folded blade: give the two halves different normals along the central vein.
function foliage() {
  const blade = new T.BufferGeometry();
  blade.setAttribute(
    "position",
    new T.Float32BufferAttribute(
      [
        0, 0, 0, -0.17, 0.32, 0, 0, 0.32, 0.063, 0.17, 0.32, 0, -0.13, 0.7, 0.085, 0, 0.7, 0.14, 0.13, 0.7, 0.085, 0,
        0.935, 0.327,
      ],
      3,
    ),
  );
  blade.setIndex([0, 2, 1, 0, 3, 2, 1, 2, 4, 2, 5, 4, 2, 3, 5, 5, 3, 6, 4, 5, 7, 5, 6, 7]);
  const leaf = blade.toNonIndexed();
  leaf.computeVertexNormals();
  return leaf;
}

function softShadow() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d"),
    falloff = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  falloff.addColorStop(0, "#4930499c");
  falloff.addColorStop(0.52, "#49304964");
  falloff.addColorStop(1, "#49304900");
  ctx.fillStyle = falloff;
  ctx.fillRect(0, 0, 128, 128);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false });
}

export function studio(scene) {
  let seed = 245;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const mats = new Map(),
    cube = new T.BoxGeometry(),
    ball = new T.SphereGeometry(1, 10, 7);
  const glow = new T.MeshBasicMaterial({ color: 0xffecad });
  function group(parent, x = 0, y = 0, z = 0, angle = 0) {
    const g = new T.Group();
    g.position.set(x, y, z);
    g.rotation.y = angle;
    parent.add(g);
    return g;
  }
  const room = group(scene);
  function place(parent, geo, c, x, y, z) {
    if (!mats.has(c)) mats.set(c, c.isMaterial ? c : new T.MeshLambertMaterial({ color: c }));
    const obj = new T.Mesh(geo, mats.get(c));
    obj.position.set(x, y, z);
    parent.add(obj);
    obj.castShadow = obj.receiveShadow = true;
    return obj;
  }
  function box(p, c, x, y, z, w, h, d, r = 0) {
    const m = place(p, r ? new T.RoundedBoxGeometry(w, h, d, 1, r) : cube, c, x, y, z);
    if (!r) m.scale.set(w, h, d);
    return m;
  }
  function oval(p, c, x, y, z, w, h, d) {
    const m = place(p, ball, c, x, y, z);
    m.scale.set(w, h, d);
    return m;
  }
  function can(p, c, x, y, z, r, h, b = r, segments = 16) {
    return place(p, new T.CylinderGeometry(r, b, h, segments), c, x, y, z);
  }
  function stem(p, c, a, b, r) {
    const v = new T.Vector3(...b).sub(new T.Vector3(...a));
    const m = can(p, c, ...a, r, v.length());
    m.position.addScaledVector(v, 0.5);
    m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), v.normalize());
    return m;
  }

  function floor() {
    box(room, ink, 0, -0.18, 0, 14.05, 0.12, 10.05);
    box(room, walnut, 0, -0.073, 0, 14.06, 0.14, 10.06);
    place(room, new T.PlaneGeometry(14, 10), parquet(rand), 0, 0, 0).rotation.x = -pi / 2;
    for (const [x, z, n, angle] of [
      [0, -5, 7, 0],
      [-7, 0, 5, pi / 2],
    ])
      windows(group(room, x, 0, z, angle), n);
  }
  function windows(g, n) {
    for (const [c, y, h, d] of [
      [ink, 0.13, 0.26, 0.15],
      [honey, 0.26, 0.045, 0.35],
      [ink, 2.99, 0.05, 0.1],
      [ink, 3.53, 0.17, 0.18],
      [honey, 3.63, 0.08, 0.28],
    ])
      box(g, c, 0, y, 0, n * 2, h, d);
    for (let x = -n; x <= n; x += 2) {
      box(g, ink, x, 1.85, 0, 0.075, 3.32, 0.14);
      box(g, walnut, x, 1.85, 0.078, 0.048, 3.32, 0.02);
      if (x === n) break;
      const count = pick([4, 5, 6, 9, 10]);
      for (let i = 0; i < count; i++)
        box(g, honey, x + 1, 3.44 - i * 0.052, 0.116, 1.965, 0.016, 0.095).rotation.x = -0.54;
      for (const dx of [0.26, 1.74]) box(g, walnut, x + dx, 3.45 - count * 0.026, 0.165, 0.017, count * 0.052, 0.008);
      stem(g, ink, [x + 1.88, 3.46, 0.185], [x + 1.88, 2.58, 0.185], 0.004);
      oval(g, brass, x + 1.88, 2.56, 0.185, 0.017, 0.045, 0.017);
    }
  }
  function pot(g, h, c) {
    can(g, c, 0, h * 0.45, 0, h * 0.53, h * 0.9, h * 0.39);
    can(g, c, 0, h * 0.89, 0, h * 0.57, h * 0.16);
    can(g, ink, 0, h * 0.97, 0, h * 0.49, 0.012);
  }
  const leaf = foliage(),
    shade = softShadow();
  for (const color of greens) mats.set(color, new T.MeshLambertMaterial({ color, side: T.DoubleSide }));
  function contact(p, x, y, z, w, d) {
    const m = place(p, new T.PlaneGeometry(w, d), shade, x, y + 0.003, z);
    m.rotation.x = -pi / 2;
    m.castShadow = m.receiveShadow = false;
  }
  function spray(g, x, y, z, s) {
    for (let i = 0; i < 13; i++) {
      const a = i * 2.4,
        l = (0.7 + rand() * 0.45) * s,
        tilt = 0.25 + i * 0.1;
      const m = place(g, leaf, pick(greens), x, y, z);
      m.scale.setScalar(l);
      m.rotation.set(tilt, a, 0, "YXZ");
    }
  }
  function plant(p, x, y, z, size, c = rice) {
    const g = group(p, x, y, z);
    g.scale.setScalar(size);
    if (!y) contact(g, 0, 0, 0, 0.79, 0.79);
    pot(g, 0.42, c);
    for (let i = 0; i < 5; i++) {
      const a = i * 2.4,
        h = 1.67 - i * 0.206,
        u = Math.sin(a) * i * 0.085,
        v = Math.cos(a) * i * 0.085;
      stem(g, 0x58664a, [0, 0.38, 0], [u, h, v], 0.013);
      spray(g, u, h, v, 0.46);
    }
  }
  function hanging(p, x, z) {
    const g = group(p, x, 2.41, z);
    pot(g, 0.235, pick([clay, rice, brass]));
    for (const side of [-1, 1]) stem(g, walnut, [side * 0.13, 0.2, 0], [0, 1.18, -0.24], 0.006);
    spray(g, 0, 0.224, 0, 0.32);
    for (let i = 0; i < 7; i++) {
      const a = 2.4 * i,
        h = 4 + Math.floor(rand() * 10);
      for (let j = 0; j < h; j++) {
        const m = place(
          g,
          leaf,
          pick(greens),
          Math.sin(a) * 0.165 + Math.sin(j * 1.8) * 0.035,
          0.27 - 0.065 * j,
          Math.cos(a) * 0.165,
        );
        m.scale.set(0.325, 0.172, 0.217);
        m.rotation.set(0.12, a, pi + 0.48 * Math.sin(j * 2), "YXZ");
      }
    }
  }
  function books(p, x, y, z, n) {
    for (let i = 0; i < n; i++) {
      const h = 0.195 + rand() * 0.113,
        w = 0.028 + rand() * 0.052;
      box(p, pick(covers), x + w / 2, y + h / 2, z, w, h, 0.187);
      box(p, rice, x + w / 2, y + h * 0.72, z + 0.094, w * 0.76, 0.012, 0.003);
      box(p, brass, x + w / 2, y + 0.025, z + 0.094, w, 0.006, 0.003);
      x += w + 0.004;
    }
  }
  function mug(g, x, y, z, c) {
    contact(g, x, y, z, 0.213, 0.213);
    can(g, c, x, y + 0.056, z, 0.054, 0.112, 0.043);
    can(g, walnut, x, y + 0.112, z, 0.045, 0.002);
    place(g, new T.TorusGeometry(0.033, 0.008, 5, 12), c, x + 0.058, y + 0.06, z);
  }
  function coffee(g) {
    contact(g, 0, 0, 0, 0.979, 0.716);
    box(g, clay, 0, 0.26, 0, 0.63, 0.52, 0.36, 0.063);
    box(g, ink, 0, 0.23, 0.179, 0.51, 0.32, 0.08, 0.025);
    box(g, clay, 0, 0.42, 0.14, 0.63, 0.183, 0.25, 0.035);
    box(g, ink, 0, 0.044, 0.19, 0.59, 0.072, 0.3, 0.018);
    for (const x of [-0.143, 0.143]) {
      can(g, brass, x, 0.313, 0.226, 0.067, 0.066);
      mug(g, x, 0.08, 0.22, rice);
      can(g, ink, x, 0.424, 0.273, 0.043, 0.042).rotation.x = pi / 2;
    }
    can(g, rice, 0, 0.428, 0.27, 0.056, 0.026).rotation.x = pi / 2;
    box(g, ink, 0, 0.438, 0.285, 0.005, 0.043, 0.005).rotation.z = 0.68;
    for (const x of [-0.17, 0, 0.17]) mug(g, x, 0.52, 0, rice);
  }
  function kitchen() {
    const g = group(room, -4.45, 0, -4.43);
    for (let i = 0; i < 6; i++) contact(g, -2 + i * 0.638, 0, 0, 1.48, 1.39);
    box(g, jade, 0, 0.43, 0, 3.05, 0.85, 0.67);
    for (let i = -2; i <= 2; i++) {
      box(g, 0x70a59c, i * 0.602, 0.453, 0.345, 0.588, 0.753, 0.046, 0.014);
      box(g, brass, i * 0.602, 0.73, 0.39, 0.165, 0.023, 0.048);
    }
    box(g, rice, 0, 0.88, 0, 3.12, 0.082, 0.77, 0.024);
    box(g, walnut, 0, 1.283, -0.347, 3.05, 0.77, 0.055);
    for (let i = -8; i <= 8; i++)
      for (let j = 0; j < 4; j++)
        box(g, pick([rice, 0xefe0c7, 0xf6d9b1]), i * 0.1795, 1.011 + j * 0.18, -0.314, 0.175, 0.175, 0.03);
    box(g, honey, 0, 1.68, -0.192, 3.15, 0.075, 0.4);
    box(g, glow, 0, 1.637, -0.083, 3, 0.016, 0.02);
    box(g, rice, -1.95, 0.98, 0.02, 0.814, 1.95, 0.73, 0.073);
    box(g, ink, -1.95, 1.383, 0.02, 0.817, 0.029, 0.733);
    for (const y of [1.135, 1.548]) box(g, brass, -1.728, y, 0.41, 0.046, 0.273, 0.067, 0.02);
    for (let i = 0; i < 5; i++)
      box(
        g,
        pick(covers),
        -2.13 + rand() * 0.255,
        0.77 + rand() * 0.524,
        0.39 + i * 0.003,
        0.118,
        0.156,
        0.007,
      ).rotation.z = rand() - 0.5;
    coffee(group(g, 0.84, 0.921, -0.057));
    plant(g, -1.94, 1.955, 0.014, 0.418, clay);
    for (let i = 0; i < 4; i++) {
      const h = 0.17 + 0.1 * rand();
      can(g, pick([walnut, clay, jade]), -0.13 + i * 0.226, 0.92 + h / 2, -0.13, 0.084, h);
      can(g, brass, -0.13 + i * 0.226, 0.94 + h, -0.13, 0.085, 0.04);
      mug(g, 0.23 + i * 0.273, 1.72, -0.14, pick(covers));
    }
    box(g, ink, -0.873, 0.923, 0, 0.75, 0.019, 0.462, 0.009);
    box(g, 0x849599, -0.873, 0.934, 0, 0.676, 0.01, 0.408);
    stem(g, brass, [-0.86, 0.92, -0.244], [-0.86, 1.28, -0.244], 0.02);
    stem(g, brass, [-0.86, 1.28, -0.244], [-0.86, 1.28, 0], 0.02);
    books(g, -1.385, 1.72, -0.15, 10);
    plant(g, 1.293, 1.72, -0.166, 0.332);
  }
  function couch(g, n, c) {
    const w = 0.76 * n + 0.24;
    for (const x of [w / 2 - 0.104, -w / 2 + 0.104]) {
      for (const z of [-0.292, 0.292]) can(g, walnut, x, 0.124, z, 0.042, 0.246, 0.028);
      box(g, c, x, 0.475, 0, 0.208, 0.52, 0.846, 0.072);
    }
    box(g, walnut, 0, 0.197, 0, w, 0.09, 0.75, 0.04);
    box(g, c, 0, 0.274, 0, w, 0.153, 0.855, 0.064);
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * 0.755;
      contact(g, x, n === 3 ? 0.02 : 0, 0, 1.62, 1.365);
      box(g, c, x, 0.393, 0.068, 0.75, 0.183, 0.744, 0.071);
      box(g, c, x, 0.63, -0.305, 0.765, 0.724, 0.247, 0.108).rotation.x = -0.133;
      for (const dx of [-0.153, 0.153]) oval(g, ink, x + dx, 0.754, -0.162, 0.019, 0.023, 0.009);
    }
    for (const side of n === 1 ? [1] : [-1, 1]) {
      const pillow = group(g, side * (w / 2 - 0.42), 0.673, -0.024, -side * 0.335);
      pillow.rotation.z = -0.3 * side;
      pillow.rotation.x = -0.32;
      box(pillow, side === 1 ? ochre : rice, 0, 0, 0, 0.418, 0.408, 0.179, 0.087);
      oval(pillow, side === 1 ? clay : jade, 0, 0, 0.075, 0.127, 0.127, 0.024);
    }
  }
  function lamp(x, z) {
    const g = group(room, x, 0, z);
    contact(g, 0, 0, 0, 0.78, 0.78);
    can(g, ink, 0, 0.042, 0, 0.216, 0.066);
    can(g, brass, 0, 0.85, 0, 0.021, 1.7);
    oval(g, glow, 0, 1.641, 0, 0.324, 0.43, 0.324);
    for (let i = -5; i <= 5; i++) {
      const r = 0.325 * Math.sqrt(1 - (i * 0.174) ** 2);
      can(g, i % 5 === 0 ? walnut : 0xffcf80, 0, 1.641 + i * 0.075, 0, r, 0.009);
    }
    can(g, ink, 0, 2.057, 0, 0.094, 0.043);
  }
  function lounge() {
    const g = group(room, 3.272, 0, -4.343);
    box(g, rice, 0, 0.009, 0.178, 3.472, 0.018, 1.47);
    for (const side of [-1, 1]) {
      for (let i = 0; i < 6; i++)
        box(g, i % 3 ? clay : ochre, side * (1.435 + 0.048 * i), 0.02, 0.178, 0.028, 0.006, 1.469);
      for (let i = 0; i < 32; i++) box(g, rice, side * 1.768, 0.009, -0.523 + i * 0.045, 0.095, 0.012, 0.021);
    }
    couch(g, 3, jade);
    lamp(1.428, -4.159);
    const t = group(room, 5.367, 0, -3.768, -0.167);
    for (let i = 0; i < 3; i++) {
      const foot = group(t, 0, 0, 0, i * 2.094);
      stem(foot, ink, [0.33, 0.018, 0], [0.19, 0.44, 0], 0.027);
    }
    contact(t, 0, 0, 0, 1.326, 1.326);
    can(t, walnut, 0, 0.419, 0, 0.49, 0.044);
    can(t, honey, 0, 0.45, 0, 0.503, 0.032);
    for (let i = 0; i < 3; i++)
      box(t, pick(covers), -0.175, 0.487 + i * 0.043, 0.091, 0.259, 0.04, 0.311, 0.009).rotation.y = rand() * 0.3;
    mug(t, 0.189, 0.467, 0.078, rice);
    plant(t, 0.03, 0.467, -0.223, 0.19, clay);
    plant(room, 6.21, 0, -4.362, 1.13, clay);
    couch(group(room, 6.292, 0, -2.373, -1.851), 1, clay);
  }
  function library() {
    const g = group(room, -6.556, 0, 3.386, pi / 2);
    for (const x of [-0.94, 0, 0.94]) contact(g, x, 0, 0, 1.612, 0.87);
    box(g, walnut, 0, 1.17, -0.18, 2.716, 2.297, 0.044);
    for (const x of [-1.346, 1.346]) box(g, honey, x, 1.17, 0.024, 0.067, 2.332, 0.429);
    for (let i = 0; i < 6; i++) {
      const y = 0.108 + i * 0.442;
      box(g, honey, 0, y, 0.024, 2.694, 0.047, 0.43);
      if (i === 5) break;
      for (const x of [-0.44, 0.44]) box(g, honey, x, y + 0.221, 0, 0.051, 0.439, 0.385);
      for (let j = 0; j < 3; j++) {
        const x = -0.875 + 0.875 * j;
        if ((i + j) % 4 === 0) {
          box(g, jade, x, y + 0.188, 0.052, 0.689, 0.33, 0.342, 0.018);
          box(g, brass, x, y + 0.225, 0.225, 0.188, 0.077, 0.015);
          box(g, rice, x, y + 0.225, 0.235, 0.148, 0.051, 0.005);
        } else books(g, x - 0.373, y + 0.024, 0.09, 11);
      }
    }
    plant(g, -0.987, 2.342, 0.012, 0.386, clay);
    plant(g, 0.981, 2.342, 0.012, 0.269);
    can(room, clay, -5.826, 0.016, 3.238, 0.944, 0.024, 0.944, 64);
    for (let i = 0; i < 3; i++)
      place(room, new T.TorusGeometry(0.876 - i * 0.043, 0.012, 4, 64), rice, -5.826, 0.029, 3.238).rotation.x = pi / 2;
    couch(group(room, -5.664, 0.03, 3.626, pi * 0.81), 1, ochre);
    lamp(-5.773, 2.385);
  }
  function stereo() {
    const g = group(room, -0.946, 0, -4.414);
    for (const x of [-0.8, 0, 0.8]) contact(g, x, 0, 0, 1.631, 1.13);
    for (const x of [-1.04, 1.04]) for (const z of [-0.179, 0.179]) can(g, ink, x, 0.108, z, 0.049, 0.216, 0.028);
    box(g, walnut, 0, 0.449, 0, 2.4, 0.536, 0.56, 0.026);
    box(g, honey, 0, 0.719, 0, 2.45, 0.056, 0.58, 0.02);
    for (let i = 0; i < 49; i++) box(g, honey, -1.147 + i * 0.048, 0.441, 0.283, 0.027, 0.429, 0.024);
    for (const x of [-0.921, 0.921]) {
      box(g, ink, x, 1.043, 0, 0.397, 0.59, 0.37, 0.023);
      for (const y of [0.932, 1.198]) {
        const r = y < 1 ? 0.144 : 0.082;
        can(g, brass, x, y, 0.187, r, 0.023).rotation.x = pi / 2;
        can(g, ink, x, y, 0.211, r * 0.88, 0.045).rotation.x = pi / 2;
        oval(g, 0x6c5b64, x, y, 0.235, r * 0.39, r * 0.39, 0.029);
      }
    }
    box(g, rice, -0.165, 0.796, 0.042, 0.666, 0.097, 0.434, 0.018);
    can(g, ink, -0.218, 0.866, 0.036, 0.202, 0.045);
    can(g, clay, -0.218, 0.89, 0.036, 0.071, 0.008);
    can(g, rice, -0.218, 0.9, 0.036, 0.011, 0.024);
    stem(g, brass, [0.096, 0.914, -0.116], [-0.061, 0.914, 0.124], 0.009);
    box(g, ink, -0.061, 0.902, 0.124, 0.035, 0.034, 0.05);
    books(g, 0.27, 0.75, 0.051, 6);
    plant(g, 0.881, 1.338, 0, 0.238);
  }
  function trough(x, z, angle) {
    const g = group(room, x, 0, z, angle);
    for (const u of [-0.61, 0, 0.61]) contact(g, u, 0, 0, 1.373, 0.692);
    box(g, walnut, 0, 0.212, 0, 1.849, 0.348, 0.406, 0.024);
    box(g, ink, 0, 0.387, 0, 1.75, 0.012, 0.355);
    for (let i = 0; i < 4; i++)
      for (const side of [-1, 1]) box(g, honey, 0, 0.091 + i * 0.083, side * 0.207, 1.847, 0.071, 0.021);
    for (let i = 0; i < 9; i++) spray(g, -0.8 + i * 0.202, 0.396, (rand() - 0.5) * 0.2, 0.258 + rand() * 0.24);
  }
  function chime(x) {
    const g = group(room, x, 2.79, -4.655);
    can(g, ink, 0, 0.373, 0, 0.004, 0.782);
    oval(g, jade, 0, 0, 0, 0.109, 0.094, 0.109);
    can(g, brass, 0, -0.054, 0, 0.111, 0.023);
    const tail = group(scene, x, 2.74, -4.655);
    can(tail, brass, 0, -0.096, 0, 0.005, 0.204);
    box(tail, clay, 0, -0.328, 0, 0.074, 0.314, 0.004);
    can(tail, rice, 0, -0.243, 0, 0.023, 0.006).rotation.x = pi / 2;
    return tail;
  }
  function nap() {
    const cat = group(room, 3.64, 0.485, -4.184, -0.095);
    const breathing = group(scene, cat.position.x, cat.position.y, cat.position.z, cat.rotation.y);
    const apricot = 0xf89b52;
    contact(room, 3.64, 0.485, -4.184, 0.86, 0.517);
    place(breathing, new T.SphereGeometry(1, 24, 16), apricot, 0.057, 0.114, 0).scale.set(0.236, 0.132, 0.162);
    for (let i = 0; i < 3; i++) {
      const x = 0.014 + i * 0.069;
      const radius = Math.sqrt(1 - ((x - 0.057) / 0.236) ** 2);
      const stripe = new T.TorusGeometry(radius, 0.076, 6, 16, 2.28);
      stripe.rotateZ(0.426);
      stripe.rotateY(pi / 2);
      stripe.scale(0.185, 0.132, 0.162);
      place(breathing, stripe, clay, x, 0.114, 0);
    }
    const line = new T.CatmullRomCurve3(
      [
        [0.203, 0.1, -0.066],
        [0.295, 0.062, 0.014],
        [0.245, 0.056, 0.145],
        [0.127, 0.039, 0.203],
        [0.008, 0.04, 0.201],
      ].map((v) => new T.Vector3(...v)),
    );
    place(cat, new T.TubeGeometry(line, 16, 0.037, 8, false), apricot, 0, 0, 0);
    oval(cat, rice, -0.012, 0.04, 0.2, 0.071, 0.038, 0.039);
    const head = group(cat, -0.139, 0.125, 0.082, -0.137);
    head.rotation.z = -0.185;
    oval(head, rice, 0, 0, 0, 0.155, 0.124, 0.129);
    for (const side of [-1, 1]) {
      oval(cat, rice, -0.145 + 0.072 * side, 0.037, 0.184, 0.064, 0.036, 0.066);
      const ear = group(head, 0.094 * side, 0.111, -0.008);
      ear.rotation.z = -side * 0.36;
      can(ear, apricot, 0, 0, 0, 0.006, 0.125, 0.074, 5);
      can(ear, clay, 0, 0, 0.036, 0.003, 0.079, 0.046, 5);
      oval(head, apricot, 0.069 * side, 0.059, -0.005, 0.075, 0.062, 0.108);
      for (const j of [-1, 1]) {
        const x = 0.057 * side;
        stem(head, ink, [x, -0.009, 0.126], [x + j * 0.027, 0.005, 0.123 - side * j * 0.011], 0.005);
        stem(head, walnut, [side * 0.082, -0.029, 0.099], [side * 0.177, -0.029 + j * 0.017, 0.124], 0.002);
      }
    }
    oval(head, clay, 0, -0.034, 0.125, 0.014, 0.011, 0.008);
    return batch(breathing);
  }
  floor();
  kitchen();
  stereo();
  lounge();
  library();
  for (const x of [-4.974, -2.935, 0.943, 4.984]) hanging(room, x, -4.71);
  for (const z of [-3.16, -0.78, 1.262]) hanging(room, -6.627, z);
  plant(room, 0.77, 0, -4.242, 0.97);
  plant(room, -6.301, 0, -2.995, 1.08, clay);
  trough(-3.434, 4.682, 0);
  trough(3.485, 4.682, 0);
  trough(6.69, 0.545, pi / 2);
  const tail = chime(2.45);
  const cat = nap();
  batch(room);
  return (seconds) => {
    cat.scale.y = 1 + 0.032 * Math.sin(2.695 * seconds);
    tail.rotation.z = 0.179 * Math.sin(2.29 * seconds);
    tail.rotation.y = 0.628 * Math.sin(1.378 * seconds);
  };
}
