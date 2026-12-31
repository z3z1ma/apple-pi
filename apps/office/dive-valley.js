// Sea Glass geology. The swimmer, animals, corals and visible cliffs use the
// same planes; in particular the roof of a swim-through is not a height map.
import * as T from "./graphics.js";
import { paint } from "./architecture-kit.js";

const { sin, cos, min, max, sqrt, PI } = Math;
const extent = 48,
  step = 0.5,
  width = 1 + (2 * extent) / step;
let soundings;
function shoal(x, z) {
  const bank = 0.5 + 0.5 * Math.tanh(0.126 * (z + 1 + 1.2 * sin(x * 0.24)));
  const west = 0.5 + 0.5 * Math.tanh((Math.abs(x) - 17) * 0.2);
  return (
    -21.2 +
    8.7 * bank +
    west * (4 - 2 * bank) +
    0.44 * sin(x * 0.48 + z * 0.27) +
    0.28 * cos(z * 0.78 - 0.11 * x) +
    0.18 * sin(0.82 * x - z * 0.5)
  );
}
// Loading the office does not need a seabed. Survey it once on the first dive.
function survey() {
  soundings = new Float32Array(width * width);
  for (let j = 0; j < width; j++)
    for (let i = 0; i < width; i++) soundings[j * width + i] = shoal(i * step - extent, j * step - extent);
  geology();
}
function index(n) {
  return max(0, min(width - 1.000001, (n + extent) / step));
}
export function floor(x, z) {
  if (!soundings) survey();
  return sandHeight(x, z);
}
function sandHeight(x, z) {
  const u = index(x),
    v = index(z),
    i = Math.floor(u),
    j = Math.floor(v),
    a = u - i,
    b = v - j,
    k = j * width + i;
  const north = soundings[k + 1],
    west = soundings[k + width];
  return a + b <= 1
    ? soundings[k] * (1 - a - b) + north * a + west * b
    : soundings[k + width + 1] * (a + b - 1) + north * (1 - b) + west * (1 - a);
}

