import * as T from "./graphics.js";
import { paint, materials, place, mesh, box, pane, beam } from "./architecture-kit.js";

const sides = [-1, 1],
  pi = Math.PI;
const ink = 0x242938,
  tile = 0x374964,
  seam = 0x596988,
  red = 0xb43e26,
  wine = 0x6a2523,
  wood = 0x854126,
  cedar = 0xd6864b,
  gilt = 0xf9bc58,
  paper = 0xffe6b8;

// One grid sampler for the tile skin, fascia, standing seams and soffit.
// Hidden backs of the ribs are left open against the skin.
function surface(g, color, across, rows, point) {
  const geo = new T.PlaneGeometry(1, 1, across, rows);
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= across; i++)
      geo.attributes.position.setXYZ(j * (across + 1) + i, ...point(i / across, j / rows));
  }
  geo.computeVertexNormals();
  mesh(g, geo, color, 0, 0, 0);
}
function rafters(g, point, count) {
  for (let i = 0; i < count; i++) {
    const f = i / count;
    if (i === 0) {
      for (let j = 0; j < 6; j++) beam(g, ink, point(f, j / 6, 0.02), point(f, (j + 1) / 6, 0.02), 0.144, 0.142);
    } else {
      surface(g, seam, 2, 6, (u, t) => point(f, t, 0.074 - 0.17 * Math.abs(u - 0.5), 0, (u - 0.5) * 0.096));
    }
    if (i % 2) continue;
    surface(g, wood, 3, 6, (u, t) => point(f, t, u === 0 || u === 1 ? -0.209 : -0.318, 0, u < 0.5 ? -0.067 : 0.067));
    box(g, paper, ...point(f, 0, -0.27, 0.017), 0.12, 0.109, 0.048);
  }
}
// Both skirts share a section. The hips lift towards the corners, but
// flatten at the lantern so its sill stays horizontal.
function skirt(g, upper, end) {
  const [run, height, rise, sweep] = upper ? [4.42, 7.93, 1.93, 0.82] : [5.42, 4.68, 1.56, 1.12],
    span = (upper ? 6.42 : 10.42) - (end ? 2 : 0),
    depth = (upper ? 4.42 : 8.42) + (end ? 2 : 0),
    count = 2 * Math.round(span);
  function point(f, t, dy = 0, dz = 0, dx = 0) {
    const u = 2 * f - 1,
      lift = u ** 6 * (1 - t) ** 3 * sweep;
    return [u * (span - run * t) + dx, height + lift + rise * t ** 2 + dy, depth - run * t + dz];
  }
  surface(g, tile, count, 6, point);
  surface(g, cedar, count, 6, (f, t) => point(f, t, -0.23));
  surface(g, ink, count, 1, (f, v) => point(f, 0, 0.04 - v * 0.34));
  surface(g, gilt, count, 1, (f, v) => point(f, 0, -0.19 - v * 0.049, 0.009));
  surface(g, red, count, 1, (f, v) => point(f, 0.033, -0.21 - v * 0.18));
  // Close the scalloped reveal where each curved eave crosses a level wall.
  surface(g, wine, count, 1, (f, v) => {
    const p = point(f, 1.42 / run, -0.177);
    if (v === 1) p[1] = height - 0.288;
    return p;
  });
  rafters(g, point, count);
}

