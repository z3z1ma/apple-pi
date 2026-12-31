import { paint } from "./garden-art.js";
import * as T from "./graphics.js";

// A broken column of basalt, dark at the foot, with an irregular shelf for
// the moss. Use the nursery's instancing for all three sizes of the jointing.
function basalt() {
  const geo = new T.CylinderGeometry(0.46, 0.51, 1, 7, 3);
  const p = geo.attributes.position,
    colors = [];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      z = p.getZ(i),
      y = p.getY(i),
      a = Math.atan2(x, z);
    const r = 0.99 + 0.09 * Math.cos(a * 3 + 1.3) + 0.047 * Math.sin(a * 4 - y * 6) - 0.21 * Math.max(0, y * 5 - 2);
    p.setXYZ(i, x * r, y + x * 0.061 + Math.sin(a * 2 - 0.3) * 0.018, z * r);
    const shade = 0.8 + y * 0.49 + 0.125 * Math.sin(a * 3 + y);
    colors.push(shade, shade, shade);
  }
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  return geo;
}
const slate = [0x646a6a, 0x53646f, 0x475658, 0x737875, 0x7b816e, 0x5f7379];
function greenery(g, x, y, z, size) {
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4,
      s = size * (0.68 + g.r() * 0.57);
    g.green(
      x + 0.38 * size * Math.cos(a),
      y + size * (g.r() - 0.35) * 0.4,
      z + 0.34 * size * Math.sin(a),
      s * 1.45,
      s,
      1,
      i % 3 ? 0xd9eaa6 : 0x89c19d,
      a,
      0.17 + g.r(),
    );
  }
  g.grass(x, y + 0.21 * size, z, size * 0.87, size * 0.68, 1, 0xfcffc1, g.r());
}
function shelf(g, stone, x, top, z, w, h, d) {
  const yaw = g.r() * 1.4;
  stone(x, top - h / 2, z, w, h, d, slate[Math.floor(g.r() * slate.length)], yaw, 0.04, g.r() * 0.11 - 0.055);
  g.rock(x, top - 0.11, z, w * 0.99, 0.88, d * 0.99, 0x648241, yaw, 0.05);
  greenery(g, x, top + 0.02, z + 0.18 * d, Math.min(2, w * 0.59));
}
function cliffs(g, stone, side) {
  for (let i = 0; i < 6; i++) {
    const x = side * (4.08 + i * 0.94),
      z = -76.37 + g.r() * 1.36;
    const top = 21 + g.r() * 6.8;
    shelf(g, stone, x, top, z, 2.8, 13 + g.r() * 4, 3.65);
    const level = 12 + g.r() * 9;
    shelf(g, stone, x, level, z + 1.05, 3.2, level - 3, 4.4);
    if (i > 1) shelf(g, stone, x, 7 + g.r() * 6, z + 2.41, 3.4, 10, 4.5);
  }
  for (let i = 0; i < 5; i++) {
    const x = side * (3.6 + i * 1.22);
    shelf(g, stone, x, 25.8 + g.r() * 2.51, -78, 2.65, 6, 3.86);
  }
}
function bank(g, x, z, size) {
  const y = 4.98 + g.r() * 0.1;
  const angle = g.r() * Math.PI;
  g.rock(x, y, z, 1.65 * size, size * 1.23, 1.44 * size, slate[Math.floor(g.r() * 6)], angle, 0.3, angle * 0.08);
  if (size > 1.07) greenery(g, x, y + 0.44 * size, z, 0.8 * size);
  else g.grass(x, y + 0.46 * size, z, size, size * 0.66, 1, 0xccefb9, angle);
}
export function gorge(g) {
  // Walk right up to the pool; let the chase camera see over the low stones.
  g.block(0, -68.7, 21.7, 14.8, 0, 5.92);
  g.block(0, -78.25, 22.58, 14.1, 0, 29);
  const stone = g.form(
    basalt(),
    new T.MeshLambertMaterial({ vertexColors: true, flatShading: true, map: paint(256, 512, (c) => mineral(c, g.r)) }),
  );
  stone(0, 13, -76.88, 8, 22.1, 2.17, 0x253938, 0.05);
  stone(0, 23.27, -77.17, 6.95, 3.8, 2.05, 0x36474b, -0.15);
  // The top jet catches on this ledge, then breaks into several smaller falls.
  stone(-1.49, 9.6, -74.35, 4.42, 10.51, 3.39, 0x415152, 0.05);
  g.rock(-1.5, 14.9, -74.17, 4.86, 1.13, 2.34, 0x344448, 0.1);
  for (const side of [-1, 1]) {
    cliffs(g, stone, side);
    bank(g, side * 9.23, -62.3, 1.93);
    for (let i = 0; i < 22; i++) {
      const z = -62.49 - i * 0.44;
      const x = side * (9.18 - 0.7 * Math.cos(i * 0.36) - g.r() * 0.92);
      bank(g, x, z, 1.07 + g.r() * 1.2);
    }
  }
  maple(g);
  for (let i = -18; i <= 18; i++) {
    const x = i * 0.51;
    bank(g, x, -61.8 - g.r() * 0.37 - (x / 7) ** 4, 0.53 + g.r() * (0.44 + 0.085 * Math.abs(x)));
  }
  for (const side of [-1, 1]) {
    g.block(side * 9.43, -68, 3.04, 6.6, 0, 16);
    for (let i = 0; i < 5; i++) {
      const top = 7.14 + g.r() * 1.8 + (side === 1 ? 1.64 : 0.83) * i;
      shelf(g, stone, side * (9.54 + g.r() * 0.39), top, -65.35 - i * 1.36, 2.39, top - 3, 3.05);
    }
  }
  spring(g, stone);
}