// A joint is a convex column with weathered shoulders, chipped into irregular
// facets. The cut on each edge rises to the same, smaller polygon at its cap.
const rock = [];
function geology() {
  const rand = grain(112358);
  function block(x, z, top, w, d, bottom = sandHeight(x, z) - 2, erosion = 0.32, sides = 7) {
    const ring = [],
      edges = [];
    const start = rand() * PI,
      bevel = min((top - bottom) * 0.36, min(w, d) * 0.49),
      cut = erosion * (0.8 + 0.3 * rand());
    for (let i = 0; i < sides; i++) {
      const a = start + ((i + rand() * 0.38) * 2 * PI) / sides;
      ring.push({ x: w * cos(a), z: d * sin(a) });
    }
    for (let i = 0; i < sides; i++) {
      const a = ring[i],
        b = ring[(i + 1) % sides],
        dx = b.z - a.z,
        dz = a.x - b.x,
        len = Math.hypot(dx, dz);
      const nx = dx / len,
        nz = dz / len,
        reach = nx * a.x + nz * a.z,
        slope = (reach * cut) / bevel;
      edges.push({ nx, nz, reach, slope, unit: 1 / sqrt(1 + slope * slope) });
    }
    rock.push({ x, z, w, d, top, bottom, ring, edges, cut, bevel, tint: rand() });
  }
  function reef(x, z, top, r, n) {
    block(x, z, top, r, r * 0.89);
    for (let i = 0; i < n; i++) {
      const angle = (6.283 * (i + rand() * 0.58)) / n,
        span = r * (0.86 + 0.46 * rand()),
        size = r * (0.24 + rand() * 0.47);
      const u = x + span * cos(angle),
        v = z + span * sin(angle);
      const foot = sandHeight(u, v);
      block(u, v, foot + max(0.45, (top - foot) * (0.28 + 0.64 * rand())), size, size * (0.65 + 0.6 * rand()));
    }
  }
  function gate(x, z, yaw, s, top) {
    function voussoir(u, v, high, w, d, low) {
      const px = x + s * (u * cos(yaw) - v * sin(yaw)),
        pz = z + s * (v * cos(yaw) + u * sin(yaw));
      block(px, pz, top + s * high, s * w, s * d, low === undefined ? sandHeight(px, pz) - 3 : top + s * low, 0.26, 8);
    }
    for (const side of [-1, 1]) {
      voussoir(side * 7, 0, -0.7, 2.57, 2.7);
      voussoir(side * 6, 1.34, -2.15, 1.27, 1.5);
      voussoir(side * 5.6, -1.55, -3.25, 1.4, 1.5);
      voussoir(side * 5.22, 0, -0.7, 1.97, 2.15, -5.94);
      voussoir(side * 3.24, 0.16, -0.34, 2.19, 2.04, -4.19);
      voussoir(side * 1.65, -0.33, -0.11, 2.11, 1.81, -3.25);
    }
    voussoir(0.33, 0.42, 0, 1.74, 1.62, -2.97);
  }
  gate(0, -3, 0.065, 1, -3.75);
  gate(18, -8, -0.78, 0.7, -9.1);
  reef(-6.8, 10, -9.18, 2.32, 8);
  reef(6.75, 9.4, -8.9, 2.5, 8);
  reef(-9.4, 15, -9.3, 2.64, 7);
  reef(9, 16, -9.7, 2.64, 7);
  reef(2, 23, -9.38, 2.9, 9);
  reef(-6, 24, -9.89, 2.55, 6);
  reef(-10.3, -4, -7.25, 2.47, 8);
  reef(9.6, -2, -9.16, 2.33, 7);
  reef(-11, -19, -13.1, 3.24, 7);
  reef(6, -22, -15.45, 3.57, 8);
  for (let i = -4; i <= 4; i++)
    for (let j = -2; j <= 2; j++) {
      const z = i * 1.59 + 0.65 * (j % 2) + rand() * 0.35,
        x = -19 + j * 1.39 + rand() * 0.5;
      const h = -3.05 - 0.39 * i * i - 1.62 * Math.abs(j) + rand() * 2.6 - 1.9;
      block(x, z, h, 1.11, 1.14, undefined, 0.135, 6);
    }
  for (let i = 0; i < 45; i++) {
    const a = (2 * PI * i) / 45,
      r = 38 + rand() * 5;
    block(cos(a) * r, sin(a) * r, -3 - rand() * 11, 3 + rand() * 4, 3 + rand() * 3, -26);
  }
  // Talus alternating with narrow ledges under the two jambs of Sun Gate.
  for (const side of [-1, 1]) {
    block(5.9 * side, -0.7, -10.88, 1.9, 1.32);
    block(6.39 * side, 0.15, -12.34, 1.63, 1.31);
    block(4.89 * side, -1.2, side > 0 ? -9.52 : -8.69, 1.08, 1.12);
    block(4.85 * side, -4.3, -13.25, 1.19, 1.56);
    block(4.18 * side, -2.8, -15, 1.22, 1.4);
  }
  // East Grotto: broken, deeper roof with a high spur and a slanting
  // skylight. Keep the sand channel running NW/SE below the fallen slabs.
  reef(19, -13.48, -9.6, 2.28, 6);
  reef(24, -8.44, -11.9, 2.47, 5);
  block(21.51, -11.5, -7.85, 2.74, 2.42);
  block(20.64, -9.83, -7.12, 1.3, 1.47);
  block(22.42, -10.1, -8.41, 1.36, 1.88);
  block(20.66, -6.17, -9.87, 2.41, 2.5, -12.32);
  block(18.02, -4.19, -10.29, 2.59, 2.41, -13.34);
  block(15.46, -2.98, -11.7, 1.66, 2.87);
  block(16.15, -9.53, -9.8, 2.34, 1.78, -12.4);
  block(16.46, -11.59, -10.38, 1.39, 2.1, -13.46);
}
function cap(r, x, z) {
  let y = r.top;
  for (const edge of r.edges) {
    const gap = edge.reach - edge.nx * x - edge.nz * z;
    if (gap < 0) return -Infinity;
    y = min(y, r.top - r.bevel + gap / edge.slope);
  }
  return y;
}
export function bed(x, z) {
  let h = floor(x, z);
  for (const r of rock) {
    if (h >= r.top || Math.abs(x - r.x) > r.w || Math.abs(z - r.z) > r.d) continue;
    h = max(h, cap(r, x - r.x, z - r.z));
  }
  return h;
}
function gap(r, x, y, z, limit) {
  const end = max(y - r.top, r.bottom - y);
  let v = max(end, Math.abs(x) - r.w, Math.abs(z) - r.d);
  for (const e of r.edges) {
    const side = e.nx * x + e.nz * z - e.reach;
    v = max(v, side, (side + e.slope * (end + r.bevel)) * e.unit);
    if (v >= limit) break;
  }
  return v;
}
// Max of signed supporting-plane distances never overstates clearance.
// For the sand, scale vertical depth by a lower bound on normal.y (actual
// minimum .717 on these triangles). Both fields work under overhangs.
export function distance(x, y, z) {
  let nearest = (y - floor(x, z)) * 0.54;
  for (const r of rock) {
    if (y - r.top >= nearest || r.bottom - y >= nearest) continue;
    const u = x - r.x,
      v = z - r.z;
    if (Math.abs(u) - r.w >= nearest || Math.abs(v) - r.d >= nearest) continue;
    nearest = min(nearest, gap(r, u, y, v, nearest));
  }
  return nearest;
}

