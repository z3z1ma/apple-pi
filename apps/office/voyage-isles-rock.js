import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
import { seaY } from "./shore-plan.js";

const tau = Math.PI * 2;
// Grass, rock, strata, scree, wet stone. The land changes colour before
// the landmarks appear, even with all the islands silhouetted against haze.
const palettes = {
  bell: [0x95ae50, 0xb56b52, 0xd88e62, 0xffd597, 0x87504b],
  cedar: [0x587b46, 0x565964, 0x7b7b75, 0x829178, 0x384256],
  ember: [0xb98739, 0x83403f, 0xbd5941, 0xd38251, 0x58313a],
  glass: [0x97bd54, 0xe6b580, 0xffd091, 0xffdfac, 0xc49c74],
  twin: [0x589149, 0x635768, 0x817583, 0xaea28c, 0x3b3d53],
  mist: [0x619d41, 0x44555d, 0x63736d, 0x688572, 0x273948],
  moon: [0xd8aa51, 0xce946c, 0xe0b18d, 0xf6cb98, 0x906856],
  star: [0x838e5d, 0x665b86, 0x9886a1, 0xc49795, 0x3e3850],
};
function flecks(c, random) {
  c.fillStyle = "#fff";
  c.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 5700; i++) {
    c.fillStyle = ["#4c28452c", "#483b4317", "#ffffffab", "#1c15241c"][i % 4];
    const x = random() * 512,
      y = random() * 512;
    c.beginPath();
    c.ellipse(x, y, 1 + 12 * random() ** 3, 0.4 + 2 * random(), 0.14 * random(), 0, tau);
    c.fill();
  }
}
export function basalt(random) {
  const map = paint(512, 512, (c) => flecks(c, random));
  return new T.MeshLambertMaterial({ map, vertexColors: true });
}
// Emit one draw for all of an island's strata, tidal rocks and tree trunks.
// A slanted world-space projection avoids unwrapping small faults and chips.
export function quarry(group, material, random) {
  const points = [],
    uv = [],
    colors = [],
    tone = new T.Color();
  function face(a, b, c, color, f = 1) {
    tone.set(color).multiplyScalar(f);
    for (const [x, y, z] of [a, b, c]) {
      points.push(x, y, z);
      uv.push(0.16 * x - 0.082 * z, 0.18 * y + 0.082 * z);
      colors.push(tone.r, tone.g, tone.b);
    }
  }
  function skirt(low, high, color) {
    for (let i = 0; i < low.length; i++) {
      const j = (i + 1) % low.length,
        light = 0.69 + random() * 0.4;
      face(low[i], high[i], high[j], color, light);
      face(low[i], high[j], low[j], color, light * (0.87 + 0.23 * random()));
    }
  }
  function lid(rim, center, color) {
    rim.forEach((p, i) => face(p, center, rim[(i + 1) % rim.length], color, 0.85 + 0.2 * random()));
  }
  function mount() {
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(points, 3));
    geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    geo.computeVertexNormals();
    const mesh = new T.Mesh(geo, material);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  return { lid, skirt, mount };
}
function profile(g, a) {
  const {
    isle: { id, x, z, h, r },
    random,
  } = g;
  const wave = 0.6 * Math.sin(3 * a + h) + 0.38 * Math.sin(8 * a + r) + 0.22 * Math.sin(17 * a);
  const cut = random() - 0.5;
  const scale = wave * 0.072 + cut * 0.05;
  function at(d, v) {
    return [x + Math.cos(a) * d * r, seaY + v, z + Math.sin(a) * d * r];
  }
  // Erode the wall behind the waterfall; keep a level spillway at its lip.
  if (id === "mist" && Math.cos(a + 0.927) > 0.93)
    return [
      at(0.43, h),
      at(0.56, h),
      at(0.58, h - 0.6),
      at(0.555, h * 0.77),
      at(0.6, h * 0.34),
      at(0.63, 1.5),
      at(0.7, 1),
      at(0.78, 0.2),
      at(0.84, -3),
    ];
  const beach = id === "glass" || id === "bell";
  const shelf = h * (0.95 + 0.08 * wave + 0.1 * cut),
    waist = h * (0.66 + 0.14 * wave + 0.08 * cut),
    foot = h * (0.28 + 0.08 * wave);
  const d = 0.59 + scale;
  return [
    at(0.43, h),
    at(d - 0.055, shelf),
    at(d, shelf - 0.04 * h),
    at(d + 0.028, waist),
    at(d + 0.04, waist - 0.077 * h),
    at(d + 0.091, foot),
    at(0.767 + scale * 0.73, beach ? 0.72 : 0.93),
    at(0.87 + scale * 0.77, 0.17),
    at(0.93 + scale * 0.53, -3),
  ];
}
function strata(g) {
  const {
    isle: { x, y, z },
    stone,
    palette: [grass, rock, line, sand, wet],
  } = g;
  const cuts = Array.from({ length: 72 }, (_, i) => profile(g, (i * tau) / 72));
  const rings = cuts[0].map((_, j) => cuts.map((row) => row[j]));
  stone.lid(rings[0], [x, y, z], grass);
  [grass, grass, line, rock, rock, line, sand, wet].forEach((color, i) => stone.skirt(rings[i + 1], rings[i], color));
  return cuts;
}
// Fractured columns with capstones. The top centre is also the planting
// point, so even a tree on the tip of a stack has real ground beneath it.
function stack(g, x, z, w, height, moss) {
  const {
    stone,
    random,
    palette: [grass, rock, line, , wet],
  } = g;
  const h = seaY + height,
    drift = w * (random() - 0.5) * 0.44;
  const outline = Array.from({ length: 7 }, (_, i) => {
    const a = ((i + random() * 0.36) * tau) / 7,
      r = w * (0.76 + random() * 0.24);
    return [r * Math.cos(a), r * Math.sin(a), random()];
  });
  const ring = (k, y, s, shift = 0) => outline.map(([u, v, m]) => [x + u * k + shift, y - m * s, z + v * k]);
  const top = ring(0.61, h, Math.min(0.5, height * 0.1), drift),
    lip = ring(0.87, h - 0.12, height * 0.17, drift),
    base = ring(1, seaY + Math.min(0.41, height * 0.22), 0.17);
  stone.skirt(ring(1.09, seaY - 2, 0), base, wet);
  stone.skirt(base, lip, rock);
  stone.skirt(lip, top, line);
  const p = [x + drift, h + 0.05, z];
  stone.lid(top, p, moss ? grass : line);
  return p;
}
function shards(g, cuts) {
  const {
    random,
    isle: { x, z, r, id, h },
  } = g;
  const beach = id === "glass";
  for (let i = 0; i < cuts.length; i++) {
    const a = (i * tau) / cuts.length;
    if (id === "mist" && Math.cos(a + 0.927) > 0.93) continue;
    const slab = Math.sin(a * 5 + r) + Math.cos(a * 3 + h);
    const w = (0.042 + 0.081 * random()) * r;
    const d = r * (0.79 + 0.079 * random()) - w * 0.42;
    const rise = beach ? 1.9 : Math.max(1.7, h * (0.4 + 0.25 * slab));
    const height = 0.52 + random() ** 1.5 * rise;
    const p = stack(g, x + d * Math.cos(a), z + d * Math.sin(a), w, height, height > 3);
    g.plant(p, height > 3 ? 1 + random() * 3 : 0);
  }
}
function sisters(g) {
  const {
    isle: { x, z, h },
    random,
  } = g;
  for (const side of [-1, 1]) {
    const u = x + side * 8.2,
      v = z + side * 4.3;
    for (let i = 0; i < 11; i++) {
      const a = i * 2.4,
        d = i * 0.84;
      const p = stack(
        g,
        u + d * Math.cos(a),
        v + d * Math.sin(a),
        4 + random() * 4,
        h + 23 - side * 3 - d * 2.1 + random() * 3,
        true,
      );
      g.plant(p, 4 + random() * 5);
    }
  }
}
export function geology(g) {
  g.palette = palettes[g.isle.id];
  const cuts = strata(g);
  shards(g, cuts);
  if (g.isle.id === "twin") sisters(g);
  return cuts;
}
