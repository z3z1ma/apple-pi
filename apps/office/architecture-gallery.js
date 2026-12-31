import * as T from "./graphics.js";
import { beam, box, materials, mesh, paint, pane, place } from "./architecture-kit.js";

const ink = 0x193946,
  teal = 0x24706e,
  gold = 0xf4ad48,
  chalk = 0xffeed4,
  clay = 0xcc482c,
  oak = 0xd48847,
  cedar = 0x974927;
const signs = [-1, 1],
  span = 10.36,
  reach = 8.34;

// Sweep the section of a lifted sheet of paper. Every fascia, glazing
// head, rafter and roof light shares this profile, including the soffit.
function height(x) {
  return 4.88 + x * x * (0.028 + 0.000045 * x * x);
}
function sweep(g, c, left, right, a, b) {
  const n = Math.ceil((right - left) * 2);
  const geo = new T.PlaneGeometry(1, 1, n, 1);
  const p = geo.attributes.position;
  for (let i = 0; i <= n; i++) {
    const x = left + ((right - left) * i) / n;
    p.setXYZ(i, x, height(x) + a[0], a[1]);
    p.setXYZ(i + n + 1, x, height(x) + b[0], b[1]);
  }
  geo.computeVertexNormals();
  mesh(g, geo, c, 0, 0, 0);
}
function skin(g, left, right, near, far) {
  sweep(g, chalk, left, right, [0.39, near], [0.39, far]);
  sweep(g, oak, left, right, [0, far], [0, near]);
}
function lip(g, z) {
  const step = Math.sign(z);
  sweep(g, ink, -span, span, [0.43, z], [-0.06, z]);
  sweep(g, chalk, -span, span, [0.38, z + 0.025 * step], [0.068, z + 0.025 * step]);
  sweep(g, gold, -span, span, [0.055, z + 0.036 * step], [0.008, z + 0.036 * step]);
}
function rib(g, z) {
  for (const s of signs) {
    const edge = z + s * 0.085;
    sweep(g, cedar, -span, span, [0.01, edge], [-0.19, edge]);
  }
  sweep(g, oak, -span, span, [-0.19, z - 0.085], [-0.19, z + 0.085]);
  sweep(g, materials().glow, -8.85, 8.85, [-0.202, z + 0.028], [-0.202, z - 0.028]);
}
function lantern(g) {
  sweep(g, materials().glass, -2.6, 2.6, [0.31, -5.6], [0.31, 5.6]);
  for (const s of signs) {
    skin(g, -2.6, 2.6, Math.min(s * reach, s * 5.6), Math.max(s * reach, s * 5.6));
    sweep(g, ink, -2.6, 2.6, [0.445, s * 5.6], [0, s * 5.6]);
    box(g, ink, s * 2.6, height(2.6) + 0.21, 0, 0.17, 0.47, 11.25);
    box(g, gold, s * 2.6, height(2.6) + 0.46, 0, 0.09, 0.041, 11.25);
  }
  for (let i = -4; i <= 4; i++) {
    const z = i * 1.4;
    sweep(g, ink, -2.6, 2.6, [0.37, z - 0.042], [0.37, z + 0.042]);
    sweep(g, ink, -2.6, 2.6, [0.37, z], [0.235, z]);
  }
  for (const x of [-1.3, 0, 1.3]) box(g, ink, x, height(x) + 0.31, 0, 0.061, 0.105, 11.2);
}
function butterfly(g) {
  lantern(g);
  for (const s of signs) {
    skin(g, Math.min(s * 2.6, s * span), Math.max(s * 2.6, s * span), -reach, reach);
    lip(g, s * reach);
    box(g, ink, s * span, height(span) + 0.19, 0, 0.07, 0.48, 2 * reach);
    box(g, chalk, s * (span + 0.034), height(span) + 0.22, 0, 0.011, 0.312, 2 * reach);
    for (let i = 0; i < 24; i++) {
      const x = s * (2.71 + i * 0.32);
      box(g, cedar, x, height(x) - 0.022, 0, 0.055, 0.084, 16.64);
      if (i % 3 === 1) box(g, 0xa8beb8, x, height(x) + 0.398, 0, 0.046, 0.052, 16.68);
    }
    for (const x of [3.5, 6.8, 9]) box(g, ink, s * x, height(x) - 0.065, 0, 0.143, 0.19, 16.65);
  }
  for (let i = -3; i <= 3; i++) rib(g, i * 2.71);
}

