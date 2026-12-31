import * as T from "./graphics.js";
import { paint, materials, place, mesh, box, pane, beam, panel } from "./architecture-kit.js";
import { ink, jade, walnut, brass, paper, red, oak } from "./cafe-craft.js";

const sides = [-1, 1],
  pi = Math.PI,
  mint = 0x7bc4a7,
  berry = 0xa43223;

// Horizontal sweeps share the same bends, from the returns on the ticket
// canopy up to the clerestory. A section is [half width, half depth, corner].
function outline([x, z, r]) {
  const points = [];
  for (let i = 0; i < 4; i++) {
    const a = i === 0 || i === 3 ? x - r : r - x,
      b = i < 2 ? z - r : r - z;
    for (let k = 0; k <= 8; k++) {
      const t = ((i + k / 8) * pi) / 2;
      points.push(new T.Vector2(a + r * Math.cos(t), b + r * Math.sin(t)));
    }
  }
  return points;
}
function sweep(g, c, from, y, to, h) {
  const a = outline(from),
    b = outline(to),
    n = a.length;
  const skin = new T.PlaneGeometry(1, 1, n, 1),
    p = skin.attributes.position;
  for (let i = 0; i <= n; i++) {
    const u = a[i % n],
      v = b[i % n];
    p.setXYZ(i, u.x, y, u.y);
    p.setXYZ(i + n + 1, v.x, h, v.y);
  }
  skin.computeVertexNormals();
  mesh(g, skin, c, 0, 0, 0);
}
function lid(g, c, profile, y) {
  const face = new T.ShapeGeometry(new T.Shape(outline(profile)));
  mesh(g, face, c, 0, y, 0).rotation.x = -pi / 2;
}
function rim(g, profile, y, ...courses) {
  for (const [c, next] of courses) {
    sweep(g, c, profile, y, profile, next);
    y = next;
  }
}

function clerestory(g, light) {
  const cornice = [7.93, 2.91, 2.31],
    crown = [7.29, 2.27, 1.67];
  rim(
    g,
    light,
    // Work down from the crown: the light strip faces the room.
    6.58,
    [jade, 6.44],
    [materials().glass, 5.22],
    [brass, 5.13],
    [walnut, 4.713],
    [materials().glow, 4.66],
    [walnut, 4.54],
  );
  for (const s of sides) {
    for (let i = -7; i <= 7; i++) {
      box(g, jade, i * 0.8, 5.83, s * 2.36, 0.091, 1.34, 0.16);
      box(g, brass, i * 0.8, 5.83, s * 2.45, 0.041, 1.34, 0.044);
    }
    for (const end of sides)
      for (let k = 1; k <= 4; k++) {
        const t = (k * pi) / 8;
        box(
          g,
          jade,
          end * (5.62 + 1.76 * Math.sin(t)),
          5.83,
          s * (0.6 + 1.76 * Math.cos(t)),
          0.12,
          1.34,
          0.123,
        ).rotation.y = s * end * t;
      }
  }
  sweep(g, oak, cornice, 6.57, crown, 6.57);
  lid(g, paper, crown, 6.57);
  rim(g, cornice, 6.57, [ink, 6.69], [materials().glow, 6.74], [jade, 6.92]);
  sweep(g, mint, cornice, 6.92, crown, 7.16);
  lid(g, jade, crown, 7.16);
  for (let i = -5; i <= 5; i++) {
    const length = 14.48 - 0.07 * i * i;
    box(g, ink, 0, 7.19, i * 0.39, length, 0.078, 0.061);
    box(g, walnut, 0, 6.5, i * 0.39, length, 0.16, 0.072);
  }
}
function eaves(g) {
  const lip = [10.4, 8.4, 2],
    deck = [9.91, 7.91, 1.51],
    light = [7.38, 2.36, 1.76];
  sweep(g, oak, lip, 4.54, light, 4.54);
  rim(g, lip, 4.54, [ink, 4.68], [materials().glow, 4.74], [jade, 4.91], [paper, 5.03], [jade, 5.17]);
  sweep(g, mint, lip, 5.17, deck, 5.29);
  sweep(g, jade, deck, 5.29, light, 5.29);
  for (const s of sides) {
    for (let i = 0; i < 8; i++) box(g, walnut, 0, 4.48, s * (2.9 + i * 0.55), 18, 0.155, 0.15);
    box(g, ink, s * 8.42, 4.48, 0, 0.154, 0.16, 14);
    box(g, materials().glow, s * 8.42, 4.397, 0, 0.085, 0.019, 13.94);
    box(g, ink, 0, 4.48, s * 7.51, 18, 0.16, 0.15);
    box(g, materials().glow, 0, 4.398, s * 7.51, 17.86, 0.018, 0.084);
    for (let i = 0; i <= 11; i++)
      for (const k of sides) box(g, mint, s * (i + 0.5) * 0.8, 5.306, k * 5.14, 0.04, 0.052, 5.12);
  }
  clerestory(g, light);
}

