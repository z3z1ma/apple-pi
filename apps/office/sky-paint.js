import * as T from "./graphics.js";

export function painter() {
  const points = [],
    inks = [];
  function face(a, b, c, d, col, mode = 0) {
    points.push(...a, ...b, ...c, ...a, ...c, ...d);
    for (let i = 0; i < 6; i++) inks.push(col >> 16, (col >> 8) & 255, col & 255, mode);
  }
  function block(x, y, z, w, h, d, col) {
    const p = (i, j, k) => [x + (i * w) / 2, y + (j * h) / 2, z + (k * d) / 2];
    for (const s of [-1, 1]) {
      face(p(-1, -1, s), p(1, -1, s), p(1, 1, s), p(-1, 1, s), col);
      face(p(s, -1, -1), p(s, -1, 1), p(s, 1, 1), p(s, 1, -1), col);
      face(p(-1, s, -1), p(1, s, -1), p(1, s, 1), p(-1, s, 1), col);
    }
  }
  function geometry() {
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(points, 3));
    geo.setAttribute("ink", new T.Uint8BufferAttribute(inks, 4, true));
    return geo;
  }
  function mesh(group, material) {
    const part = new T.Mesh(geometry(), material);
    part.raycast = () => {};
    group.add(part);
    return part;
  }
  return { face, block, mesh, geometry };
}
