import * as T from "./graphics.js";

const aluminium = 0xd5d9de,
  rim = 0xf4f7fc,
  graphite = 0x3e4650,
  porcelain = 0xfffcf5;
const pitch = 25,
  span = 15 * pitch;
const rows = [
  ["esc", "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12", "F13", "⏏"],
  [..."`1234567890-=".split(""), ["delete", 2]],
  [["tab", 1.5], ..."QWERTYUIOP[]".split(""), ["\\", 1.5]],
  [["caps lock", 1.75], ..."ASDFGHJKL;'".split(""), ["return", 2.25]],
  [["shift", 2.25], ..."ZXCVBNM,./".split(""), ["shift", 2.75]],
  ["fn", "ctrl", "alt", ["π", 1.25], [" ", 5.5], ["π", 1.25], "alt", "←", "↓", "→"],
];
function layout(key) {
  for (const [i, row] of rows.entries()) {
    let x = -span / 2;
    const z = i ? (i - 3) * pitch + 9 : -62;
    for (const cell of row) {
      const [letter, units] = Array.isArray(cell) ? cell : [cell, 1];
      const w = pitch * units;
      const half = "←↓→".includes(letter);
      key(letter, x + w / 2, z + (half ? 6 : 0), w - 3, half ? 9 : i ? 22 : 14);
      if (letter === "↓") key("↑", x + w / 2, z - 6, w - 3, 9);
      x += w;
    }
  }
}
// One print plate for the whole keyboard. Use the same coordinates to
// place the switches and sample their type, including both half arrows.
function print() {
  const c = document.createElement("canvas");
  c.width = 1600;
  c.height = 640;
  const p = c.getContext("2d");
  p.scale(4, 4);
  p.translate(200, 80);
  p.fillStyle = "#fffefa";
  p.fillRect(-200, -80, 400, 160);
  p.textAlign = "center";
  p.textBaseline = "middle";
  p.fillStyle = "#525865";
  const lower = "`1234567890-=[]\\;',./";
  const upper = '~!@#$%^&*()_+{}|:"<>?';
  layout((letter, x, z, w, h) => {
    const shifted = lower.indexOf(letter);
    if (shifted >= 0) {
      p.font = "500 6px system-ui";
      p.fillText(upper[shifted], x, z - 4);
      p.fillText(letter, x, z + 4);
      return;
    }
    const small = h < 16 || letter.length > 1;
    p.font = `${small ? 500 : 400} ${small ? 5 : 8}px system-ui`;
    p.fillText(letter, x, z + 0.3, w - 4);
  });
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return new T.MeshPhongMaterial({ map, specular: 0x23232a, shininess: 29 });
}
function keyboard(parent, { mesh, box, rod }, outline, mill) {
  const g = new T.Group();
  parent.add(g);
  g.position.set(0, 752, 276);
  g.rotation.x = 0.052;
  const slab = mill(outline(392, 160, 9), 8, 1.5).rotateX(-Math.PI / 2);
  mesh(g, aluminium, slab, 0, 0, 0);
  rod(g, aluminium, [-197, -1, -80], [197, -1, -80], 11);
  for (const side of [-1, 1]) {
    rod(g, graphite, [side * 196, -1, -80], [side * 198, -1, -80], 9);
    rod(g, rim, [side * 197, -1, -80], [side * 199, -1, -80], 8.2);
  }
  box(g, graphite, -199, -1, -80, 1, 1.6, 11);
  const type = print();
  layout((letter, x, z, w, d) => {
    box(g, 0x87919c, x, 4, z, w + 1, 1, d + 1);
    const cap = mill(outline(w - 2, d - 2, 2), 6, 0.8, 1).rotateX(-Math.PI / 2);
    const { position, uv } = cap.attributes;
    for (let i = 0; i < position.count; i++)
      uv.setXY(i, 0.5 + (x + position.getX(i)) / 400, 0.5 - (z + position.getZ(i)) / 160);
    const m = new T.Mesh(cap, type);
    m.position.set(x, 7, z);
    g.add(m);
    if (letter === "F" || letter === "J") box(g, aluminium, x, 10.3, z + 7, 6, 0.6, 1);
  });
  box(g, 0x86c25c, -181, 10.3, 2, 3, 1, 1.8);
}

// Superelliptic cross sections with a fuller palm end and a low nose.
// The undercut along the belt separates the polycarbonate from its shoe.
function mouseShell(levels) {
  const geo = new T.BufferGeometry(),
    vertices = [],
    uv = [],
    index = [];
  const n = 32;
  const bend = (x) => Math.sign(x) * Math.abs(x) ** 0.8;
  for (const [j, [height, width, depth, offset]] of levels.entries()) {
    for (let i = 0; i < n; i++) {
      const a = (i * 2 * Math.PI) / n,
        z = bend(Math.sin(a));
      vertices.push(width * bend(Math.cos(a)) * (1 + 0.07 * z), height, depth * z + offset);
      uv.push(i / n, j / levels.length);
      const v = j * n + i,
        next = j * n + ((i + 1) % n);
      if (j) index.push(v - n, v, next, next, next - n, v - n);
    }
  }
  geo.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}
function mouse(parent, { mesh, box, oval, drum }) {
  const g = new T.Group();
  parent.add(g);
  g.position.set(301, 744, 265);
  g.rotation.y = -0.13;
  mesh(
    g,
    0x79808a,
    mouseShell([
      [0, 33, 53, 0],
      [3, 36, 57, 0],
      [7, 37, 58, 0],
      [10, 37, 58, 0],
    ]),
    0,
    0,
    0,
  );
  mesh(
    g,
    aluminium,
    mouseShell([
      [5, 36, 57, 0],
      [8, 38, 59, 0],
      [12, 38, 59, 0],
      [14, 36, 58, 0],
    ]),
    0,
    0,
    0,
  );
  mesh(
    g,
    porcelain,
    mouseShell([
      [12, 36, 57, 0],
      [14, 38, 59, 0],
      [19, 37, 57, 0],
      [26, 34, 52, 2],
      [32, 29, 43, 4],
      [37, 21, 31, 6],
      [40, 12, 20, 7],
      [41, 0, 0, 7],
    ]),
    0,
    0,
    0,
  );
  for (const side of [-1, 1]) {
    oval(g, 0x92979d, side * 37, 13, 1, 2.2, 6, 20);
    oval(g, rim, side * 38, 13, 1, 2.4, 5, 17);
  }
  drum(g, graphite, 0, 37, -23, 6, 2).rotation.x = -0.25;
  oval(g, 0xc8cbd0, 0, 38, -23, 4.8, 4.8, 4.8);
  box(g, aluminium, 0, 39, 26, 8, 0.7, 1.5).rotation.x = 0.16;
}
export function peripherals(g, t, outline, mill) {
  keyboard(g, t, outline, mill);
  mouse(g, t);
}