// A deep transom carries the sliding doors. Keep the fixed lights behind
// the path of the moving leaves, including the intercom jambs.
function curtain(g, spanX, w) {
  pane(g, 0, 3.65, 0, 2 * spanX, 1.38);
  box(g, ink, 0, 3.003, 0, spanX * 2, 0.129, 0.178);
  box(g, chalk, 0, 4.319, 0, spanX * 2, 0.244, 0.31);
  box(g, teal, 0, 4.159, 0, spanX * 2, 0.072, 0.246);
  for (const s of signs) {
    const x = (s * (spanX + w)) / 2;
    pane(g, x, 1.586, 0, spanX - w, 2.8);
    box(g, ink, x, 0.11, 0, spanX - w, 0.22, 0.182);
    box(g, gold, x, 0.232, 0, spanX - w, 0.031, 0.185);
    box(g, chalk, s * (w + 0.129), 2.1, -0.025, 0.258, 4.2, 0.234);
    for (let i = 1; i <= 4; i++) {
      const u = s * (w + ((spanX - w) * i) / 4);
      box(g, ink, u, 2.19, 0, 0.079, 4.31, 0.157);
    }
  }
}
function crown(g) {
  const geo = new T.PlaneGeometry(18, 1, 36);
  const p = geo.attributes.position;
  for (let i = 0; i <= 36; i++) {
    const x = i * 0.5 - 9;
    p.setY(i, height(x));
    p.setY(i + 37, 4.4);
  }
  mesh(g, geo, materials().glass, 0, 0, 0);
  for (let i = -6; i <= 6; i++) {
    const x = i * 1.5,
      h = height(x) - 4.4;
    box(g, ink, x, 4.4 + h / 2, 0, 0.064, h, 0.136);
  }
  sweep(g, ink, -9, 9, [0, 0.067], [-0.16, 0.067]);
  for (const s of signs) {
    const root = [s * 6, 4.38, 0];
    for (const x of [3, 4.5, 7.5, 9]) beam(g, oak, root, [s * x, height(x) - 0.045, 0], 0.119);
  }
}
function wing(g) {
  const h = height(9) - 4.4;
  pane(g, 0, 4.4 + h / 2, 0, 14, h);
  for (let i = -6; i <= 6; i++) box(g, ink, (i * 7) / 6, 4.4 + h / 2, 0, 0.073, h, 0.153);
  for (const s of signs) {
    const x = s * 4.3;
    box(g, chalk, x, 2.202, 0, 0.34, 4.404, 0.355);
    for (const a of signs) {
      beam(g, oak, [x, 4.42, 0], [x + a * 2.64, height(9), 0], 0.163);
      beam(g, cedar, [x, 4.42, 0], [x + a * 0.986, height(9), 0], 0.095);
    }
    for (let j = -2; j <= 2; j++) box(g, oak, x + j * 0.132, 2.14, 0.175, 0.062, 4.18, 0.064);
  }
  box(g, chalk, 0, height(9) - 0.149, 0, 14.19, 0.17, 0.26);
}
// The relief on the garden walk is cut in shallow layers. The hills are
// integral with the cladding and catch the low sun between the trees.
function inlet(g) {
  mesh(g, new T.CircleGeometry(0.894, 64), clay, -2.37, 2.17, 0.135);
  mesh(g, new T.RingGeometry(0.976, 1.015, 64), gold, -2.37, 2.17, 0.137);
  for (let j = 0; j < 5; j++) {
    const geo = new T.PlaneGeometry(13.6, 1, 96, 1),
      p = geo.attributes.position;
    for (let i = 0; i <= 96; i++) {
      const x = p.getX(i),
        t = x - j * 1.76;
      const y = 1.97 - j * 0.293 + (0.33 - j * 0.049) * (Math.sin(t * 0.73) + 0.63 * Math.cos(1.67 * t));
      p.setY(i, y);
      p.setY(i + 97, 0.368);
    }
    mesh(g, geo, [0xf0b15f, 0x87b7a5, 0x39958b, 0x195469, ink][j], 0, 0, 0.148 + j * 0.014);
  }
  for (let i = 0; i < 7; i++) {
    const x = 0.73 + i * 0.652,
      y = 2.89 - 0.46 * Math.sin(0.62 * i);
    for (const s of signs) beam(g, ink, [x, y, 0.159], [x + s * 0.154, y + 0.083, 0.159], 0.042);
  }
  for (let i = 0; i < 23; i++) {
    const x = ((i * 4.967) % 12) - 6,
      y = 0.456 + (i % 5) * 0.064;
    box(g, i % 4 ? teal : gold, x, y, 0.211, 0.192 + 0.09 * (i % 6), 0.024, 0.012);
  }
}
function screen(g, side) {
  // A comb of alternating cedar and glazed fins veils the spare backs
  // of the print stands while leaving the upper windows clear.
  for (let i = 0; i < 28; i++) {
    const x = side * (2.044 + i * 0.168),
      y = 1.586 + 0.27 * Math.sin(i * 0.41);
    box(g, ink, x, 1.589, -0.189, 0.122, 2.721, 0.068);
    box(g, i % 2 ? oak : cedar, x, 1.594, -0.138, 0.089, 2.712, 0.04);
    box(g, teal, x, y, -0.105, 0.102, 1.234, 0.027);
    box(g, gold, x, y + 0.645, -0.105, 0.102, 0.037, 0.028);
  }
}
function reverse(g) {
  inlet(g);
  box(g, chalk, 0, 1.709, 0, 18, 3.418, 0.241);
  box(g, teal, 0, 0.187, 0, 18, 0.374, 0.268);
  box(g, oak, 0, 3.419, 0, 18, 0.112, 0.304);
  pane(g, 0, 3.875, 0, 18, 0.934);
  for (let i = -6; i <= 6; i++) box(g, ink, i * 1.5, 3.888, 0, 0.07, 0.918, 0.14);
  box(g, chalk, 0, 4.326, 0, 18, 0.223, 0.29);
  for (const s of signs)
    for (let i = 0; i < 11; i++) box(g, oak, s * (8.66 - i * 0.184), 1.882, 0.154, 0.085, 2.972, 0.134);
}
function suspension(g) {
  for (const s of signs) {
    const x = 4.97 * s;
    box(g, ink, x, 4.511, 3.8, 3.08, 0.081, 0.079);
    for (const d of signs) {
      const u = x + d * 1.238,
        h = height(u) - 4.511;
      box(g, ink, u, 4.511 + h / 2, 3.8, 0.026, h, 0.026);
    }
  }
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const arm = place(g, 0, 0, 0, a);
    box(arm, gold, 0, 4.402, 1.917, 0.044, 0.03, 0.784);
    if (i % 2) beam(arm, ink, [0, 4.41, 2.289], [0, 5.267, 1.923], 0.025);
  }
}
// The court sees both impressions of the same block. The cut of each
// scale and the nest of concentric waves echo the suspended carp inside.
function disk(c, color, x, y, r) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, 2 * Math.PI);
  c.fill();
}
function waves(c, inkColor, water) {
  c.strokeStyle = inkColor;
  c.lineWidth = 3;
  for (let j = 0; j < 8; j++)
    for (let i = -1; i < 5; i++) {
      const x = 154 * i + (j % 2) * 77,
        y = 989 + j * 56 - 32 * Math.cos(i * 1.1);
      disk(c, water, x, y, 92);
      for (let k = 1; k <= 6; k++) {
        c.beginPath();
        c.arc(x, y, k * 15, Math.PI, 2 * Math.PI);
        c.stroke();
      }
    }
}
function koi(c, body, accent, light) {
  c.fillStyle = accent;
  c.fill(new Path2D("M326 769 C365 847 216 870 236 1043 Q314 958 368 926 Q417 944 498 945 Q402 895 386 777Z"));
  c.fill(new Path2D("M143 486 Q24 528 21 692 Q138 651 220 543Z M307 436 Q461 424 502 590 Q379 581 277 493Z"));
  const shape = new Path2D(
    "M305 297 C158 323 74 485 166 631 C196 687 302 706 333 836 L391 822 C385 644 312 635 318 518 C345 429 390 312 305 297Z",
  );
  c.fillStyle = body;
  c.fill(shape);
  c.save();
  c.clip(shape);
  disk(c, accent, 220, 342, 93);
  disk(c, accent, 297, 561, 77);
  disk(c, accent, 225, 713, 92);
  c.lineWidth = 4;
  c.strokeStyle = light;
  for (let j = 0; j < 13; j++)
    for (let i = 0; i < 7; i++) {
      c.beginPath();
      c.arc(105 + i * 46 + (j % 2) * 23, 463 + j * 28, 23, 0, Math.PI);
      c.stroke();
    }
  c.beginPath();
  c.moveTo(138, 401);
  c.quadraticCurveTo(211, 523, 368, 461);
  c.stroke();
  c.restore();
  for (const [x, y] of [
    [222, 362],
    [336, 403],
  ]) {
    disk(c, light, x, y, 21);
    disk(c, "#142d38", x, y, 13);
    disk(c, light, x + 4, y - 4, 4);
  }
}
function impression(c, dark) {
  c.save();
  c.translate(dark ? 1024 : 0, 0);
  if (dark) c.scale(-1, 1);
  c.beginPath();
  c.rect(0, 0, 512, 1280);
  c.clip();
  const paper = "#fff0cc",
    orange = "#f3542e",
    blue = "#123b50";
  const [field, sun, foam, water, body, accent] = dark
    ? [blue, paper, "#62afb5", "#175a6a", orange, "#ffae44"]
    : [paper, orange, "#f79d69", "#ba3724", blue, "#29888a"];
  c.fillStyle = field;
  c.fillRect(0, 0, 512, 1280);
  disk(c, sun, 279, 255, 178);
  for (let j = 0; j < 16; j++) {
    const x = 130 + Math.sin(j * 2.39) * 126;
    c.fillStyle = field;
    c.fillRect(x, 122 + j * 17, 157, 3 + (j % 4));
  }
  waves(c, foam, water);
  koi(c, body, accent, paper);
  for (let i = 0; i < 25000; i++) {
    c.fillStyle = i % 2 ? "#ffd5aa28" : "#28183421";
    c.fillRect(Math.random() * 512, Math.random() * 1280, 1 + Math.random() * 6, 1.5);
  }
  c.restore();
}
function prints() {
  const map = paint(1024, 1536, (c) => {
    impression(c, false);
    impression(c, true);
    c.fillStyle = "#11313a";
    c.fillRect(0, 1280, 1024, 256);
    c.fillStyle = "#ffefc9";
    c.font = "bold 137px Arial,sans-serif";
    c.letterSpacing = "19px";
    c.textAlign = "center";
    c.fillText("GALLERY", 605, 1455, 756);
    disk(c, "#ff5e33", 108, 1408, 62);
    c.strokeStyle = "#ffefc9";
    c.lineWidth = 6;
    for (let k = 0; k < 3; k++) {
      c.beginPath();
      c.moveTo(31, 1372 + k * 17);
      c.quadraticCurveTo(108, 1436 + k * 17, 185, 1372 + k * 17);
      c.stroke();
    }
  });
  return new T.MeshBasicMaterial({ map });
}
function leaf(g, art, x, y, z, w, h, index) {
  const geo = new T.PlaneGeometry(w, h),
    uv = geo.attributes.uv;
  const bounds = [
    [2, 2, 508, 1276],
    [514, 2, 508, 1276],
    [2, 1310, 1020, 196],
  ][index];
  for (let i = 0; i < 4; i++) {
    uv.setXY(i, (bounds[0] + uv.getX(i) * bounds[2]) / 1024, 1 - (bounds[1] + (1 - uv.getY(i)) * bounds[3]) / 1536);
  }
  mesh(g, geo, art, x, y, z);
}
function scroll(g, art, s) {
  const x = s * 7.516;
  box(g, ink, x, 3.069, 7.128, 2.27, 5.599, 0.154);
  box(g, chalk, x, 3.069, 7.045, 2.214, 5.536, 0.018);
  for (let i = -5; i <= 5; i++) box(g, oak, x + 0.183 * i, 3.069, 7.028, 0.049, 5.535, 0.033);
  leaf(g, art, x, 3.069, 7.212, 2.18, 5.45, s > 0 ? 1 : 0);
  for (const end of signs) {
    const y = 3.069 + end * 2.766;
    box(g, oak, x, y, 7.151, 2.49, 0.101, 0.161);
    for (const d of signs) box(g, gold, x + d * 1.186, y, 7.151, 0.072, 0.108, 0.174);
  }
  box(g, ink, x, 5.94, 7.228, 2.48, 0.096, 0.47);
  box(g, materials().glow, x, 5.884, 7.402, 2.26, 0.024, 0.076);
}
function entrances(g, art) {
  box(g, ink, 0, 3.597, 8.04, 6.19, 0.156, 2.104);
  box(g, teal, 0, 3.692, 8.04, 6.2, 0.039, 2.108);
  box(g, clay, 0, 3.494, 8.032, 6.181, 0.074, 2.092);
  for (let j = -10; j <= 10; j++) box(g, oak, j * 0.292, 3.427, 8.03, 0.062, 0.071, 2.014);
  box(g, ink, 0, 3.354, 9.07, 4.917, 0.926, 0.204);
  leaf(g, art, 0, 3.354, 9.179, 4.798, 0.915, 2);
  for (const s of signs) {
    box(g, materials().glow, s * 1.606, 3.398, 8.027, 0.096, 0.081, 1.694);
    beam(g, teal, [s * 2.769, 4.39, 7.116], [s * 2.769, 3.673, 8.972], 0.067);
    const door = place(g, s * 9, 0, 0, (s * Math.PI) / 2);
    box(door, ink, 0, 3.064, 0.206, 2.169, 0.417, 0.146);
    box(door, clay, 0, 3.259, 0.19, 2.408, 0.033, 0.221);
    leaf(door, art, 0, 3.064, 0.287, 2.086, 0.392, 2);
    scroll(g, art, s);
  }
}
export function museum(g, roof) {
  entrances(g, prints());
  curtain(place(g, 0, 0, 7), 9, 2);
  reverse(place(g, 0, 0, -7, Math.PI));
  for (const s of signs) {
    const yaw = (s * Math.PI) / 2;
    const wall = place(g, s * 9, 0, 0, yaw);
    curtain(wall, 7, 1.6);
    screen(wall, s);
    wing(place(roof, s * 9, 0, 0, yaw));
    crown(place(roof, 0, 0, 7 * s, s === 1 ? 0 : Math.PI));
    for (const z of signs) box(g, chalk, s * 9, 2.21, z * 7, 0.339, 4.42, 0.339);
  }
  butterfly(roof);
  suspension(roof);
}
