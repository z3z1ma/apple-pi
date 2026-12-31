import * as T from "./graphics.js";

export const tau = 2 * Math.PI;
export function paint(w, h, draw) {
  const el = document.createElement("canvas");
  el.width = w;
  el.height = h;
  const ctx = el.getContext("2d");
  let seed = 81;
  draw(ctx, () => (seed = (seed * 16807) % 2147483647) / 2147483647);
  const map = new T.CanvasTexture(el);
  map.colorSpace = T.SRGBColorSpace;
  map.flipY = false;
  map.anisotropy = 4;
  return map;
}
export function patch(cols, rows, point) {
  return { cols, rows, point };
}
export function oval(x, y, z, w, h, d, color) {
  return patch(16, 10, (u, v) => {
    const r = Math.sin(v * Math.PI),
      a = w * r * Math.sin(tau * u),
      b = -h * r * Math.cos(tau * u);
    return [x + a, y + b, z - d * Math.cos(v * Math.PI), color];
  });
}
// Uniform cubic interpolation along the stations of an animal's profile.
export function profile(stations, v) {
  const end = stations.length - 1,
    p = v * end,
    i = Math.floor(p),
    t = p - i;
  const a = stations[Math.max(0, i - 1)],
    c = stations[Math.min(i + 1, end)],
    d = stations[Math.min(i + 2, end)];
  return stations[i].map(
    (b, k) =>
      b + 0.5 * t * (c[k] - a[k] + t * (2 * a[k] - 5 * b + 4 * c[k] - d[k] + t * (3 * (b - c[k]) + d[k] - a[k]))),
  );
}
export function spindle(stations, color, segments = 24) {
  return patch(24, segments, (u, v) => {
    const [z, x, y, w, h] = profile(stations, v);
    return [x + Math.sin(tau * u) * w, y - Math.cos(tau * u) * h, z, color];
  });
}
function surface(piece, phase, base) {
  const { cols, rows, point } = piece,
    xyz = [],
    uv = [],
    rgb = [],
    faces = [],
    c = new T.Color();
  for (let j = 0; j <= rows; j++)
    for (let i = 0; i <= cols; i++) {
      const u = i / cols,
        v = j / rows,
        [x, y, z, tint = 0xffffff, s = u, t = v] = point(u, v, phase);
      xyz.push(x, y, z);
      if (!base) continue;
      c.setHex(tint);
      rgb.push(c.r, c.g, c.b);
      uv.push(s, t);
      if (i === cols || j === rows) continue;
      const a = j * (cols + 1) + i,
        b = a + cols + 1;
      faces.push(a, a + 1, b, b, a + 1, b + 1);
    }
  return { xyz, uv, rgb, faces };
}
function form(parts, phase, base) {
  const g = new T.BufferGeometry(),
    position = [],
    color = [],
    tex = [],
    index = [];
  for (const piece of parts) {
    const { xyz, uv, rgb, faces } = surface(piece, phase, !base);
    const offset = position.length / 3;
    for (const k of faces) index.push(k + offset);
    position.push(...xyz);
    color.push(...rgb);
    tex.push(...uv);
  }
  g.setIndex(base ? base.index : index);
  g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  g.computeVertexNormals();
  if (!base) {
    g.setAttribute("uv", new T.Float32BufferAttribute(tex, 2));
    g.setAttribute("color", new T.Float32BufferAttribute(color, 3));
  }
  return g;
}
// Bake one stroke at construction. The CPU need only cross-fade adjacent
// shapes; the same poses deform the normals for the raking light overhead.
export function skin(parent, parts, map = null, steps = 0) {
  const g = form(parts, 0);
  if (steps) {
    const poses = Array.from({ length: steps }, (_, i) => (i ? form(parts, (tau * i) / steps, g) : g).attributes);
    g.morphAttributes.position = poses.map((p) => p.position);
    g.morphAttributes.normal = poses.map((p) => p.normal);
  }
  const model = new T.Mesh(g, new T.MeshLambertMaterial({ map, side: T.DoubleSide, vertexColors: true }));
  parent.add(model);
  if (!steps) return;
  return (phase) => {
    const p = ((((phase / tau) % 1) + 1) % 1) * steps,
      i = Math.floor(p),
      a = p - i;
    const weights = model.morphTargetInfluences;
    weights.fill(0);
    weights[i] = 1 - a;
    weights[(i + 1) % steps] = a;
  };
}