// Leave the outboard tracks of the automatic doors unobstructed. Lower
// windows sit in a shallow jade dado with brass lines and a dark stone foot.
function bay(g, x, w, n) {
  box(g, ink, x, 0.074, 0, w, 0.148, 0.178);
  box(g, jade, x, 0.41, 0, w, 0.54, 0.155);
  box(g, brass, x, 0.219, 0, w, 0.037, 0.165);
  box(g, oak, x, 0.688, -0.024, w, 0.091, 0.232);
  pane(g, x, 1.87, 0, w, 2.31);
  for (let i = 0; i <= n; i++) {
    const post = x + w * (i / n - 0.5);
    box(g, walnut, post, 1.87, 0, 0.076, 2.34, 0.13);
    box(g, brass, post, 1.87, 0.071, 0.025, 2.34, 0.026);
    box(g, ink, post, 0.41, 0, 0.072, 0.54, 0.183);
  }
}
function transom(g, w, y, n) {
  pane(g, 0, (y + 4.41) / 2, 0, w, 4.41 - y);
  box(g, walnut, 0, y, 0, w, 0.161, 0.21);
  box(g, jade, 0, 4.39, 0, w, 0.313, 0.32);
  box(g, brass, 0, 4.214, 0, w, 0.048, 0.224);
  for (let i = 0; i <= n; i++) box(g, ink, w * (i / n - 0.5), (y + 4.27) / 2, 0, 0.065, 4.27 - y, 0.129);
}
function wall(g, span, door) {
  transom(g, span * 2, 3.045, span * 2);
  for (const s of sides) {
    const a = door + 0.225,
      b = span - 0.31;
    bay(g, (s * (a + b)) / 2, b - a, span - 4);
    box(g, jade, s * (door + 0.111), 1.52, -0.019, 0.225, 3.04, 0.221);
    box(g, brass, s * (door + 0.113), 1.53, 0.093, 0.054, 2.98, 0.012);
    box(g, jade, s * (span - 0.18), 2.218, -0.021, 0.322, 4.435, 0.308);
    box(g, brass, s * (span - 0.178), 2.216, 0.141, 0.058, 4.36, 0.031);
  }
}
// The landscape on the house record sleeve, continued along the rear walk.
function lastLocal(c) {
  const sky = c.createLinearGradient(0, 0, 0, 310);
  sky.addColorStop(0, "#e58963");
  sky.addColorStop(0.66, "#ffe5ac");
  c.fillStyle = sky;
  c.fillRect(0, 0, 2304, 312);
  c.fillStyle = "#fff5c9";
  c.beginPath();
  c.arc(1795, 100, 82, 0, 2 * pi);
  c.fill();
  for (let i = 0; i < 21; i++) {
    c.fillStyle = "#fff2bb87";
    c.fillRect((i * 391) % 2304, 30 + ((i * 73) % 132), 81 + 57 * Math.sin(i), 2 + (i % 6));
  }
  for (const [i, color] of ["#cf7661", "#95566a", "#465767", "#1e4347"].entries()) {
    c.beginPath();
    c.moveTo(0, 312);
    for (let x = 0; x <= 2304; x += 4) {
      const slope =
        120 + i * 30 + 58 * Math.cos(x * 0.006 + i * 0.62) + 19 * Math.sin(x * 0.017 + i) + 4 * Math.cos(x * 0.049 + i);
      c.lineTo(x, slope);
    }
    c.lineTo(2304, 312);
    c.fillStyle = color;
    c.fill();
  }
  c.fillStyle = "#18353a";
  c.fillRect(0, 227, 2304, 12);
  for (let x = 26; x < 2304; x += 116) {
    c.fillRect(x, 237, 19, 75);
    c.fillRect(x - 10, 233, 39, 15);
  }
  for (let x = 519; x < 1600; x += 213) {
    c.fillStyle = "#1c343f";
    c.beginPath();
    c.roundRect(x, 164, 209, 63, 12);
    c.fill();
    c.fillStyle = "#ed5738";
    c.fillRect(x, 204, 209, 13);
    c.fillStyle = "#ffe3a2";
    c.fillRect(x, 203, 209, 3);
    for (let j = 0; j < 9; j++) c.fillRect(x + 10 + 21 * j, 176, 16, 19);
  }
  c.fillStyle = "#142c35";
  for (let x = 0; x < 2304; x += 23) {
    const y = 296 + 12 * Math.sin(x * 0.071) + 53 * Math.sin(0.005 * x + 0.45);
    c.beginPath();
    c.moveTo(x - 33, 312);
    c.lineTo(x, y - 47 * Math.abs(Math.sin(x)));
    c.lineTo(x + 38, 312);
    c.fill();
  }
}
function rear(g) {
  const map = paint(2304, 312, lastLocal);
  const print = new T.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0x725847 });
  mesh(g, new T.PlaneGeometry(17.91, 2.42), print, 0, 2.266, 0.154);
  box(g, jade, 0, 3.493, 0.165, 18, 0.11, 0.102);
  for (const s of sides) box(g, jade, s * 8.926, 2.25, 0.165, 0.15, 2.46, 0.11);
  box(g, paper, 0, 1.775, 0, 18, 3.55, 0.28);
  transom(g, 18, 3.55, 18);
  box(g, jade, 0, 0.51, 0.164, 18, 1.02, 0.066);
  box(g, brass, 0, 1.042, 0.174, 18, 0.06, 0.101);
  for (let i = -4; i <= 4; i++) box(g, jade, i * 2, 0.51, 0.166, 0.112, 1.016, 0.084);
}

