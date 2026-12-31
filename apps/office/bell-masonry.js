import * as T from "./graphics.js";
import { pi, sides, pearl, bronze } from "./voyage-port-kit.js";

export const lagoon = 0x07586a,
  lapis = 0x243768,
  mint = 0x76cebc,
  rose = 0xcb493d,
  shell = 0xffd59a,
  plaster = 0xffebb9;

// Lay out each elevation in metres: x along the sill, y above the paving,
// z projecting from the wall. Keep every detail in the same indexed mesh.
export function elevation(g, print, x, z, depth, yaw) {
  const s = Math.sin(yaw),
    c = Math.cos(yaw);
  function local(draw) {
    return (u, y, v, w, h, d, tint, roll = 0, pitch = 0, turn = 0) =>
      draw(x + c * u + s * (v + depth), y, z - s * u + c * (v + depth), w, h, d, tint, yaw + turn, pitch, roll);
  }
  return {
    box: local(g.box),
    round: local(g.round),
    jewel: local(g.facet),
    form: (geo) => local(g.form(geo)),
    tile(u, y, v, w, h, name) {
      print(x + c * u + s * (v + depth), y, z - s * u + c * (v + depth), w, h, name, yaw);
    },
  };
}

// An arched lintel and a single voussoir, repeated without a seam at the crown.
export function arcade(radius, half, height, count) {
  const opening = new T.Shape();
  opening.moveTo(half, 0);
  opening.lineTo(half, height);
  opening.lineTo(-half, height);
  opening.lineTo(-half, 0);
  opening.absarc(0, 0, radius, pi, 0, true);
  opening.closePath();
  const edge = new T.Shape();
  const spread = (pi / count - 0.012) * 0.5;
  edge.absarc(0, 0, radius - 0.04, pi / 2 - spread, pi / 2 + spread, false);
  edge.absarc(0, 0, radius + 0.23, pi / 2 + spread, pi / 2 - spread, true);
  edge.closePath();
  const cast = (path, n) => new T.ExtrudeGeometry(path, { depth: 1, bevelEnabled: false, curveSegments: n });
  const vault = cast(opening, 15),
    block = cast(edge, 1);
  return (face, y, depth, color) => {
    face.form(vault)(0, y, -depth, 1, 1, depth, color);
    const stone = face.form(block);
    for (let i = 0; i < count; i++) {
      const k = i - (count - 1) / 2;
      stone(0, y, -0.035, 1, 1, k === 0 ? 0.19 : 0.12, i % 2 ? shell : pearl, (k * pi) / count);
    }
  };
}

const pyramid = new T.CylinderGeometry(0.045, Math.SQRT1_2, 1, 4);
export function roof(g, x, z, y, width, h, tile, ridge) {
  g.form(pyramid)(x, y + h / 2, z, width, h, width, tile, pi / 4);
  g.box(x, y - 0.055, z, width - 0.06, 0.14, width - 0.06, bronze);
  g.box(x, y - 0.205, z, width - 0.18, 0.17, width - 0.18, pearl);
  g.box(x, y - 0.34, z, width - 0.43, 0.16, width - 0.43, shell);
  for (const s of sides)
    for (const t of sides) {
      g.beam([x + s * width * 0.504, y, z + t * width * 0.504], [x, y + h * 1.067, z], 0.123, ridge);
    }
  for (let j = 1; j < 6; j++) {
    const w = width * (1 - (0.93 * j) / 6),
      dy = y + (h * j) / 6;
    g.box(x, dy, z, w, 0.056, w, j % 2 ? ridge : tile);
  }
}