// Light passing through the silk reads from both the square and the hall.
function flight(c) {
  const sky = c.createLinearGradient(0, 0, 0, 320);
  sky.addColorStop(0, "#c34422");
  sky.addColorStop(0.54, "#ffaa50");
  sky.addColorStop(1, "#ffe197");
  c.fillStyle = sky;
  c.fillRect(0, 0, 1600, 320);
  c.fillStyle = "#fff8bf";
  c.beginPath();
  c.arc(800, 175, 134, 0, 2 * pi);
  c.fill();
  for (let i = 0; i < 150; i++) {
    c.fillStyle = "#ffefac50";
    c.fillRect((i * 403) % 1600, (i * 47) % 320, 26 + i, 3);
  }
  for (let i = 0; i < 3; i++) {
    c.fillStyle = ["#cb683b", "#973e34", "#512632"][i];
    c.beginPath();
    c.moveTo(0, 320);
    for (let x = 0; x <= 1600; x += 8)
      c.lineTo(x, 234 + i * 30 + 22 * Math.sin(x / 117 + i * 2) + 9 * Math.cos(x / 38 + i) + 5 * Math.sin(x / 13));
    c.lineTo(1600, 320);
    c.fill();
  }
  for (const [x, y, s] of [
    [204, 141, 1.32],
    [325, 113, 0.73],
    [463, 86, 0.98],
    [718, 176, 0.64],
    [807, 124, 1.45],
    [1080, 137, 0.93],
    [1209, 89, 1.15],
    [1397, 169, 0.72],
  ]) {
    c.save();
    c.translate(x, y);
    c.scale(s, s);
    c.fillStyle = "#382433";
    c.fill(new Path2D("M-78 -21 Q-38 -32 1 3 Q31 -25 74 -16 Q31 -10 0 21 Q-27 -11 -78 -21"));
    c.restore();
  }
}
function lantern(g, mural, span) {
  box(g, wine, 0, 6.174, 0, 2 * span + 0.26, 0.354, 0.29);
  mesh(g, new T.PlaneGeometry(2 * span, 1.68), mural, 0, 7.11, 0);
  for (const s of sides) {
    for (const y of [6.38, 7.77]) box(g, gilt, 0, y, 0.079 * s, span * 2, 0.035, 0.035);
  }
  for (let i = -span; i <= span; i++) {
    if (i === 0) continue;
    box(g, wood, i, 7.13, 0, 0.127, 1.77, 0.172);
    for (const s of sides) box(g, ink, i + s * 0.13, 7.13, 0, 0.03, 1.73, 0.063);
  }
  box(g, red, 0, 7.81, 0, 2 * span + 0.47, 0.23, 0.38);
}
function crown(g) {
  const mural = new T.MeshBasicMaterial({ map: paint(1600, 320, flight), side: T.DoubleSide });
  for (let i = 0; i < 4; i++) {
    const face = place(g, 0, 0, 0, (i * pi) / 2),
      end = i % 2 === 1;
    skirt(face, false, end);
    skirt(face, true, end);
    lantern(place(face, 0, 0, end ? 5 : 3), mural, end ? 3 : 5);
  }
  box(g, wood, 0, 9.603, 0, 4.15, 0.235, 0.227);
  box(g, ink, 0, 9.92, 0, 4.69, 0.34, 0.39);
  box(g, gilt, 0, 10.038, 0, 4.79, 0.066, 0.414);
  for (const s of sides) {
    beam(g, ink, [s * 1.98, 9.89, 0], [s * 2.76, 10.31, 0], 0.25, 0.28);
    beam(g, gilt, [s * 2.67, 10.26, 0], [s * 2.83, 10.35, 0], 0.26, 0.292);
  }
}
// The clock, acoustic raft and glazed meeting-room screens are all
// suspended at the same datum under the open well of the lantern.
function well(g) {
  for (const s of sides) {
    box(g, cedar, s * 7, 4.49, 0, 4, 0.16, 13.96);
    box(g, cedar, 0, 4.49, s * 5, 10, 0.16, 4);
    box(g, wood, s * 5, 4.392, 0, 0.23, 0.26, 14);
    box(g, wood, 0, 4.395, s * 3, 17.99, 0.25, 0.238);
    box(g, materials().glow, s * 4.88, 4.35, 0, 0.029, 0.058, 5.95);
    box(g, materials().glow, 0, 4.35, s * 2.878, 9.8, 0.058, 0.028);
    for (let i = 1; i <= 9; i++) {
      const d = 0.4 * i;
      box(g, wood, s * (5 + d), 4.403, 0, 0.044, 0.065, 13.99);
      box(g, wood, 0, 4.403, s * (3 + d), 10, 0.065, 0.044);
    }
    for (let i = -3; i <= 3; i++) {
      box(g, wood, s * 7, 4.32, i * 1.5, 3.97, 0.19, 0.151);
      box(g, wood, i * 1.5, 4.32, s * 5, 0.151, 0.19, 4);
    }
  }
  box(g, wood, 0, 4.364, -1.015, 10.07, 0.25, 0.186);
  box(g, gilt, 0, 4.244, -1.015, 9.96, 0.044, 0.127);
}
function bracket(g, corner = false) {
  // At the corners the eave rises away from the last bearing block.
  if (corner) {
    box(g, red, 0, 4.655, 1.117, 0.206, 0.598, 0.182);
    box(g, wood, 0, 4.795, 1.117, 0.343, 0.098, 0.221);
  }
  for (let i = 0; i < 3; i++) {
    const y = 3.69 + i * 0.267;
    box(g, red, 0, y, 0.163 + i * 0.109, 0.232, 0.16, 0.704 + i * 0.48);
    box(g, wine, 0, y + 0.119, 0.379 + i * 0.369, 0.54 + i * 0.214, 0.114, 0.249);
    box(g, gilt, 0, y, 0.52 + i * 0.349, 0.183, 0.111, 0.019);
    for (const s of sides) box(g, cedar, s * (0.169 + i * 0.098), y + 0.168, 0.38 + i * 0.37, 0.12, 0.129, 0.26);
  }
}
function post(g) {
  box(g, red, 0, 2.179, 0, 0.353, 4.358, 0.353);
  box(g, ink, 0, 0.244, 0, 0.416, 0.488, 0.416);
  for (const [c, y, d, w] of [
    [gilt, 0.486, 0.053, 0.437],
    [wine, 0.552, 0.076, 0.409],
    [gilt, 3.351, 0.053, 0.392],
    [wine, 3.459, 0.157, 0.467],
    [cedar, 3.574, 0.094, 0.521],
  ])
    box(g, c, 0, y, 0, w, d, w);
}
function windowBay(g, w, n, shutter) {
  pane(g, 0, 1.563, 0, w, 2.55);
  box(g, ink, 0, 0.153, 0, w, 0.306, 0.161);
  box(g, cedar, 0, 0.314, 0, w, 0.064, 0.184);
  for (let i = 1; i < n; i++) box(g, wood, w * (i / n - 0.5), 1.56, 0, 0.071, 2.53, 0.124);
  for (const y of [0.537, 2.471, 2.579]) box(g, wood, 0, y, 0, w, 0.039, 0.132);
  if (!shutter) return;
  for (let i = 1; i < n * 3; i++) {
    if (i % 3) box(g, cedar, w * (i / (3 * n) - 0.5), 1.54, 0.075, 0.04, 2.51, 0.091);
  }
}
function transom(g, span) {
  box(g, wine, 0, 2.889, 0, span * 2, 0.236, 0.22);
  box(g, gilt, 0, 3.005, 0, span * 2, 0.043, 0.244);
  pane(g, 0, 3.568, 0, 2 * span, 1.158);
  box(g, red, 0, 4.219, 0, 2 * span + 0.29, 0.277, 0.35);
  box(g, ink, 0, 4.394, 0, 2 * span + 0.41, 0.101, 0.43);
  for (const y of [3.16, 3.972]) box(g, wood, 0, y, 0, 2 * span, 0.071, 0.112);
  for (let i = -span; i < span; i++) {
    box(g, wood, i, 3.553, 0, 0.071, 1.118, 0.152);
    const diamond = place(g, i + 0.5, 3.566, 0);
    diamond.rotation.z = pi / 4;
    for (const s of sides) {
      box(diamond, cedar, s * 0.297, 0, 0, 0.035, 0.629, 0.075);
      box(diamond, cedar, 0, s * 0.297, 0, 0.629, 0.035, 0.075);
    }
  }
}
function doors(g, front, lettering) {
  const span = front ? 9 : 7,
    gap = front ? 2 : 1.6,
    jamb = gap + 0.21,
    pier = front ? 4.39 : 3.63,
    mullion = front ? 7.25 : 5.73;
  transom(g, span);
  for (const s of sides) {
    windowBay(place(g, ((jamb + pier) * s) / 2, 0, 0), pier - jamb, 2, false);
    windowBay(place(g, ((pier + mullion) * s) / 2, 0, 0), mullion - pier, 3, false);
    windowBay(place(g, ((mullion + span) * s) / 2, 0, 0), span - mullion, 2, true);
    box(g, wood, s * mullion, 1.557, 0, 0.103, 2.551, 0.149);
    box(g, red, s * (gap + 0.11), 1.448, 0, 0.22, 2.896, 0.195);
    post(place(g, s * pier, 0, 0));
    bracket(place(g, s * pier, 0, 0));
    bracket(place(g, s * span, 0, 0), true);
    if (front) {
      bracket(place(g, s * 2.35, 0, 0));
      pendant(place(g, s * 3.33, 3.49, 1.051));
    }
  }
  sign(g, front, lettering);
}
function name(c) {
  c.fillStyle = "#301f24";
  c.fillRect(0, 0, 1280, 256);
  c.strokeStyle = "#edb864";
  c.lineWidth = 4;
  c.strokeRect(17, 17, 1246, 222);
  c.fillStyle = "#ffe9b8";
  c.font = "166px Georgia, serif";
  c.textAlign = "center";
  c.letterSpacing = "33px";
  c.fillText("FORUM", 656, 184);
  for (const x of [111, 1169]) {
    c.save();
    c.translate(x, 128);
    for (let i = 0; i < 8; i++) {
      c.rotate(pi / 4);
      c.fillStyle = i % 2 ? "#f6b757" : "#ed6233";
      c.fill(new Path2D("M0 -67 L17 -35 L0 -5 L-17 -35 Z"));
    }
    c.restore();
  }
}
function sign(g, front, lettering) {
  const frame = place(g, 0, front ? 3.488 : 3.039, front ? 1.048 : 0.427);
  if (!front) frame.scale.setScalar(0.461);
  box(frame, gilt, 0, 0, 0, 4.372, 0.943, 0.148);
  mesh(frame, new T.PlaneGeometry(4.319, 0.864), lettering, 0, 0, 0.077);
  box(frame, wood, 0, 0, -0.073, 4.28, 0.852, 0.035);
  for (let i = -1; i <= 1; i++) {
    const r = i === 0 ? 0.267 : 0.13;
    box(frame, gilt, i * 0.374, 0, -0.096, r, r, 0.033).rotation.z = pi / 4;
  }
  for (const s of sides) {
    box(frame, ink, 0, s * 0.488, 0, 4.48, 0.063, 0.197);
    box(frame, wine, s * 1.673, 0.738, 0, 0.078, 0.559, 0.115);
  }
}