// Canvas sewn over bowed ribs. The same width of cloth folds over the nose
// to make one scallop of the valance, visible from both sides of the glass.
function awning(g) {
  const w = 0.38,
    n = 15,
    fold = [
      [3.84, 0.095],
      [3.795, 0.48],
      [3.66, 0.85],
      [3.44, 1.12],
      [3.18, 1.31],
      [2.89, 1.4],
      [2.706, 1.4],
    ];
  box(g, walnut, 0, 3.811, 0.093, n * w + 0.126, 0.133, 0.174);
  box(g, ink, 0, 2.89, 1.348, n * w + 0.04, 0.055, 0.06);
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * w,
      c = i % 2 ? paper : red;
    for (let j = 1; j < fold.length; j++) {
      const a = fold[j - 1],
        b = fold[j];
      panel(g, c, [x - w / 2, ...a], [x + w / 2, ...a], [x - w / 2, ...b], [x + w / 2, ...b]);
    }
    mesh(g, new T.CircleGeometry(w / 2, 12, pi, pi), c, x, 2.706, 1.4);
  }
  for (const s of sides) {
    const x = (s * n * w) / 2;
    for (let j = 1; j < fold.length - 1; j++) beam(g, berry, [x, ...fold[j - 1]], [x, ...fold[j]], 0.033);
    beam(g, ink, [x, 2.895, 1.34], [x, 2.895, 0.024], 0.043);
    beam(g, brass, [x, 2.895, 1.19], [x, 3.713, 0.098], 0.034);
  }
}
function lettering(c) {
  c.fillStyle = "#153d3c";
  c.fillRect(0, 0, 1536, 384);
  c.textAlign = "center";
  c.fillStyle = "#ffc16b";
  c.font = "bold 66px sans-serif";
  c.letterSpacing = "26px";
  c.fillText("KOHARU", 781, 84);
  c.fillStyle = "#fff2c7";
  c.font = "bold 257px Georgia,serif";
  c.letterSpacing = "39px";
  c.fillText("CAFÉ", 787, 323);
  for (const s of sides) {
    c.save();
    c.translate(768, 225);
    c.scale(s, 1);
    for (let i = 0; i < 3; i++) {
      c.fillStyle = i === 1 ? "#ffcb7a" : "#f16c45";
      c.fillRect(498 + i * 27, i * 43 - 51, 208 - i * 27, 19);
    }
    c.restore();
  }
}
function entrance(g, sign) {
  const canopy = place(g, 0, 0, 1.14),
    edge = [2.616, 1.08, 0.564];
  lid(canopy, walnut, edge, 2.988);
  rim(canopy, edge, 2.988, [brass, 3.08], [jade, 3.777], [materials().glow, 3.83], [ink, 3.92]);
  lid(canopy, jade, edge, 3.92);
  mesh(canopy, new T.PlaneGeometry(4.09, 0.895), sign, 0, 3.422, 1.084);
  for (const s of sides) {
    beam(g, ink, [s * 2.19, 4.45, 0.128], [s * 2.19, 3.9, 1.971], 0.067);
    box(canopy, materials().glow, s * 1.752, 2.974, 0, 0.133, 0.044, 1.645);
  }
}
function beacon(g) {
  const { glow } = materials();
  for (let i = 0; i < 3; i++) {
    box(g, berry, 0, -0.421 + i * 0.351, -0.117, 5.48 + i * 0.931, 0.25, 0.208);
    box(g, glow, 0, -0.421 + i * 0.351, -0.006, 5.38 + i * 0.931, 0.061, 0.04);
  }
  for (const s of sides) {
    box(g, ink, s * 1.188, -0.83, -0.114, 0.136, 1.683, 0.134);
    beam(g, ink, [s * 1.188, -1.64, -1.562], [s * 1.188, 0.15, -0.115], 0.083);
  }
  mesh(g, new T.CylinderGeometry(1.704, 1.704, 0.245, 56), ink, 0, 0, 0.093).rotation.x = pi / 2;
  mesh(g, new T.CircleGeometry(1.139, 48), red, 0, 0, 0.233);
  mesh(g, new T.TorusGeometry(1.714, 0.069, 6, 56), brass, 0, 0, 0.193);
  for (let i = 0; i < 5; i++)
    mesh(g, new T.RingGeometry(1.217 + i * 0.092, 1.234 + i * 0.092, 56), i === 4 ? glow : jade, 0, 0, 0.231);
  // The label of the 45 is a neon cup with three curled trails of steam.
  mesh(g, new T.CircleGeometry(0.603, 32, pi, pi), glow, -0.082, 0.067, 0.263);
  mesh(g, new T.TorusGeometry(0.167, 0.055, 6, 16), glow, 0.544, -0.144, 0.264);
  box(g, glow, -0.082, -0.63, 0.271, 1.281, 0.073, 0.043);
  for (let i = -1; i <= 1; i++) {
    const x = i * 0.278 - 0.079;
    const path = new T.CubicBezierCurve3(
      new T.Vector3(x, 0.205, 0.268),
      new T.Vector3(x + 0.261, 0.48, 0.268),
      new T.Vector3(x - 0.222, 0.507, 0.268),
      new T.Vector3(x + 0.06, 0.884 - Math.abs(i) * 0.16, 0.268),
    );
    mesh(g, new T.TubeGeometry(path, 14, 0.041, 5, false), glow, 0, 0, 0);
  }
}
export function coffeehouse(g, roof) {
  const sign = new T.MeshBasicMaterial({ map: paint(1536, 384, lettering) });
  const front = place(g, 0, 0, 7);
  wall(front, 9, 2);
  entrance(front, sign);
  for (const s of sides) {
    awning(place(front, s * 5.662, 0.235, 0));
    const wallSide = place(g, s * 9, 0, 0, (s * pi) / 2);
    wall(wallSide, 7, 1.6);
    for (const t of sides) box(wallSide, ink, t * 0.855, 2.9, 0.28, 0.07, 0.11, 0.26);
    box(wallSide, brass, 0, 3.012, 0.405, 2.095, 0.565, 0.1);
    mesh(wallSide, new T.PlaneGeometry(2.015, 0.505), sign, 0, 3.012, 0.461);
  }
  rear(place(g, 0, 0, -7, pi));
  eaves(roof);
  beacon(place(roof, 0, 6.9, 7.851));
}