// The sand nearest a submerged rock loses the skylight even with realtime
// shadows turned off. Stamp this contact term directly into the soundings.
function shade() {
  const amount = new Float32Array(width * width);
  for (const r of rock) {
    const lastX = Math.floor(index(r.x + r.w + 2)),
      lastZ = Math.floor(index(r.z + r.d + 2));
    for (let j = Math.ceil(index(r.z - r.d - 2)); j <= lastZ; j++) {
      for (let i = Math.ceil(index(r.x - r.w - 2)); i <= lastX; i++) {
        const k = j * width + i,
          x = i * step - extent - r.x,
          z = j * step - extent - r.z;
        const delta = gap(r, x, soundings[k], z, 2);
        amount[k] = max(amount[k], max(0, 1 - max(0, delta) / 2) ** 2);
      }
    }
  }
  return amount;
}
function surface(scene, material) {
  const xyz = [],
    rgb = [],
    uv = [],
    index = [];
  function vertex(x, y, z, u, v, c) {
    xyz.push(x, y, z);
    uv.push(u, v);
    rgb.push(c.r, c.g, c.b);
  }
  function finish() {
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(xyz, 3));
    geo.setAttribute("color", new T.Float32BufferAttribute(rgb, 3));
    geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    geo.setIndex(index);
    geo.computeVertexNormals();
    scene.add(new T.Mesh(geo, material));
  }
  return { vertex, index, finish };
}
function beach(scene, material, i0, j0, n, ao) {
  const tile = surface(scene, material);
  const shell = new T.Color(0xfff1c2),
    chalk = new T.Color(0xbadad2),
    shadow = new T.Color(0x285277),
    color = new T.Color();
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      const m = (j0 + j) * width + i0 + i,
        x = (i0 + i) * step - extent,
        z = (j0 + j) * step - extent;
      const mottled = 0.35 + 0.16 * sin(x * 1.15 - z * 0.8) + 0.17 * cos(z * 0.66 + x * 0.91);
      color
        .copy(shell)
        .lerp(chalk, mottled)
        .lerp(shadow, 0.92 * ao[m]);
      tile.vertex(
        x,
        soundings[m],
        z,
        (x + 0.18 * z + 0.21 * cos(0.84 * z)) / 4,
        (z - 0.18 * x + 0.16 * sin(0.77 * x)) / 4,
        color,
      );
      const k = (n + 1) * j + i;
      if (i < n && j < n) tile.index.push(k, k + n + 1, k + 1, k + 1, k + n + 1, k + n + 2);
    }
  tile.finish();
}
// Each column has a blue-black foot, a body with violet or green mineral
// strips and sunward shoulders bleached nearly white by coralline algae.
function cliffs(scene, material) {
  const mesh = surface(scene, material);
  const night = new T.Color(0x283155),
    teal = new T.Color(0x367c84),
    lilac = new T.Color(0x765979);
  const green = new T.Color(0x85c6a6),
    cream = new T.Color(0xf3cda2);
  let count = 0;
  function stone(r) {
    const body = teal.clone().lerp(lilac, r.tint),
      cap = green.clone().lerp(cream, r.tint ** 3);
    const bands = [
      [r.bottom, 1 - r.cut, night],
      [r.bottom + r.bevel, 1, night],
      [r.top - r.bevel, 1, body],
      [r.top, 1 - r.cut, cap],
    ];
    function face(a, b, edge) {
      const value = 0.8 + 0.23 * cos(27 * a.x + a.z),
        c = new T.Color();
      for (const [height, k, base] of bands) {
        c.copy(base).multiplyScalar(value);
        for (const point of [a, b]) {
          const x = r.x + k * point.x,
            z = r.z + k * point.z;
          mesh.vertex(x, height, z, (x * edge.nz - z * edge.nx) / 3, height / 3, c);
        }
      }
      for (let i = count; i < count + 6; i += 2) mesh.index.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
      count += 8;
    }
    r.ring.forEach((a, i) => face(a, r.ring[(i + 1) % r.ring.length], r.edges[i]));
    for (const [y, k, c] of [bands[0], bands[3]]) {
      for (const p of r.ring) {
        const x = r.x + p.x * k,
          z = r.z + p.z * k;
        mesh.vertex(x, y, z, x / 3, z / 3, c);
      }
      for (let i = 1; i < r.ring.length - 1; i++) {
        if (y === r.top) mesh.index.push(count, count + i + 1, count + i);
        else mesh.index.push(count, count + i, count + i + 1);
      }
      count += r.ring.length;
    }
  }
  rock.forEach(stone);
  mesh.finish();
}
export function valley(scene) {
  if (!soundings) survey();
  const ao = shade(),
    n = (width - 1) / 4;
  const sand = new T.MeshLambertMaterial({ vertexColors: true, map: paint(512, 512, ripples) });
  const basalt = new T.MeshLambertMaterial({ vertexColors: true, map: paint(512, 512, mineral) });
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) beach(scene, sand, i * n, j * n, n, ao);
  cliffs(scene, basalt);
}
function grain(state = 459) {
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
}
function ripples(c) {
  const r = grain(),
    image = c.createImageData(512, 512);
  const a = PI / 256;
  for (let y = 0; y < 512; y++)
    for (let x = 0; x < 512; x++) {
      const u = x * a,
        v = y * a,
        k = 4 * (x + 512 * y);
      const bend = v * 13 + 1.15 * sin(u * 2 + v) + 0.66 * cos(3 * v - u) + 0.42 * sin(4 * u - 2 * v);
      const value = 218 + 8 * sin(u - v * 4) + 7 * sin(v + 5 * u) + 14 * sin(bend) + 6 * cos(bend * 2 + u) + 29 * r();
      image.data[k] = value;
      image.data[k + 1] = value + 3;
      image.data[k + 2] = value + 10;
      image.data[k + 3] = 255;
    }
  c.putImageData(image, 0, 0);
  for (let i = 0; i < 1400; i++) {
    const x = 512 * r(),
      y = 512 * r(),
      w = 1 + 4 * r() ** 5;
    c.fillStyle = i % 2 ? "#7a756779" : "#aa998d61";
    c.beginPath();
    c.ellipse(x, y, w, w * 0.59, r() * PI, 0, PI * 2);
    c.fill();
    c.fillStyle = "#fffeeaca";
    c.fillRect(x - w * 0.6, y - w * 0.5, w, w * 0.6);
  }
}
function mineral(c) {
  const r = grain();
  c.fillStyle = "#ecebdc";
  c.fillRect(0, 0, 512, 512);
  // Long strata and scattered incrustations, wrapped onto the next tile.
  for (let i = 0; i < 2200; i++) {
    const x = 512 * r(),
      y = 512 * r(),
      w = i < 180 ? 200 * r() : 1 + 33 * r() ** 3,
      h = 1 + 7 * r();
    c.fillStyle = ["#13243d32", "#ffffff7f", "#686b6834", "#84284020", "#76b28643"][i % 5];
    for (const u of [x, x - 512]) {
      c.beginPath();
      c.moveTo(u, y);
      c.lineTo(u + w * 0.87, y - h);
      c.lineTo(u + w, y - h * 0.36);
      c.lineTo(u + w * 0.23, y + h);
      c.fill();
    }
  }
  for (let i = 0; i < 11500; i++) {
    c.fillStyle = i % 3 ? "#33497741" : "#ffffde98";
    c.fillRect(r() * 512, r() * 512, r() * 4, r() * 3);
  }
}
