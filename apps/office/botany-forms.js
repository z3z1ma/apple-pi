import * as T from "./graphics.js";
import { leaves } from "./botany-paint.js";
import { batch } from "./batch.js";
const pi = Math.PI,
  up = new T.Vector3(0, 1, 0);
export const point = (p, a, r, h) => new T.Vector3(p.x + r * Math.sin(a), p.y + h, p.z + r * Math.cos(a));
const greens = [0x398553, 0x269170, 0x82b83c, 0x2a7560, 0x97c14c];
function stem(g, p, q, d, c = 0x5d9044) {
  const m = p.clone().lerp(q, 0.5);
  const pose = g.stem(m.x, m.y, m.z, d, p.distanceTo(q) + d * 0.2, d, c);
  pose.quaternion.setFromUnitVectors(up, q.clone().sub(p).normalize());
}
function spray(g, p, s, a, kind, count) {
  for (let i = 0; i < count; i++) {
    const b = a + i * 2.4,
      t = i / count;
    const q = point(p, b, (0.17 - 0.09 * t) * s, (0.12 + 0.43 * t) * s);
    const h = s * (0.4 + t * 0.09);
    stem(g, p, q, 0.019 * s);
    g[kind](
      q.x,
      q.y,
      q.z,
      h * (kind === "monstera" ? 1.17 : 0.72),
      h,
      h,
      greens[i % 5],
      b,
      1.06 - 0.86 * t,
      0.16 * Math.sin(i),
    );
  }
}
function monstera(g, p, s, a) {
  spray(g, p, s, a, "monstera", 10);
}
function fern(g, p, s, a) {
  spray(g, p, s * 0.83, a, "fern", 13);
  for (let i = 0; i < 2; i++) {
    const b = a + pi / 2 + i * pi;
    let prev = p;
    for (let j = 0; j < 16; j++) {
      const k = j * 0.45,
        r = 0.126 - 0.006 * j;
      const q = point(p, b, (0.03 - r * Math.cos(k)) * s, (0.84 - 0.19 * i + r * Math.sin(k)) * s);
      stem(g, prev, q, 0.027 * s, 0xc1d65b);
      prev = q;
    }
  }
}
function anthurium(g, p, s, a) {
  spray(g, p, s * 0.78, a, "heart", 9);
  for (let i = -1; i <= 1; i++) {
    const b = a + i * 1.28,
      tip = point(p, b, (i ? 0.26 : 0.08) * s, (i ? 0.56 : 0.77) * s);
    stem(g, p, tip, 0.021 * s);
    g.heart(tip.x, tip.y, tip.z, 0.29 * s, 0.32 * s, s * 0.14, [0xff4739, 0xe61938, 0xff4a68][i + 1], b, -0.34);
    const spike = point(tip, b, 0.108 * s, 0.109 * s);
    stem(g, tip, spike, 0.041 * s, 0xffdb76);
    g.bud(spike.x, spike.y, spike.z, 0.038 * s, 0.043 * s, 0.038 * s, 0xfff2bf);
  }
}
function bird(g, p, s, a) {
  spray(g, p, 0.85 * s, a, "lance", 11);
  for (let j = -1; j <= 1; j++) {
    const b = a + pi / 2 + j * 0.97;
    const q = point(p, b, j ? 0.216 * s : 0.059 * s, j ? 0.548 * s : 0.795 * s);
    stem(g, p, q, 0.019 * s);
    g.petal(q.x, q.y, q.z, 0.097 * s, 0.322 * s, 0.15 * s, 0x963557, b, 1.28);
    for (let i = 0; i < 5; i++) {
      const v = point(q, b, i * 0.029 * s, 0.031 * s);
      g.petal(
        v.x,
        v.y,
        v.z,
        0.072 * s,
        0.22 * s,
        0.147 * s,
        [0xff792b, 0xffb20e, 0xff6f00, 0x644ccb, 0x5777cb][i],
        b,
        -0.48 + i * 0.363,
        0.18 * Math.sin(2 * i),
      );
    }
  }
}
export function lotus(g, p, s, a, tilt = 0) {
  // The tallest specimen nods towards the aisle, exposing its crown
  // even at walking height. Tilt stamens about the same joint.
  const angle = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), tilt);
  function turn(m) {
    m.position.sub(p).applyQuaternion(angle).add(p);
    m.quaternion.premultiply(angle);
  }
  for (let j = 0; j < 3; j++) {
    const n = 12 - j * 3;
    for (let i = 0; i < n; i++) {
      const b = a + (i * 2 * pi) / n + j * 0.41;
      const q = point(p, b, 0.065 * s, 0);
      turn(
        g.petal(
          q.x,
          q.y,
          q.z,
          s * (0.263 - j * 0.026),
          s * (0.49 - j * 0.09),
          s * 0.37,
          [0xfd6892, 0xffabc6, 0xfff1e7][j],
          b,
          1.125 - j * 0.341 + 0.064 * Math.sin(i * 4.21),
        ),
      );
    }
  }
  turn(g.bud(p.x, p.y + 0.16 * s, p.z, 0.254 * s, 0.249 * s, 0.254 * s, 0xffbf24));
  for (let i = 0; i < 10; i++) {
    const q = point(p, i * 0.628, s * 0.115, s * 0.244);
    turn(g.bud(q.x, q.y, q.z, s * 0.044, s * 0.097, s * 0.044, 0xffed92));
  }
}
function waterlily(g, p, s, a) {
  for (let i = 0; i < 5; i++) {
    const b = a + 2.4 * i,
      q = point(p, b, s * 0.252, s * (0.146 + i * 0.057));
    stem(g, p, q, s * 0.024);
    g.pad(q.x, q.y, q.z, s * 0.56, s * 0.52, 1, greens[i], b, -1.24);
  }
  const q = point(p, a, 0, s * 0.655);
  stem(g, p, q, s * 0.039);
  lotus(g, q, s, a);
}
function passion(g, p, s, a) {
  g.passion(p.x, p.y, p.z, s, s, 1, 0xffffff, a, -0.19);
  const core = point(p, a, s * 0.105, s * 0.025);
  stem(g, p, core, 0.135 * s, 0xb7c655);
  for (let i = 0; i < 5; i++) {
    const b = i * 1.257,
      tip = point(core, a + pi / 2, 0.14 * s * Math.sin(b), 0.14 * s * Math.cos(b));
    stem(g, core, tip, s * 0.029, 0xc8c33e);
    g.bud(tip.x, tip.y, tip.z, 0.121 * s, 0.056 * s, 0.069 * s, 0xffd85f, a, 0, -b);
  }
}
export function vine(g, p, s, a) {
  let prev = p;
  for (let j = 0; j < 13; j++) {
    const h = j / 14 + 0.04,
      b = a + 2 * j;
    const q = point(p, b, 0.068 * s, h * s);
    stem(g, prev, q, s * 0.017, 0x427644);
    prev = q;
    g.heart(q.x, q.y, q.z, 0.185 * s, 0.176 * s, s * 0.16, greens[j % 5], b, 1.57);
    if (j % 3 === 2) {
      const f = point(q, a, 0.136 * s, 0);
      stem(g, q, f, s * 0.011);
      passion(g, f, s * 0.248, a + 0.41 * Math.cos(j));
    }
  }
}
export function raceme(g, p, s, a) {
  const q = point(p, a, 0.118 * s, -s);
  stem(g, p, q, s * 0.012, 0x5d7354);
  for (let j = 0; j < 21; j++) {
    const t = j / 21,
      b = a + j * 2.4,
      size = s * (0.163 - 0.103 * t);
    const u = point(p.clone().lerp(q, t), b, 0.41 * size, 0);
    const color = [0x805ace, 0xb486e2, 0xe0acf5, 0xf2d9ff][Math.floor(t * 3.98)];
    g.bud(u.x, u.y, u.z, size, size * 1.11, size, color, b, 0.23);
  }
}
function wisteria(g, p, s, a) {
  const top = point(p, a, 0, s * 0.84);
  stem(g, p, top, 0.056 * s, 0x815243);
  for (let j = 0; j < 9; j++) {
    const b = a + j * 2.4,
      q = point(top, b, s * 0.344, 0.071 * s * Math.cos(j));
    stem(g, top, q, 0.024 * s, 0x775342);
    raceme(g, q, s * (0.48 + 0.12 * Math.cos(j * 3)), b);
    g.lance(q.x, q.y, q.z, s * 0.27, s * 0.31, s * 0.34, greens[j % 5], b, 1.21);
  }
}
export const plants = { bird, monstera, anthurium, fern, passionflower: vine, wisteria, lotus: waterlily };

