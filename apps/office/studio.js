import { koi } from "./atelier-kites.js";
import { workshopArt, printTray, surfaceGrain } from "./atelier-paper.js";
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

export function atelier(kit) {
  const { group: scene, action, block, seat, sound } = kit;
  const art = workshopArt();
  let seed = 245;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const paint = new T.MeshLambertMaterial({ vertexColors: true }),
    enamel = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }),
    mats = new Map(),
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
  // Warm light at the upper rim, cool pigment toward the base. Bake it
  // once, in each object's frame, so the finish survives rigid batching.
  const oak = surfaceGrain(false),
    linen = surfaceGrain(true);
  function finish(m) {
    if (!m.material?.isMeshLambertMaterial || m.material.map) return;
    const geo = m.geometry.clone(),
      { position, normal, uv } = geo.attributes;
    const colors = new Float32Array(position.count * 3);
    const tint = m.material.color;
    const wood = m.material === mats.get(honey) || m.material === mats.get(walnut);
    geo.computeBoundingBox();
    const { min, max } = geo.boundingBox;
    const height = Math.max(0.0001, max.y - min.y);
    const strength = Math.min(1, height * m.scale.y * 9);
    for (let i = 0; i < position.count; i++) {
      const y = (position.getY(i) - min.y) / height;
      const shadow = strength * (0.22 - 0.45 * y) + 0.15 * normal.getX(i) - 0.085 * normal.getZ(i);
      colors[i * 3] = tint.r * (1 - shadow);
      colors[i * 3 + 1] = tint.g * (1 - shadow * 0.95);
      colors[i * 3 + 2] = tint.b * (1 - shadow * 0.71);
      if (uv && (wood || m.userData.weave)) {
        const x = position.getX(i) * m.scale.x,
          yPos = position.getY(i) * m.scale.y,
          z = position.getZ(i) * m.scale.z;
        uv.setXY(i, x + 0.85 * z, yPos + 0.75 * z);
      }
    }
    geo.setAttribute("color", new T.BufferAttribute(colors, 3));
    m.geometry = geo;
    m.material = finishMaterial(m, wood);
  }
  function finishMaterial(m, wood) {
    if (m.userData.weave) return linen;
    if (wood) return oak;
    return m.material.side === T.DoubleSide ? enamel : paint;
  }
  function assemble(g) {
    g.traverse(finish);
    return batch(g);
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
    const m = can(p, c, ...a, r, v.length(), r, 6);
    m.position.addScaledVector(v, 0.5);
    m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), v.normalize());
    return m;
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
    const g = group(p, x, 3.025, z);
    pot(g, 0.235, pick([clay, rice, brass]));
    for (const side of [-1, 1]) stem(g, walnut, [side * 0.13, 0.2, 0], [0, 1.575, -0.24], 0.006);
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
  function mandarins(g) {
    const fruit = group(g, 0.218, 0.921, 0.174);
    contact(fruit, 0, 0, 0, 0.501, 0.331);
    can(fruit, jade, 0, 0.042, 0, 0.166, 0.083, 0.083);
    can(fruit, ochre, 0, 0.085, 0, 0.166, 0.006);
    for (let i = 0; i < 7; i++) {
      const x = i ? 0.096 * Math.cos((i * pi) / 3) : 0,
        z = i ? 0.096 * Math.sin((i * pi) / 3) : 0,
        y = i ? 0.099 : 0.164;
      oval(fruit, i % 2 ? 0xff9732 : 0xffb838, x, y, z, 0.053, 0.048, 0.053);
      oval(fruit, greens[1], x + 0.01, y + 0.048, z, 0.024, 0.005, 0.011).rotation.z = 0.3;
    }
  }
  function kitchen() {
    const g = group(room, -4.45, 0, -6.16);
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
      place(
        g,
        art.card(i, 0.118, 0.156),
        art.material,
        -2.13 + rand() * 0.255,
        0.77 + rand() * 0.524,
        0.39 + i * 0.003,
      ).rotation.z = rand() - 0.5;
    coffee(group(g, 0.84, 0.921, -0.057));
    plant(g, -1.94, 1.955, 0.014, 0.418, clay);
    for (let i = 0; i < 4; i++) {
      const h = 0.17 + 0.1 * rand();
      can(g, pick([walnut, clay, jade]), -0.29 + i * 0.215, 0.92 + h / 2, -0.13, 0.084, h);
      can(g, brass, -0.29 + i * 0.215, 0.94 + h, -0.13, 0.085, 0.04);
      mug(g, 0.23 + i * 0.273, 1.72, -0.14, pick(covers));
    }
    mandarins(g);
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
    for (const side of n === 1 ? [1] : [-1, 1]) pillowAt(g, side, w);
    g.traverse((m) => {
      if (m.material === mats.get(c)) m.userData.weave = true;
    });
  }
  function pillowAt(g, side, w) {
    const pillow = group(g, side * (w / 2 - 0.42), 0.673, -0.024, -side * 0.335);
    pillow.rotation.z = -0.3 * side;
    pillow.rotation.x = -0.32;
    const embroidery = side === 1 ? rice : jade;
    box(pillow, side === 1 ? ochre : rice, 0, 0, 0, 0.418, 0.408, 0.179, 0.087);
    place(pillow, new T.TorusGeometry(0.139, 0.003, 4, 44), embroidery, 0, 0, 0.091);
    oval(pillow, side === 1 ? clay : jade, 0, 0, 0.075, 0.127, 0.127, 0.024);
  }
  function lamp(id, x, z) {
    const paper = new T.MeshBasicMaterial({ color: 0xffe6a8 });
    let lit = true;
    block(x, z, 0.46, 0.46, 0, 2.08);
    action({
      id,
      kind: "light",
      label: () => (lit ? "Turn off paper lantern" : "Light paper lantern"),
      x,
      y: 1.65,
      z,
      w: 0.66,
      h: 0.88,
      d: 0.66,
      run() {
        lit = !lit;
        paper.color.set(lit ? 0xffe6a8 : 0xb7a494);
        sound("click");
      },
    });
    const g = group(room, x, 0, z);
    contact(g, 0, 0, 0, 0.78, 0.78);
    can(g, ink, 0, 0.042, 0, 0.216, 0.066);
    can(g, brass, 0, 0.85, 0, 0.021, 1.7);
    place(g, new T.SphereGeometry(1, 24, 22), paper, 0, 1.641, 0).scale.set(0.324, 0.43, 0.324);
    for (let i = -5; i <= 5; i++) {
      const r = 0.33 * Math.sqrt(1 - (i * 0.174) ** 2);
      can(g, i % 5 === 0 ? walnut : 0xffcf80, 0, 1.641 + i * 0.075, 0, r, 0.009, r, 32);
    }
    can(g, ink, 0, 2.057, 0, 0.094, 0.043);
  }
  function lounge() {
    const g = group(room, 3.272, 0, -6.05);
    box(g, rice, 0, 0.009, 0.178, 3.472, 0.018, 1.47);
    for (const side of [-1, 1]) {
      for (let i = 0; i < 6; i++)
        box(g, i % 3 ? clay : ochre, side * (1.435 + 0.048 * i), 0.02, 0.178, 0.028, 0.006, 1.469);
      for (let i = 0; i < 32; i++) box(g, rice, side * 1.768, 0.009, -0.523 + i * 0.045, 0.095, 0.012, 0.021);
    }
    couch(g, 3, jade);
    lamp("east-lamp", 1.428, -5.866);
    const t = group(room, 5.367, 0, -5.475, -0.167);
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
    plant(room, 6.34, 0, -6.052, 1.13, clay);
    couch(group(room, 6.86, 0, -4.93, -1.314), 1, clay);
  }
  function library() {
    const g = group(room, -8.33, 0, 4.08, pi / 2);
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
    can(room, clay, -6.73, 0.016, 4.14, 0.944, 0.024, 0.944, 64);
    for (let i = 0; i < 3; i++)
      place(room, new T.TorusGeometry(0.876 - i * 0.043, 0.012, 4, 64), rice, -6.73, 0.029, 4.14).rotation.x = pi / 2;
    couch(group(room, -6.57, 0.03, 4.53, pi * 0.738), 1, ochre);
    lamp("west-lamp", -6.92, 3.245);
  }
  function stereo() {
    const g = group(room, -0.946, 0, -6.16);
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
    const disc = group(scene, -1.164, 0.895, -6.124);
    box(disc, rice, 0.041, 0, 0, 0.033, 0.001, 0.01);
    for (let i = 1; i <= 8; i++)
      place(g, new T.TorusGeometry(0.084 + i * 0.013, 0.0009, 3, 36), 0x5b5260, -0.218, 0.8885, 0.036).rotation.x =
        pi / 2;
    can(g, rice, -0.218, 0.9, 0.036, 0.011, 0.024);
    stem(g, brass, [0.096, 0.914, -0.116], [-0.061, 0.914, 0.124], 0.009);
    box(g, ink, -0.061, 0.902, 0.124, 0.035, 0.034, 0.05);
    books(g, 0.27, 0.75, 0.051, 6);
    plant(g, 0.881, 1.338, 0, 0.238);
    action({
      id: "record",
      kind: "music",
      label: "Use the turntable",
      x: -0.946,
      y: 0.96,
      z: -6.11,
      w: 2.42,
      h: 0.86,
      d: 0.63,
    });
    return ({ music, dt, reduced }) => {
      if (music && !reduced) disc.rotation.y -= dt * 3.49;
    };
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
    const g = group(room, x, 2.66, -5.8);
    can(g, ink, 0, 0.978, 0, 0.004, 1.956);
    oval(g, jade, 0, 0, 0, 0.109, 0.094, 0.109);
    can(g, brass, 0, -0.054, 0, 0.111, 0.023);
    const tail = group(scene, x, 2.61, -5.8);
    can(tail, brass, 0, -0.096, 0, 0.005, 0.204);
    box(tail, clay, 0, -0.328, 0, 0.074, 0.314, 0.004);
    can(tail, rice, 0, -0.243, 0, 0.023, 0.006).rotation.x = pi / 2;
    let swing = 0;
    action({
      id: "bell",
      kind: "chime",
      label: "Ring the wind chime",
      x,
      y: 2.39,
      z: -5.8,
      w: 0.32,
      h: 0.79,
      d: 0.36,
      run() {
        sound("chime");
        swing = 1;
      },
    });
    assemble(tail);
    return ({ time, dt, rain, reduced }) => {
      if (reduced) {
        tail.rotation.set(0, 0, 0);
        return;
      }
      swing = Math.max(0, swing - dt * 0.45);
      tail.rotation.z = (0.12 + 0.11 * rain) * Math.sin(2.29 * time) + swing * 0.96 * Math.sin(12 * time);
      tail.rotation.y = 0.63 * Math.sin(1.378 * time);
    };
  }
  function nap() {
    const cat = group(scene, 3.272, 0.485, -5.891, -0.095);
    const breathing = group(scene, cat.position.x, cat.position.y, cat.position.z, cat.rotation.y);
    const apricot = 0xf89b52;
    contact(room, 3.272, 0.485, -5.891, 0.86, 0.517);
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
    const pivot = group(scene, cat.position.x, cat.position.y, cat.position.z, cat.rotation.y);
    pivot.add(head);
    assemble(pivot);
    assemble(cat);
    assemble(breathing);
    let joy = 0;
    action({
      id: "tabby",
      kind: "pet",
      label: "Scratch Kinako behind the ears",
      x: 3.26,
      y: 0.642,
      z: -5.85,
      w: 0.69,
      h: 0.39,
      d: 0.48,
      run() {
        joy = 4;
        sound("purr");
        return "Kinako purrs.";
      },
    });
    return ({ time, dt, reduced }) => {
      if (reduced) {
        pivot.position.y = cat.position.y;
        pivot.rotation.z = 0;
        breathing.scale.y = 1;
        joy = 0;
        return;
      }
      joy = Math.max(0, joy - dt);
      const purr = Math.min(1, joy, (4 - joy) * 3);
      breathing.scale.y = 1 + 0.036 * Math.sin(2.695 * time) + 0.009 * purr * Math.sin(54 * time);
      pivot.position.y = cat.position.y + purr * (0.042 + 0.012 * Math.sin(7 * time));
      pivot.rotation.z = -0.16 * purr;
    };
  }
  function printShop(g) {
    // Compact thermal printer with a recessed paper feed, a ribbed roll lid,
    // and an exposed tear bar. The printTray animation clears the tear bar.
    const p = group(g, -0.83, 0.92, 0.025);
    box(p, ink, 0, 0.053, 0, 0.636, 0.107, 0.453, 0.043);
    box(p, rice, 0, 0.242, 0, 0.679, 0.385, 0.467, 0.043);
    box(p, clay, 0, 0.344, 0, 0.681, 0.141, 0.47, 0.032);
    box(p, ink, 0, 0.433, 0, 0.453, 0.012, 0.055, 0.005);
    box(p, brass, 0, 0.444, 0.031, 0.43, 0.018, 0.015);
    for (let j = 0; j < 12; j++) box(p, walnut, -0.216 + j * 0.039, 0.163, 0.234, 0.014, 0.087, 0.005);
    for (const x of [-0.26, 0.26]) can(p, x < 0 ? glow : ink, x, 0.35, 0.237, 0.027, 0.017).rotation.x = pi / 2;
    place(p, art.card(6, 0.258, 0.11), art.material, 0, 0.35, 0.236);
    for (let k = 0; k < 3; k++) {
      const b = group(g, -1.47, 0.92 + 0.047 * k, 0.031, 0.09 * k);
      box(b, rice, 0, 0.024, 0, 0.36, 0.046, 0.263);
      box(b, [jade, clay, ink][k], 0, 0.045, 0, 0.37, 0.006, 0.276);
      box(b, [jade, clay, ink][k], -0.181, 0.024, 0, 0.009, 0.046, 0.276);
      box(b, ochre, 0.087, 0.046, 0.127, 0.061, 0.004, 0.071);
    }
  }
  function stationery(g, x) {
    const holder = group(g, x, 0.92, 0.041);
    can(holder, jade, 0, 0.071, 0, 0.067, 0.142, 0.054);
    can(holder, ink, 0, 0.143, 0, 0.059, 0.002);
    for (let i = 0; i < 11; i++) {
      const a = i * 2.4,
        pen = group(holder, Math.cos(a) * 0.036, 0.14, Math.sin(a) * 0.036, -a);
      pen.rotation.z = -0.14 - rand() * 0.25;
      const n = 0.063 + rand() * 0.108;
      can(pen, pick(covers), 0, n * 0.5, 0, 0.007, n, 0.007, 6);
      can(pen, honey, 0, n + 0.012, 0, 0.001, 0.024, 0.007, 6);
    }
    const pad = group(g, x + 0.273, 0.92, 0.13, -0.152);
    box(pad, ink, 0, 0.017, 0, 0.194, 0.034, 0.252, 0.011);
    box(pad, rice, 0, 0.035, 0, 0.185, 0.01, 0.239);
    for (let i = 0; i < 13; i++) box(pad, 0x97b6b1, 0, 0.041, -0.083 + i * 0.015, 0.14, 0.001, 0.001);
    for (let i = 0; i < 8; i++)
      place(pad, new T.TorusGeometry(0.021, 0.002, 4, 10), brass, -0.087, 0.024, -0.098 + i * 0.028);
    box(pad, clay, 0.051, 0.042, 0, 0.007, 0.003, 0.248);
    place(pad, art.card(3, 0.091, 0.117), art.material, 0.066, 0.045, 0.057).rotation.set(-pi / 2, 0.22, 0, "YXZ");
  }
  function rack(g, x, kind, label) {
    box(g, ink, x, 1.589, -0.192, 1.384, 0.889, 0.083, 0.038);
    for (const dx of [-0.488, 0.488]) box(g, brass, x + dx, 1.073, -0.192, 0.034, 0.31, 0.036);
    box(g, walnut, x, 1.184, -0.132, 1.384, 0.035, 0.067);
    box(g, glow, x + 0.59, 1.166, -0.093, 0.038, 0.008, 0.008);
    kit.display({
      id: kind + "-rack",
      frontOnly: true,
      kind,
      label,
      x: g.position.x - x,
      y: 1.61,
      z: g.position.z + 0.146,
      w: 1.305,
      h: 0.796,
      yaw: pi,
    });
  }
  function cabinet(x, width) {
    const g = group(room, x, 0, 6.166, pi);
    block(x, 6.166, width, 0.79, 0, 2.033);
    const count = Math.round(width / 0.64),
      space = (width - 0.046) / count;
    box(g, ink, 0, 0.124, 0, width - 0.212, 0.247, 0.497);
    box(g, walnut, 0, 0.5, 0, width - 0.044, 0.72, 0.669);
    box(g, honey, 0, 0.886, 0, width, 0.068, 0.786, 0.017);
    for (let i = 0; i < count; i++) {
      const u = (i - (count - 1) / 2) * space;
      contact(g, u, 0, 0, 1.348, 1.364);
      for (let j = 0; j < 3; j++) {
        const y = 0.269 + j * 0.234;
        box(g, j === 0 ? 0xbd7c53 : 0xd39b67, u, y, 0.348, space - 0.016, 0.224, 0.031);
        box(g, ink, u, y + 0.03, 0.365, 0.19, 0.068, 0.011);
        box(g, rice, u, y + 0.03, 0.373, 0.142, 0.036, 0.005);
        box(g, brass, u, y - 0.023, 0.38, 0.186, 0.012, 0.047);
      }
    }
    return g;
  }
  function dispatch() {
    const west = cabinet(-4.223, 3.59);
    printShop(west);
    rack(west, 0.452, "work", "Browse returned work");
    stationery(west, -0.194);
    plant(west, 1.479, 0.92, 0, 0.42, clay);
    const east = cabinet(4.841, 4.626);
    rack(east, 1.229, "agents", "Who is working?");
    rack(east, -0.235, "inbox", "Check inbox");
    stationery(east, 0.831);
    const bins = group(east, -1.554, 0.92, -0.059);
    box(bins, walnut, 0, 0.506, -0.164, 1.029, 1.012, 0.035);
    for (const x of [-0.504, 0, 0.504]) box(bins, honey, x, 0.506, 0, 0.033, 1.012, 0.359);
    for (let i = 0; i < 5; i++) {
      box(bins, honey, 0, 0.021 + i * 0.244, 0, 1.046, 0.043, 0.367);
      if (i === 4) break;
      for (const x of [-0.25, 0.25]) {
        const y = 0.069 + i * 0.244;
        box(bins, pick(covers), x, y, 0, 0.411, 0.048, 0.294);
        box(bins, brass, x, y, 0.151, 0.113, 0.029, 0.009);
        box(bins, rice, x, y, 0.157, 0.092, 0.019, 0.005);
      }
    }
    place(bins, art.card(7, 0.475, 0.203), art.material, 0, 1.157, -0.111);
    box(bins, ink, 0, 1.147, -0.136, 0.515, 0.265, 0.035, 0.015);
    plant(east, -1.88, 1.94, 0, 0.246, clay);
    action({
      id: "post",
      label: "Sort incoming mail",
      kind: "inbox",
      x: 6.395,
      y: 1.426,
      z: 6.195,
      w: 1.047,
      h: 1.013,
      d: 0.37,
    });
    return printTray(kit, -3.393, 6.141);
  }
  function pinboard() {
    const g = group(room, 8.255, 0, -3.58, -pi / 2);
    block(8.255, -3.58, 2.63, 0.68, -pi / 2, 2.38);
    box(g, walnut, 0, 1.56, -0.009, 2.606, 1.611, 0.087, 0.04);
    box(g, 0xce965f, 0, 1.56, 0.037, 2.53, 1.529, 0.021);
    box(g, honey, 0, 0.781, 0.104, 2.592, 0.04, 0.173);
    for (const x of [-1.12, 1.12]) {
      contact(g, x, 0, 0, 0.792, 1.134);
      box(g, ink, x, 0.46, 0, 0.045, 0.733, 0.05);
      box(g, ink, x, 0.115, 0, 0.059, 0.061, 0.651, 0.017);
      for (const z of [-0.272, 0.272]) can(g, ink, x, 0.052, z, 0.052, 0.051).rotation.z = pi / 2;
    }
    for (let i = 0; i < 3; i++)
      can(g, [clay, ink, jade][i], 0.5 + i * 0.183, 0.812, 0.113, 0.012, 0.143).rotation.z = pi / 2;
    place(g, art.card(8, 0.312, 0.139), art.material, -0.873, 2.399, 0.048);
    box(g, ink, -0.873, 2.399, 0.018, 0.352, 0.168, 0.05, 0.013);
  }
  function seating() {
    block(3.272, -6.05, 2.52, 0.9, 0, 1.01);
    for (const dx of [-0.755, 0.755]) seat(dx < 0 ? "settee-a" : "settee-b", 3.272 + dx, 0.485, -5.95, pi);
    block(5.367, -5.475, 1, 1, 0, 0.483);
    block(6.34, -6.052, 0.609, 0.609, 0, 2.13);
    block(-8.33, 4.08, 2.754, 0.447, pi / 2, 2.39);
    action({
      id: "books",
      label: "Meet the alumni",
      kind: "archive",
      x: -8.27,
      y: 1.23,
      z: 4.08,
      w: 0.41,
      h: 2.2,
      d: 2.705,
    });
    for (const [id, x, z, a, y] of [
      ["tangerine", 6.86, -4.93, -1.314, 0.485],
      ["lemon", -6.57, 4.53, pi * 0.738, 0.515],
    ]) {
      block(x, z, 1, 0.91, a, 1);
      seat(id, x + Math.sin(a) * 0.112, y, z + Math.cos(a) * 0.112, a + pi);
    }
  }
  function pantry() {
    block(-4.45, -6.16, 3.12, 0.767, 0, 1.72);
    block(-6.4, -6.14, 0.815, 0.762, 0, 1.968);
    block(-0.946, -6.16, 2.45, 0.581, 0, 1.337);
    const steam = group(scene, -3.61, 1.116, -5.99);
    for (const x of [-0.143, 0.143]) can(steam, walnut, x, 0.063, 0, 0.006, 0.129);
    assemble(steam);
    steam.visible = false;
    let left = 0;
    action({
      id: "break",
      label: () => (left ? "Pulling a shot…" : "Pull an espresso"),
      kind: "drink",
      x: -3.61,
      y: 1.206,
      z: -6.034,
      w: 0.723,
      h: 0.596,
      d: 0.532,
      run() {
        if (left) return;
        left = 1.67;
        sound("brew");
        kit.carry({
          ref: "atelier:espresso",
          local: true,
          kind: "treat",
          title: "Espresso",
          subtitle: "Atelier",
          body: "A short pour, bright and sweet. A ring of crema clings to the cup.",
          agents: [],
        });
      },
    });
    action({
      id: "mandarin",
      label: "Take a mandarin",
      kind: "snack",
      x: -4.232,
      y: 1.03,
      z: -5.986,
      w: 0.36,
      h: 0.26,
      d: 0.34,
      run() {
        kit.carry({
          ref: "atelier:mandarin",
          local: true,
          kind: "treat",
          title: "Mandarin",
          subtitle: "Atelier",
          body: "A little green leaf sticks out at the stem.",
          agents: [],
        });
      },
    });
    return ({ dt }) => {
      left = Math.max(0, left - dt);
      steam.visible = left > 0;
    };
  }
  function greenery() {
    for (const x of [-6.93, -4.45, 0.695, 5.98]) hanging(room, x, -6.113);
    for (const z of [-1.905, 1.978, 5.878]) hanging(room, -8.224, z);
    for (const z of [-5.39, 2.759, 5.797]) hanging(room, 8.168, z);
    for (const [x, z, s, c] of [
      [0.75, -6.012, 0.918, rice],
      [-7.854, -5.941, 1.226, clay],
      [8.014, 5.886, 1.241, clay],
      [8.015, -5.935, 0.948, rice],
    ]) {
      plant(room, x, 0, z, s, c);
      block(x, z, 0.58 * s, 0.58 * s, 0, 1.721 * s);
    }
    for (const [x, z, a] of [
      [8.254, 3.113, pi / 2],
      [-7.572, 6.26, 0],
    ]) {
      trough(x, z, a);
      block(x, z, 1.849, 0.428, a, 0.78);
    }
  }
  function salon() {
    // Series of hand-printed postcard proofs. Take the matching local paper
    // rather than turning the painting into a shortcut to an unrelated view.
    const names = ["Dawn", "Ridge", "Valley", "Mist", "Dusk"];
    const captions = [
      "A pale sun just above the trees.",
      "A path cut into the burnt-red hills.",
      "Blue morning in the valley.",
      "The last of the rain lifting over the pines.",
      "A paper sun sinks behind the cedar ridge.",
    ];
    for (let i = 0; i < 5; i++) {
      const x = i < 2 ? -1.556 + i * 0.923 : 2.59 + (i - 2) * 0.892;
      const y = i < 2 ? 2.237 : 1.934;
      box(room, walnut, x, y, -6.87, 0.788, 0.935, 0.073, 0.014);
      box(room, rice, x, y, -6.833, 0.744, 0.89, 0.014);
      place(room, art.card(i, 0.669, 0.806), art.material, x, y, -6.823);
      action({
        id: "proof-" + i,
        kind: "print",
        x,
        y,
        z: -6.82,
        w: 0.79,
        h: 0.94,
        d: 0.098,
        label: "Take a postcard · " + names[i],
        run() {
          kit.carry({
            ref: "atelier:proof-" + i,
            local: true,
            kind: "postcard",
            title: names[i],
            subtitle: "Atelier · Mountain prints 0" + (i + 1),
            body: captions[i],
            agents: [],
          });
        },
      });
    }
  }
  salon();
  kitchen();
  lounge();
  library();
  seating();
  pinboard();
  greenery();
  const streamers = group(scene),
    wires = group(streamers);
  const ticks = [
    dispatch(),
    pantry(),
    stereo(),
    chime(2.45),
    nap(),
    koi(streamers, (a, b) => stem(wires, ink, a, b, 0.0035)),
  ];
  assemble(wires);
  assemble(room);
  return (frame) => {
    streamers.visible = !frame.editing;
    for (const update of ticks) update(frame);
  };
}
