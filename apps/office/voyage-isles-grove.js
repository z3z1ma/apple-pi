import * as T from "./graphics.js";
import { paint } from "./garden-art.js";

const tau = Math.PI * 2;
// Each palette tints the same four values of a small gouache brush. Keep
// highlights on the upper leaves even when a bough is seen against the sun.
const leaves = {
  bell: [0xffa3ad, 0xffdcba, 0xec7196, 0xabb851],
  cedar: [0x426d62, 0x53855c, 0x80a15a, 0x30564d],
  ember: [0xb52828, 0xf64c1e, 0xff9329, 0xe23919],
  glass: [0x82b74c, 0xa4ca47, 0x56aa61, 0xff8772],
  twin: [0x2e6552, 0x98b85e, 0x5d944b, 0x3a7d72],
  mist: [0x499659, 0x62af59, 0x318165, 0x729838],
  moon: [0xe9a443, 0xf9cd60, 0xffe696, 0xba6c38],
  star: [0x8b70ad, 0xc498d5, 0x7863ab, 0xe3bac5],
};
function daub(c, x, y, w, h, shade, a) {
  c.fillStyle = ["#78707f", "#a09cab", "#cbc5c9", "#fffde5"][Math.min(3, Math.floor(shade))];
  c.beginPath();
  c.ellipse(x, y, w, h, a, 0, tau);
  c.fill();
}
function bough(c, r) {
  for (let i = 0; i < 70; i++) {
    const a = i * 2.4,
      d = 98 * Math.sqrt(r()),
      x = 128 + Math.cos(a) * d,
      y = 129 + Math.sin(a) * d * 0.9;
    for (let j = 0; j < 25; j++)
      daub(
        c,
        x + (r() - 0.5) * 44,
        y + (r() - 0.5) * 42,
        2 + r() * 9,
        1 + r() * 5,
        (220 - y) / 75 + r() * 1.45,
        a + r(),
      );
  }
}
function fir(c, r) {
  for (let i = 0; i < 64; i++) {
    const t = i / 64,
      w = (0.5 + r() * 0.51) * 119 * (1 - t) ** 0.66,
      y = 236 - 223 * t;
    const side = i % 2 ? -1 : 1;
    for (let j = 0; j < 48; j++) {
      const f = j / 48,
        x = 128 + side * w * f;
      daub(c, x, y + f * 18 - r() * 12, 5 + r() * 5, 1 + r() * 4, 2.1 * t + 1.9 * r(), 0.49 * side);
    }
  }
}
function vine(c, r) {
  for (let j = 0; j < 15; j++) {
    const d = 10 + 32 * r();
    for (let i = 0; i < d; i++)
      daub(c, 24 + 15 * j + Math.sin(i + j) * 7, 6 + i * 5.7, 4 + r() * 9, 2 + r() * 6, 1.5 * (1 - i / d) + r() * 2, i);
  }
}
function crown(c, r) {
  for (let i = 0; i < 33; i++) {
    const a = i * 2.4,
      dx = 105 * Math.cos(a),
      dy = 88 * Math.sin(a);
    for (let j = 0; j < 21; j++) {
      const f = j / 21;
      daub(
        c,
        128 + f * dx,
        128 + f * dy - 52 * Math.sin(Math.PI * f),
        5 + r() * 11,
        2 + r() * 4,
        1.7 * f + r() * 2,
        a + 0.74,
      );
    }
  }
}
export function canopy(random) {
  const map = paint(1024, 256, (c) => {
    for (const draw of [bough, fir, vine, crown]) {
      draw(c, random);
      c.translate(256, 0);
    }
  });
  return new T.MeshLambertMaterial({
    map,
    side: T.DoubleSide,
    alphaTest: 0.35,
    vertexColors: true,
    emissive: 0x1b1e20,
    emissiveMap: map,
  });
}
function branches(group, material) {
  const points = [],
    uv = [],
    color = [],
    indices = [],
    tone = new T.Color();
  function card(kind, x, y, z, w, h, yaw, tilt, tint) {
    const i = points.length / 3,
      c = Math.cos(yaw),
      s = Math.sin(yaw);
    tone.set(tint).multiplyScalar(1.43);
    for (const b of [-0.5, 0.5]) {
      for (const a of [-0.5, 0.5]) {
        const d = b * h * Math.sin(tilt);
        points.push(x + a * w * c + d * s, y + b * h * Math.cos(tilt), z - a * w * s + d * c);
        color.push(tone.r, tone.g, tone.b);
        uv.push((kind + 0.5 + a * 0.99) / 4, 0.5 + b * 0.99);
      }
    }
    indices.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
  }
  function mount() {
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(points, 3));
    geo.setAttribute("color", new T.Float32BufferAttribute(color, 3));
    geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new T.Mesh(geo, material);
    mesh.castShadow = true;
    group.add(mesh);
  }
  return { card, mount };
}
function twig(stone, p, q, w) {
  function ring([x, y, z], d) {
    return Array.from({ length: 5 }, (_, j) => [x + Math.cos((j * tau) / 5) * d, y, z + Math.sin((j * tau) / 5) * d]);
  }
  stone.skirt(ring(p, w), ring(q, w * 0.59), 0x734946);
}
function plume(g, p, h, tint) {
  const { random, card, stone } = g,
    [x, y, z] = p;
  const angle = tau * random(),
    scale = 0.56 + random() * 0.23;
  const shoulder = [x + 0.08 * h, y + 0.48 * h, z + 0.02 * h];
  twig(stone, [x, y - 0.47, z], shoulder, 0.051 * h);
  for (let i = 0; i < 5; i++) {
    const a = angle + 2.4 * i,
      d = h * (0.26 - 0.054 * i),
      u = x + Math.cos(a) * d,
      v = z + Math.sin(a) * d,
      b = y + h * (0.66 + 0.078 * i);
    twig(stone, shoulder, [u, b, v], 0.028 * h);
    for (let j = 0; j < 4; j++) card(0, u, b, v, scale * h, 0.43 * h, a + j * 1.49, random() * 1.4 - 0.86, tint);
  }
}
function sapling(g, p, h, tint) {
  const { random, card, stone } = g,
    [x, y, z] = p;
  twig(stone, [x, y - 0.56, z], [x, y + 0.64 * h, z], 0.034 * h);
  const yaw = random() * tau;
  for (let i = 0; i < 3; i++) card(1, x, y + 0.6 * h, z, h * 0.54, 0.93 * h, yaw + i * 1.05, random() * 0.1, tint);
}
function tuft(g, [x, y, z], s, tint) {
  const a = g.random() * tau;
  for (let i = 0; i < 3; i++) g.card(3, x, y + 0.18 * s, z, s, 0.76 * s, a + i * 1.09, -0.44 + i * 0.51, tint);
}
export function grove(g, material) {
  const {
    isle: { id },
    random,
    group,
  } = g;
  const { card, mount } = branches(group, material);
  g.card = card;
  const evergreen = ["cedar", "twin", "mist"].includes(id);
  g.plant = (p, h) => {
    const tint = leaves[id][Math.floor(random() * 4)];
    if (h > 1.3) {
      if (evergreen) sapling(g, p, h * 1.25, tint);
      else plume(g, p, h, tint);
    }
    if (h || random() > 0.44) tuft(g, p, 0.67 + random() * 1.31, random() < 0.45 ? 0x81af4a : tint);
  };
  return mount;
}
function drape(g, [x, y, z], a) {
  const {
    card,
    random,
    isle: { h, id },
  } = g;
  const size = (0.06 + 0.39 * random()) * h,
    tint = id === "ember" ? 0xe98425 : 0x659342;
  card(
    2,
    x + 0.2 * Math.cos(a),
    y - size * 0.38,
    z + 0.2 * Math.sin(a),
    1 + random() * 2.2,
    size,
    Math.PI / 2 - a,
    -0.26,
    tint,
  );
}
// Frame a sightline to the crown from the approach channel. The moon
// and gate are open arches: keep the ridge behind them low as well.
const view = { ember: 2.23, moon: -2.45, cedar: -2.64 };
function clearing(id, a) {
  if (!(id in view)) return false;
  const toward = Math.sin(a + view[id]);
  return (id === "cedar" ? toward : Math.abs(toward)) > 0.915;
}
export function orchard(g, cuts) {
  const {
    random,
    isle: { id, h },
  } = g;
  for (const [i, cut] of cuts.entries()) {
    const a = (tau * i) / cuts.length;
    if (id === "mist" && Math.cos(a + 0.927) > 0.91) continue;
    const s = id === "glass" ? 3 : Math.min(8, 3 + 0.21 * h);
    const tall = !clearing(id, a) && Math.sin(5 * a + h) + Math.cos(2 * a) > -0.14;
    g.plant(cut[1], tall ? s * (0.56 + 0.65 * random()) : 0);
    if (random() < 0.45) g.plant(cut[5], 0.86 + random() * 3.71);
    if (random() < 0.65) drape(g, cut[2], a);
  }
}
