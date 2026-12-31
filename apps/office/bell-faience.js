import * as T from "./graphics.js";
import { tau, pi, sides } from "./voyage-port-kit.js";

// Enamel sketches for the dial, lintels, fanlights and little ex-votos.
const navy = "#122e54",
  teal = "#126273",
  gold = "#f8ba54",
  white = "#fff1c7",
  mint = "#8ce2cb",
  red = "#f15d47";
function oval(c, x, y, w, h, color, angle = 0) {
  c.beginPath();
  c.ellipse(x, y, w, h, angle, 0, tau);
  c.fillStyle = color;
  c.fill();
}
function path(c, color, data) {
  c.fillStyle = color;
  c.fill(new Path2D(data));
}
function repeat(c, count, fn) {
  c.save();
  for (let i = 0; i < count; i++) {
    fn(i);
    c.rotate(tau / count);
  }
  c.restore();
}
function flower(c, x, y, r, petal) {
  c.save();
  c.translate(x, y);
  c.scale(r / 32, r / 32);
  repeat(c, 6, () => oval(c, 0, -16, 8, 15, petal));
  oval(c, 0, 0, 8, 8, gold);
  c.restore();
}
function star(c, x, y, r, color) {
  c.save();
  c.translate(x, y);
  c.scale(r / 40, r / 40);
  path(c, color, "M0-40 Q4-5 26 0 Q4 5 0 40 Q-4 5 -26 0 Q-4-5 0-40");
  c.restore();
}
function field(c, color) {
  c.fillStyle = color;
  c.fillRect(-256, -256, 512, 512);
}
function dial(c) {
  for (const [r, col] of [
    [254, navy],
    [242, gold],
    [234, teal],
    [193, mint],
    [188, navy],
    [98, teal],
    [88, gold],
    [82, red],
  ])
    oval(c, 0, 0, r, r, col);
  repeat(c, 32, (i) => {
    oval(c, 0, -213, 5, 14, i % 4 ? mint : white);
    if (i % 2 === 0) star(c, 0, -156, i % 4 ? 18 : 24, gold);
  });
  repeat(c, 12, () => {
    path(c, gold, "M-8-92 Q-22-120 0-145 Q-2-114 12-93Z");
    oval(c, 0, -67, 9, 17, white);
  });
  for (const s of sides) {
    c.save();
    c.scale(s, 1);
    path(c, white, "M104-23 Q154-3 179-33 Q178 3 113 6 Q165 18 164 11 Q154 32 105 17Z");
    c.restore();
  }
  star(c, 0, 0, 86, white);
}
function flute(c) {
  field(c, teal);
  c.scale(1, 0.224);
  for (const s of sides) {
    c.save();
    c.scale(1, s);
    path(c, mint, "M0 285 Q235 448 61 625 Q-103 765 0 948 Q-158 744 24 594 Q177 440 0 285");
    for (let i = 0; i < 5; i++) {
      const a = i * 137 + 330;
      oval(c, (-1) ** i * 123, a, 36, 92, i % 2 ? white : mint, (-1) ** i * 0.62);
    }
    flower(c, 0, 156, 119, white);
    star(c, 0, 981, 108, gold);
    c.restore();
  }
}
function windowpane(c) {
  const gradient = c.createLinearGradient(0, -256, 0, 256);
  for (const [h, col] of [
    [0, navy],
    [0.33, teal],
    [0.73, "#8cc3c2"],
    [1, gold],
  ])
    gradient.addColorStop(h, col);
  field(c, gradient);
  path(c, "#ffefb239", "M-200 256 L10-256 H122 L-88 256Z M-52 256 L157-256 H188 L-20 256Z");
  path(c, "#114569a9", "M-256 78 Q-144-80 -7 77 Q152 147 256-26V256H-256");
  path(c, "#fbd6974e", "M-256 156 Q-91 121 75 204 L256 136 V256 H-256");
}
function garden(c) {
  field(c, "#ffdea2");
  for (const sign of sides) {
    c.save();
    c.scale(sign, 1);
    path(c, teal, "M0 234 Q-220 91 -46-37 Q109-133 -80-218 Q133-134 -9-26 Q-159 78 0 234");
    oval(c, -138, 146, 24, 65, teal, -0.81);
    oval(c, -126, -39, 22, 71, teal, 0.92);
    flower(c, -126, -132, 84, red);
    flower(c, -160, 47, 52, navy);
    c.restore();
  }
  flower(c, 0, 55, 64, red);
  star(c, 0, -125, 55, gold);
}
function fanlight(c) {
  c.beginPath();
  c.arc(0, 0, 248, pi, 2 * pi);
  c.clip();
  field(c, navy);
  for (let i = -4; i <= 4; i++) {
    c.save();
    c.rotate((i * pi) / 9);
    oval(c, 0, -133, 19, 70, i % 2 ? mint : gold);
    star(c, 0, -223, 22, white);
    c.restore();
  }
}
function sign(c, title, base) {
  field(c, base);
  c.strokeStyle = gold;
  c.lineWidth = 7;
  c.strokeRect(-245, -232, 490, 464);
  c.scale(1, 4);
  c.fillStyle = white;
  c.textAlign = "center";
  c.font = "bold 48px Georgia,serif";
  c.fillText(title, 0, 16, 385);
  for (const s of sides) star(c, 213 * s, 0, 24, gold);
}
// Three back streets, three postcard views of the actual ports.
function postcard(c, scene) {
  field(c, "#ffdaa2");
  oval(c, 90, -112, 77, 77, red);
  for (let i = 0; i < 3; i++) {
    c.beginPath();
    c.moveTo(-256, 256);
    for (let x = -256; x <= 256; x += 4)
      c.lineTo(x, i * 51 + 36 * Math.sin(x * 0.02 + i) + 14 * Math.cos(x * 0.047 - i));
    c.lineTo(256, 256);
    c.fillStyle = [mint, teal, navy][i];
    c.fill();
  }
  path(c, navy, scene);
  for (let j = 0; j < 14; j++) oval(c, ((j * 197) % 410) - 200, 127 + ((j * 73) % 105), 23, 2, j % 3 ? mint : white);
  for (const s of sides) flower(c, s * 202, -204, 30, teal);
}
const designs = {
  dial,
  flute,
  pane: windowpane,
  fanlight,
  garden,
  luthier: (c) => sign(c, "Luthier", navy),
  pastry: (c) => sign(c, "Pasticceria", "#9c3432"),
  spire: (c) =>
    postcard(
      c,
      "M-198 139L-124-46H-63L24 137 M-123-46V-85H-146L-119-104V-134H-139L-109-155L-92-199L-76-155L-46-134H-66V-104L-38-85H-59V-46Z",
    ),
  cutter: (c) => postcard(c, "M-204 42H119L81 120H-174Z M-74 32L-70-218L53 24Z M-79-162L-90 23H-177Z"),
  moon: (c) =>
    postcard(
      c,
      "M-119-139A89 89 0 1 0 31-62 A79 79 0 0 1-119-139 M-71-145L-55-112L-24-99L-55-90L-71-53L-84-90L-115-99L-84-112Z",
    ),
  gate: (c) =>
    postcard(
      c,
      "M-185-137Q-36-106 96-137L79-107Q-26-81-167-107Z M-141-102H-112L-117 101H-148Z M19-102H48L55 101H25Z M-170-68H80V-53H-170Z",
    ),
  glass: (c) =>
    postcard(
      c,
      "M-158 121L-113-92H-69L-27 121Z M-94-91L-204-149L-179-176L-86-94L-30-211L-3-188L-87-84L38-48L14-16L-92-83L-175 16L-203-4Z",
    ),
};

