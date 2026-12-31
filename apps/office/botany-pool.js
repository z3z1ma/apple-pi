import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
import { point, lotus } from "./botany-forms.js";
const brass = 0xe3ab50,
  blue = 0x285e67,
  enamel = 0xffe4b8;
const tau = 2 * Math.PI;
function surface(c, r) {
  const grad = c.createRadialGradient(512, 512, 128, 512, 512, 512);
  grad.addColorStop(0, "#16556a");
  grad.addColorStop(0.88, "#469f9a");
  grad.addColorStop(1, "#153f4f");
  c.fillStyle = grad;
  c.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 6200; i++) {
    c.fillStyle = i % 2 ? "#9bffe028" : "#07434c31";
    c.fillRect(r() * 1140 - 100, r() * 1024, 15 + r() * 81, 1 + r() * 4);
  }
  for (let j = 0; j < 28; j++) {
    const x = r() * 1024,
      y = r() * 1024;
    for (let i = 0; i < 4; i++) {
      const start = r() * tau;
      c.strokeStyle = "#fffce586";
      c.lineWidth = 1 + r() * 2;
      c.beginPath();
      c.arc(x, y, 13 + i * 11, start, start + 1 + r() * 2);
      c.stroke();
    }
  }
}
function shoal(group, center) {
  const fish = new T.InstancedMesh(new T.IcosahedronGeometry(0.5), new T.MeshLambertMaterial(), 6 * 9);
  group.add(fish);
  fish.position.copy(center);
  const pose = new T.Object3D();
  let index = 0;
  function fishBody(p, a, s) {
    const locate = (d, b) => point(point(p, a, d * s, 0), a + Math.PI / 2, b * s, 0);
    function part(x, z, w, h, d, c, b) {
      const q = locate(z, x);
      pose.position.copy(q);
      pose.scale.set(w * s, h * s, d * s);
      pose.rotation.y = a + b;
      pose.updateMatrix();
      fish.setMatrixAt(index, pose.matrix);
      fish.setColorAt(index++, new T.Color(c));
    }
    part(0, 0, 0.183, 0.043, 0.451, 0xffefd2, 0);
    part(0, 0.105, 0.142, 0.057, 0.164, 0xea6926, 0);
    part(0, -0.109, 0.126, 0.057, 0.131, 0xff8627, 0);
    for (const side of [-1, 1]) {
      part(side * 0.046, -0.24, 0.067, 0.021, 0.177, 0xffb54b, -side * 0.56);
      part(side * 0.091, 0.002, 0.066, 0.021, 0.121, 0xf4e197, -side * 0.83);
      part(side * 0.035, 0.16, 0.022, 0.055, 0.022, 0x202631, 0);
    }
  }
  for (let i = 0; i < 6; i++) {
    const a = (i * tau) / 6 + 0.25 * Math.sin(i * 2.314);
    fishBody(point(new T.Vector3(), a, 1.896 + 0.14 * Math.sin(i), 0.012), a + 1.57, 0.88);
  }
  return fish;
}
function flower(g, f, p, s, a, h) {
  const bend = point(p, a, 0.23 * s, h * 0.46),
    center = point(p, a, 0.11 * s, h);
  g.stem(p, bend, 0.048 * s, 0x688d3a);
  g.stem(bend, center, 0.043 * s, 0x8fa744);
  lotus(f, center, s, a, s > 2 ? 0.793 : s > 1 ? 0.37 : 0);
}
function rim(g, p, r) {
  const ring = g.form(new T.CylinderGeometry(1, 1, 1, 64), new T.MeshLambertMaterial());
  for (const [y, h, w, c] of [
    [0.055, 0.11, 1, blue],
    [0.125, 0.04, 0.982, brass],
    [0.31, 0.342, 0.952, blue],
    [0.483, 0.034, 0.978, brass],
    [0.546, 0.097, 0.988, enamel],
    [0.597, 0.018, 0.915, brass],
  ]) {
    ring(p.x, p.y + y, p.z, r * w, h, r * w, c);
  }
  for (let i = 0; i < 64; i++) {
    const a = (i * tau) / 64,
      q = point(p, a, r * 0.952, 0.309);
    g.box(q.x, q.y, q.z, 0.126, 0.126, 0.036, i % 2 ? brass : enamel, a, 0, Math.PI / 4);
    const b = point(p, a, r * 0.941, 0.598);
    g.box(b.x, b.y, b.z, 0.183, 0.018, 0.113, i % 2 ? blue : 0x459494, a);
  }
  // Eight overlapping crossbars inscribe a sixteen-sided obstacle. Its
  // silhouette follows the plinth without blocking the four corners.
  for (let i = 0; i < 8; i++) g.block(p.x, p.z, r * 1.962, r * 0.39, (i * Math.PI) / 8, p.y + 0.61);
  g.ao(p.x, p.z, 4 * r, 4 * r, p.y + 0.012);
}
export function pool(g, f, { x, y, z, w }) {
  const r = w / 2,
    base = new T.Vector3(x, y, z),
    p = point(base, 0, 0, 0.612);
  rim(g, base, r);
  const map = paint(1024, 1024, (c) => surface(c, g.r));
  const water = new T.Mesh(
    new T.CircleGeometry(r * 0.898, 64),
    new T.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0x8af6ff, emissiveIntensity: 0.26 }),
  );
  water.position.copy(p);
  water.rotation.x = -Math.PI / 2;
  water.receiveShadow = true;
  g.group.add(water);
  for (let i = 0; i < 26; i++) {
    const b = 2.4 * i,
      q = point(p, b, 0.64 + g.r() * 1.18, i * 0.002 + 0.021),
      s = 0.41 + g.r() * 0.41;
    f.pad(q.x, q.y, q.z, s, s * 0.94, 1, [0x6da049, 0x6d995e, 0x4a8875, 0x99b75a][i % 4], b, -Math.PI / 2);
    if (i % 5 === 0) flower(g, f, q, 0.37 + g.r() * 0.23, b, 0.14 + g.r() * 0.18);
  }
  for (let i = 0; i < 6; i++) {
    const a = i * 1.047;

    const q = point(p, a, 0.21, 0),
      tip = point(q, a, 0.78, 0.51 + 0.56 * g.r());
    g.stem(q, tip, 0.029, 0x638047);
    f.pad(tip.x, tip.y, tip.z, 1.09, 0.953, 1, 0x50995a, a, -1.26);
  }
  for (const side of [-1, 1]) flower(g, f, point(p, 0, 0.84 * side, 0), 1.13, side * 1.12, side < 0 ? 1.53 : 2.04);
  flower(g, f, p, 2.113, 1, 2.46);
  g.shine(x, z, w, y + 0.646);
  const koi = shoal(g.group, p);
  return ({ time, night, reduced }) => {
    const t = reduced ? 0 : time;
    koi.rotation.y = t * 0.127 + 0.034 * Math.sin(0.682 * t);
    water.material.emissiveIntensity = 0.24 + 0.47 * night;
  };
}