// Grow from the same recipes on the potting table. Each variety is
// assembled once, scaled to fit the pot, then cloned by the station.
const colored = new Map();
export function specimen(group, species, height) {
  const local = new T.Group();
  const g = leaves((shape, mat) => {
    if (!colored.has(mat)) {
      const m = mat.clone();
      m.vertexColors = true;
      m.color.setRGB(1.55, 1.45, 1.3);
      if (m.map) {
        m.emissiveMap = m.map;
        m.emissive.setHex(0xffdb98);
        m.emissiveIntensity = 0.053;
      }
      colored.set(mat, m);
    }
    return (x, y, z, w, h, d, c = 0xffffff, yaw = 0, pitch = 0, roll = 0) => {
      const geo = shape.clone(),
        p = geo.attributes.position,
        color = new T.Color(c),
        values = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) color.toArray(values, 3 * i);
      const attr = geo.attributes.color;
      if (attr) for (let i = 0; i < values.length; i++) values[i] *= attr.array[i];
      geo.setAttribute("color", new T.BufferAttribute(values, 3));
      const m = new T.Mesh(geo, colored.get(mat));
      m.castShadow = m.receiveShadow = true;
      m.position.set(x, y, z);
      m.scale.set(w, h, d);
      m.rotation.set(pitch, yaw, roll, "YXZ");
      local.add(m);
      return m;
    };
  });
  plants[species](g, new T.Vector3(), height, 0);
  group.add(batch(local));
  return group;
}