// One mipmapped sheet and one draw for all of the painted stone and glass.
export function faience() {
  const names = Object.keys(designs),
    canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 1536;
  const c = canvas.getContext("2d");
  const pieces = [];
  function print(x, y, z, w, h, name, yaw) {
    const i = names.indexOf(name),
      u = i % 4,
      v = Math.floor(i / 4);
    const quad = new T.PlaneGeometry(w, h);
    quad.rotateY(yaw);
    quad.translate(x, y, z);
    const uv = quad.attributes.uv;
    for (let j = 0; j < 4; j++)
      uv.setXY(j, (u + 0.012 + uv.getX(j) * 0.976) / 4, 1 - (v + 0.988 - uv.getY(j) * 0.976) / 3);
    pieces.push(quad);
  }
  function mount(group) {
    for (const [i, name] of names.entries()) {
      c.save();
      c.translate((i % 4) * 512 + 256, Math.floor(i / 4) * 512 + 256);
      c.beginPath();
      c.rect(-256, -256, 512, 512);
      c.clip();
      designs[name](c);
      c.restore();
    }
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = 4;
    const material = new T.MeshLambertMaterial({ map, alphaTest: 0.45, emissiveMap: map, emissive: 0x6b5344 });
    const inlay = new T.Mesh(T.mergeGeometries(pieces), material);
    inlay.receiveShadow = true;
    group.add(inlay);
    return material;
  }
  return { print, mount };
}