function pendant(g) {
  const silk = new T.SphereGeometry(0.327, 12, 8);
  silk.scale(1, 1.407, 1);
  mesh(g, silk, materials().glow, 0, 0, 0);
  for (const s of sides) {
    mesh(g, new T.CylinderGeometry(0.167, 0.167, 0.085, 12), ink, 0, s * 0.435, 0);
    mesh(g, new T.CylinderGeometry(0.16, 0.16, 0.028, 12), gilt, 0, s * 0.489, 0);
  }
  for (let i = -3; i <= 3; i++) {
    const y = i * 0.104,
      r = 0.327 * Math.sqrt(1 - (y / 0.46) ** 2) + 0.004;
    mesh(g, new T.CylinderGeometry(r, r, 0.016, 12, 1, true), wine, 0, y, 0);
  }
  box(g, ink, 0, 0.704, 0, 0.041, 0.526, 0.041);
  box(g, red, 0, -0.602, 0, 0.059, 0.23, 0.059);
}
function rear(g) {
  transom(g, 9);
  box(g, paper, 0, 1.447, 0, 18, 2.895, 0.231);
  box(g, ink, 0, 0.187, 0.135, 18, 0.374, 0.089);
  box(g, cedar, 0, 0.394, 0.135, 18, 0.076, 0.103);
  for (const s of sides) {
    const x = 4.39 * s;
    post(place(g, x, 0, 0));
    bracket(place(g, x, 0, 0));
    bracket(place(g, s * 9, 0, 0), true);
    for (let i = 0; i <= 9; i++) box(g, wood, s * (5.03 + i * 0.375), 1.625, 0.135, 0.106, 2.363, 0.083);
  }
  mesh(g, new T.CircleGeometry(1.029, 48), red, 0, 1.589, 0.123);
  mesh(g, new T.TorusGeometry(1.052, 0.037, 4, 48), gilt, 0, 1.589, 0.13);
  for (let i = -13; i <= 13; i++) {
    box(g, cedar, i * 0.286, 1.594, 0.135, 0.043, 2.362, 0.061);
  }
  for (const y of [0.84, 2.349]) box(g, wood, 0, y, 0.153, 8.72, 0.058, 0.066);
}
export function assembly(g, roof) {
  crown(roof);
  well(roof);
  const lettering = new T.MeshBasicMaterial({ map: paint(1280, 256, name) });
  doors(place(g, 0, 0, 7), true, lettering);
  rear(place(g, 0, 0, -7, pi));
  for (const s of sides) {
    doors(place(g, s * 9, 0, 0, (s * pi) / 2), false, lettering);
    for (const t of sides) post(place(g, s * 9, 0, t * 7));
  }
}
