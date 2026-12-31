import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
import { sides, tau } from "./voyage-port-kit.js";

function oval(c, x, y, w, h, angle, color) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y, w, h, angle, 0, tau);
  c.fill();
}
// Layer fruit and sunlit leaves over the shadowed centre of the bough.
function canopy(c, r) {
  const palette = ["#0c4944", "#145f46", "#288050", "#60ae57", "#8bcb55", "#d2e965"];
  for (let i = 0; i < 75; i++) {
    const y = 326 - i * 3.62 + r() * 14,
      x = 192 + (r() - 0.5) * 283 * Math.sqrt(1 - ((y - 194) / 154) ** 2);
    for (let j = 0; j < 21; j++) {
      const a = r() * tau,
        d = Math.sqrt(r()) * 27,
        dx = Math.sin(a) * d,
        dy = Math.cos(a) * d;
      const index = Math.floor((366 - y) / 75 + r() * 1.3 - (dy > 0 ? 0.45 : 0));
      oval(c, x + dx, y + dy, 6 + r() * 9, 3 + r() * 3, 1.57 - a, palette[Math.max(0, Math.min(index, 5))]);
    }
  }
}
function citrus(c, r) {
  canopy(c, r);
  for (let i = 0; i < 4; i++) {
    const x = 78 + r() * 228,
      y = 139 + r() * 144;
    oval(c, x, y + 6, 15, 15, -0.4, "#215740");
    oval(c, x, y, 14, 16, -0.4, "#ff9e12");
    oval(c, x + 1, y - 4, 13, 12, -0.4, "#ffdb32");
    oval(c, x + 4, y - 9, 5, 3, 0.5, "#fff3a0");
    oval(c, x - 9, y - 13, 12, 5, 0.7, "#5a9637");
  }
}
function poppy(c, r) {
  const colors = ["#de254a", "#ff4650", "#ff6f57", "#ff9381", "#ffb293"];
  for (let j = 0; j < 7; j++) {
    c.rotate(tau / 7);
    oval(c, 0, 13, 14, 17 + r() * 7, 0.25, colors[j % 5]);
  }
  oval(c, 0, 0, 12, 9, 0.3, "#7b2042");
  oval(c, -1, 0, 6, 7, 0, "#ffac16");
  for (let j = 0; j < 10; j++) {
    c.rotate(tau / 10);
    oval(c, 0, 9, 1.8, 1.8, 0, "#ffdf66");
  }
}
function harebell(c) {
  c.fillStyle = "#5246c6";
  c.fill(new Path2D("M0 0 C-34 9 -12 41 -36 50 Q-25 62 -13 55 Q-3 74 11 54 Q25 62 34 48 C17 48 29 6 0 0"));
  c.fillStyle = "#9a8bff";
  c.fill(new Path2D("M0 0 C-16 7 -4 39 -31 49 Q-24 56 -12 51 Q-5 48 0 0"));
  c.fillStyle = "#7e78ff";
  c.fill(new Path2D("M5 3 C22 20 5 36 24 49 Q19 53 9 48 Q-2 32 5 3"));
  oval(c, 0, 49, 26, 8, 0, "#362678");
  oval(c, -2, 57, 4, 12, 0, "#ffe098");
}
function bouquet(c, r, flower) {
  for (let i = 0; i < 12; i++) {
    const x = 44 + ((i * 113) % 291),
      y = 33 + 14 * i + r() * 25,
      base = 182 + (x - 182) * 0.51;
    c.strokeStyle = i % 2 ? "#488745" : "#77b858";
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(base, 384);
    c.quadraticCurveTo(x + 37, y - 34, x, y + 2);
    c.stroke();
    for (let j = 0; j < 7; j++) {
      const u = 0.47 + j * 0.082,
        dx = (1 - u) ** 2 * base + 2 * (x + 37) * u * (1 - u) + x * u * u;
      const dy = (1 - u) ** 2 * 384 + 2 * (y - 34) * u * (1 - u) + y * u * u;
      oval(c, dx + 13 * sides[j % 2], dy + 7, 18, 6, 0.47 * sides[j % 2], i % 2 ? "#469956" : "#9ac758");
    }
    c.save();
    c.translate(x, y);
    c.rotate((r() - 0.5) * 1.1);
    c.scale(0.73 + r() * 0.29, 0.71 + r() * 0.35);
    flower(c, r);
    c.restore();
  }
  for (let j = 0; j < 160; j++) {
    const a = r() * tau,
      d = Math.sqrt(r()),
      x = 192 + 143 * d * Math.sin(a),
      y = 313 + d * 43 * Math.cos(a);
    oval(c, x, y, 19 + r() * 12, 5 + r() * 7, Math.sin(a) * 1.58, ["#174c3a", "#3c8d53", "#73bb51", "#b7d262"][j % 4]);
  }
}
function cards(group, draw, plants) {
  const map = paint(384, 384, draw);
  map.wrapS = map.wrapT = T.ClampToEdgeWrapping;
  const material = new T.MeshLambertMaterial({
    map,
    side: T.DoubleSide,
    alphaTest: 0.47,
    emissiveMap: map,
    emissive: 0x3d4049,
  });
  const mesh = new T.InstancedMesh(new T.PlaneGeometry(), material, plants.length);
  for (const [i, p] of plants.entries()) {
    p.updateMatrix();
    mesh.setMatrixAt(i, p.matrix);
  }
  mesh.castShadow = true;
  group.add(mesh);
}
function spray(plants, x, y, z, w, h, yaw, pitch = 0) {
  const card = new T.Object3D();
  card.position.set(x, y, z);
  card.rotation.set(pitch, yaw, 0, "YXZ");
  card.scale.set(w, h, 1);
  plants.push(card);
}
function oranges(g, leaves, shade, r) {
  const tangerine = new T.Color(1.48, 0.54, 0.016);
  const branch = g.form(new T.CylinderGeometry(0.33, 0.5, 1, 7, 1, true));
  const up = new T.Vector3(0, 1, 0),
    rot = new T.Quaternion(),
    angles = new T.Euler(0, 0, 0, "YXZ");
  function limb(a, b, d) {
    const v = b.clone().sub(a),
      mid = a.clone().lerp(b, 0.5),
      h = v.length();
    angles.setFromQuaternion(rot.setFromUnitVectors(up, v.normalize()));
    branch(mid.x, mid.y, mid.z, d, h + 0.18 * d, d, 0x905238, angles.y, angles.x, angles.z);
  }
  function bough(fork, yaw) {
    const bend = fork.clone().add(new T.Vector3(0.56 * Math.cos(yaw), 0.45 + r() * 0.4, 0.56 * Math.sin(yaw)));
    limb(fork, bend, 0.173);
    for (const s of sides) {
      const a = yaw + s * 0.72,
        tip = bend.clone().add(new T.Vector3(0.67 * Math.cos(a), 0.33 + r() * 0.72, 0.67 * Math.sin(a)));
      limb(bend, tip, 0.108);
      const { x, y, z } = tip;
      g.facet(x, y, z, 1.172, 0.67, 1.2, 0x366c47, yaw);
      for (let i = 0; i < 4; i++) {
        const t = a + i * 2.4,
          d = 0.53;
        spray(
          leaves,
          x + d * Math.sin(t),
          y + r() * 0.37 - 0.04,
          z + d * Math.cos(t),
          1.33 + r() * 0.78,
          1.22 + r() * 0.51,
          t,
          0.38 - r() * 0.94,
        );
      }
      spray(shade, x, y - 0.337, z, 1.59, 1.59, a, Math.PI / 2.34);
      // The underside is seen at arm's length. Hang real fruit below the foliage.
      const u = x + 0.166 * Math.cos(a),
        v = z + 0.166 * Math.sin(a);
      g.box(u, y - 0.34, v, 0.02, 0.42, 0.02, 0x5b823b);
      g.facet(u, y - 0.549, v, 0.176, 0.186, 0.179, tangerine, a);
      g.facet(u + 0.061, y - 0.442, v, 0.162, 0.043, 0.085, 0x91c536, a, 0.23, -0.34);
    }
  }
  return (x, z) => {
    const root = new T.Vector3(x, 0.28, z),
      knot = new T.Vector3(x + r() * 0.44 - 0.22, 1.36, z + 0.05),
      fork = new T.Vector3(x, 2.16, z - 0.14);
    limb(root, knot, 0.4);
    limb(knot, fork, 0.295);
    for (let i = 0; i < 5; i++) bough(fork, (tau * i) / 5 + r() * 0.53);
  };
}
export function flora(group, g) {
  let seed = 17629;
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const leaves = [],
    shade = [],
    bells = [],
    roses = [];
  function flowers(x, z, blue) {
    const sprays = blue ? bells : roses,
      a = r() * tau;
    g.facet(x, 0.436, z, 0.512, 0.191, 0.514, 0x396956, a);
    for (let i = 0; i < 3; i++) {
      const yaw = a + (i * tau) / 3,
        h = 0.481 + r() * 0.318;
      spray(
        sprays,
        x + Math.sin(yaw) * 0.198,
        0.338 + h * 0.5,
        z + Math.cos(yaw) * 0.198,
        0.648 + r() * 0.24,
        h,
        yaw,
        0.22 - r() * 0.65,
      );
    }
  }
  return {
    flowers,
    tree: oranges(g, leaves, shade, r),
    plant() {
      cards(group, (c) => citrus(c, r), leaves);
      cards(group, (c) => bouquet(c, r, poppy), roses);
      cards(group, (c) => bouquet(c, r, harebell), bells);
      cards(group, (c) => canopy(c, r), shade);
    },
  };
}
