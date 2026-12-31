import * as T from "./graphics.js";
import { brass, canvas, walnut } from "./library-craft.js";

const seasons = [
  // zenith, horizon, sun, four ridges, lake, near needles and foliage
  [
    "Spring",
    "#799eab",
    "#ffe0af",
    "#fff9d3",
    "#dfae91",
    "#bd8e7e",
    "#756570",
    "#3f5159",
    "#6b9393",
    "#393e49",
    "#db7973",
    "#ffbca4",
  ],
  [
    "Summer",
    "#478a99",
    "#ffedbc",
    "#fffcce",
    "#a4baa5",
    "#799695",
    "#526e70",
    "#26494e",
    "#4e9390",
    "#1d3941",
    "#63985c",
    "#c6cf6d",
  ],
  [
    "Autumn",
    "#b05543",
    "#ffc16a",
    "#ffebae",
    "#df8556",
    "#b44934",
    "#7a4450",
    "#492e41",
    "#854250",
    "#322137",
    "#cf3923",
    "#ff8d38",
  ],
  [
    "Winter",
    "#182342",
    "#98b0cd",
    "#fff0cb",
    "#95a5c2",
    "#6980a3",
    "#475979",
    "#293556",
    "#45617b",
    "#141e3f",
    "#608193",
    "#ecf5ff",
  ],
];
function fade(c, y, h, a, b) {
  const g = c.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, a);
  g.addColorStop(1, b);
  c.fillStyle = g;
  c.fillRect(0, y, 1024, h);
}
function ellipse(c, color, x, y, w, h, angle = 0) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y, w, h, angle, 0, Math.PI * 2);
  c.fill();
}
function ridge(c, p, random, n) {
  const direction = n % 2 === 0 ? 1 : -1;
  c.beginPath();
  c.moveTo(0, 700);
  let rough = 0;
  for (let x = 0; x <= 1024; x += 2) {
    const t = x / 1024;
    const base = 390 + 84 * n + direction * (t - 0.5) * 330 + 18 * Math.sin(t * 21 + 6 * n) + 28 * Math.cos(t * 11 + n);
    rough = rough * 0.96 + (random() - 0.5) * 6;
    c.lineTo(x, base + rough - random() ** 3 * (4 + n * 6));
  }
  c.lineTo(1024, 700);
  c.closePath();
  c.fillStyle = p[n + 4];
  c.fill();
}
function branch(c, p, r, x, y, len, angle, depth) {
  const xx = x + Math.cos(angle) * len,
    yy = y + Math.sin(angle) * len;
  c.lineCap = "round";
  c.lineWidth = 1.5 + depth ** 2;
  c.strokeStyle = p[9];
  c.beginPath();
  c.moveTo(x, y);
  c.quadraticCurveTo(x + (xx - x) * 0.25, y + (yy - y) * 0.55, xx, yy);
  c.stroke();
  if (depth > 0) {
    branch(c, p, r, xx, yy, len * (0.64 + r() * 0.25), angle - 0.1 - r() * 0.58, depth - 1);
    branch(c, p, r, xx, yy, len * (0.56 + r() * 0.22), angle + 0.2 + r() * 0.42, depth - 1);
    return;
  }
  for (let i = 0; i < 38; i++) {
    const u = (r() - 0.5) * 82,
      v = (r() - 0.5) * 46;
    ellipse(c, p[v > -3 ? 10 : 11], xx + u, yy + v, 2 + r() * 13, 2 + r() * 5, u * 0.01 + r());
  }
}
function sail(c, p) {
  c.fillStyle = p[9];
  c.beginPath();
  c.moveTo(452, 751);
  c.lineTo(552, 751);
  c.lineTo(533, 762);
  c.lineTo(464, 762);
  c.fill();
  c.fillRect(498, 662, 3, 93);
  c.fillStyle = p[3];
  c.beginPath();
  c.moveTo(495, 665);
  c.quadraticCurveTo(455, 711, 466, 744);
  c.lineTo(494, 744);
  c.fill();
  c.beginPath();
  c.moveTo(505, 687);
  c.lineTo(538, 744);
  c.lineTo(505, 744);
  c.fill();
  for (let i = 0; i < 4; i++) ellipse(c, p[9], 501, 768 + 5 * i, 32 - i * 8, 1.5);
}
function sky(c, p, r) {
  fade(c, 0, 610, p[1], p[2]);
  ellipse(c, p[3], 605, 311, 114, 114);
  for (let i = 0; i < 75; i++) ellipse(c, "#fff3c633", r() * 1024, 150 + r() * 390, r() ** 3 * 200, 1 + r() * 5);
  for (let i = 0; i < 7; i++) {
    const x = 430 + i * 29,
      y = 206 + 17 * Math.cos(i) + i * 4;
    c.beginPath();
    c.moveTo(x - 13, y);
    c.quadraticCurveTo(x, y, x + 1, y + 9);
    c.quadraticCurveTo(x + 5, y, x + 18, y - 4);
    c.lineTo(x, y + 5);
    c.fillStyle = p[9];
    c.fill();
  }
}
function landscape({ ctx: c, texture }, p) {
  let seed = 2026;
  const r = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  sky(c, p, r);
  for (let n = 0; n < 4; n++) ridge(c, p, r, n);
  fade(c, 610, 414, p[2], p[8]);
  for (let i = 0; i < 770; i++) {
    const y = 610 + r() * 414;
    ellipse(c, r() < 0.55 ? p[7] + "33" : p[3] + "88", 1024 * r(), y, 3 + r() ** 3 * 80, 1 + r());
    ellipse(c, p[3] + "44", 605 + (r() - 0.5) * (y - 533) * 0.65, y, 2 + r() * 22, 1.7);
  }
  sail(c, p);
  branch(c, p, r, 1050, 730, 220, -2, 5);
  branch(c, p, r, -20, 627, 131, -1.24, 5);
  branch(c, p, r, -10, 834, 163, -0.24, 4);
  branch(c, p, r, 1062, 920, 179, -2.81, 5);
  // Uneven flecks of fibre break up the solid ink of the near hills.
  for (let i = 0; i < 22000; i++) {
    c.fillStyle = r() < 0.5 ? "#1e0e2021" : "#fff5dc28";
    c.fillRect(r() * 1024, r() * 1024, 1 + r() * 3, 1 + r() * 1.5);
  }
  texture.needsUpdate = true;
}
export function moon(kit, f) {
  const art = canvas(1024, 1024);
  let index = 0;
  landscape(art, seasons[index]);
  f.box(0x41473e, 0, 2, -0.12, 3.4, 4, 0.16);
  for (let i = -14; i <= 14; i++) f.box(walnut, 0.115 * i, 2, -0.01, 0.086, 4, 0.082);
  for (const [r, z, tint] of [
    [1.61, 0.11, walnut],
    [1.556, 0.146, brass],
  ]) {
    const ring = new T.Mesh(new T.TorusGeometry(r, 0.051, 8, 80), new T.MeshLambertMaterial({ color: tint }));
    f.place(ring, 0, 2.205, z);
  }
  f.place(new T.Mesh(new T.CircleGeometry(1.548, 96), art.material), 0, 2.205, 0.16);
  f.block(0, 0, 3.4, 0.37, 4);
  f.action("moon", () => `Turn the print to ${seasons[(index + 1) % 4][0]}`, "print", 0, 2.14, 0.21, 2.45, 2.4, 0.1, {
    frontOnly: true,
    run() {
      index = (index + 1) % 4;
      landscape(art, seasons[index]);
      kit.sound("paper");
      return `Lake in ${seasons[index][0]} · ${index + 1} of 4`;
    },
  });
  return art.texture;
}