// From the high trail above the source, these shorter columns hide
// the back of the escarpment and the start of the animated sheets.
function spring(g, stone) {
  for (let i = -6; i <= 6; i++) {
    const x = i * 1.53,
      top = 26.61 + g.r() * 1.77;
    shelf(g, stone, x, top, -80.24 - g.r() * 0.62, 3.47, 16, 3.87);
    shelf(g, stone, x, 18 + g.r() * 6, -82.25 - g.r(), 3.77, 13, 4.07);
  }
}

// Water streaks and lichen run down the flutes of the column.
function mineral(c, random) {
  c.fillStyle = "#d9dce0";
  c.fillRect(0, 0, 256, 512);
  for (let i = 0; i < 1500; i++) {
    const x = random() * 256,
      y = random() * 650 - 135;
    c.fillStyle = ["#ebdfb837", "#2236393a", "#32413f22", "#c2ddc939"][i % 4];
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + random() * 7, y + 15);
    c.lineTo(x, y + random() * 142);
    c.fill();
  }
  for (let i = 0; i < 1220; i++) {
    const x = random() * 256,
      y = random() ** 2.4 * 142;
    c.fillStyle = ["#95a9438c", "#6a9d3598", "#2d702d9e", "#dddc6689"][i % 4];
    c.beginPath();
    c.ellipse(x, y, random() * 4, random() * 7, random() - 0.5, 0, 7);
    c.fill();
  }
}
// One old maple bends towards the light from the western face.
function maple(g) {
  const bark = 0x523a32;
  const root = new T.Vector3(-7.73, 10.13, -74.7),
    elbow = new T.Vector3(-6.76, 11.44, -71.72);
  g.branch(root, elbow, 0.54, bark);
  for (let i = 0; i < 6; i++) {
    const end = new T.Vector3(-8.45 + i * 0.71, 12.76 + Math.sin(i * 0.76) * 1.4, -71.7 + g.r() * 1.4);
    const knot = end.clone().lerp(elbow, 0.4);
    knot.y -= 0.54;
    g.branch(elbow, knot, 0.26, bark);
    g.branch(knot, end, 0.19, bark);
    for (let j = 0; j < 14; j++) {
      const a = j * 2.4,
        r = 1.22 * g.r();
      g.red(
        end.x + Math.cos(a) * r,
        end.y + g.r() - 0.44,
        end.z + Math.sin(a) * r,
        1.86 + g.r(),
        1.6,
        1,
        0xfff5e6,
        a,
        g.r() * 1.3,
      );
    }
  }
}
