import * as T from "./graphics.js";
import { materials, paint, place, mesh, box, beam } from "./architecture-kit.js";
import { batch } from "./batch.js";
import { mistScroll, autumn } from "./teahouse-art.js";

const { PI, sin, cos } = Math;
const sides = [-1, 1];
const red = 0xbd4433,
  ink = 0x261e28,
  indigo = 0x243669,
  ivory = 0xfff7d7,
  brass = 0xf5bc67,
  cedar = 0x874735,
  tea = 0xbd8132;
function lathe(g, color, x, y, z, profile, n = 16) {
  const points = profile.map(([a, b]) => new T.Vector2(a, b));
  return mesh(g, new T.LatheGeometry(points, n), color, x, y, z);
}
function disc(g, color, x, y, z, r, h, n = 16) {
  return mesh(g, new T.CylinderGeometry(r, r, h, n), color, x, y, z);
}
function bead(g, color, x, y, z, w, h, d = w) {
  const m = mesh(g, new T.SphereGeometry(1, 9, 5), color, x, y, z);
  m.scale.set(w, h, d);
  return m;
}
function cushion(g, k, s) {
  const x = 2,
    z = -0.6 + s * 1.13;
  const stool = place(g, x, 0, z);
  for (const side of sides) {
    box(stool, ink, side * 0.29, 0.168, 0, 0.08, 0.26, 0.53);
    box(stool, brass, side * 0.29, 0.083, 0, 0.082, 0.023, 0.535);
  }
  box(stool, cedar, 0, 0.276, 0, 0.734, 0.083, 0.685);
  mesh(stool, new T.RoundedBoxGeometry(0.762, 0.173, 0.741, 2, 0.081), indigo, 0, 0.386, 0);
  mesh(stool, new T.RoundedBoxGeometry(0.766, 0.014, 0.744, 1, 0.007), 0xe2b869, 0, 0.388, 0);
  for (const dx of sides) {
    for (const dz of sides) {
      disc(stool, brass, dx * 0.218, 0.472, dz * 0.212, 0.015, 0.01, 8);
      beam(stool, red, [dx * 0.31, 0.386, dz * 0.32], [dx * 0.39, 0.32, dz * 0.396], 0.028);
    }
  }
  k.seat(s === 1 ? "mistfall-gate" : "mistfall-moon", x, 0.468, z, s === 1 ? 0 : PI);
  k.block(x, z, 0.752, 0.72, 0.48);
  k.shade(x, z, 1.28, 1.31);
}
function kettle(g) {
  const iron = 0x323440;
  disc(g, ink, 0, 0.017, 0, 0.253, 0.032, 24);
  disc(g, brass, 0, 0.031, 0, 0.246, 0.009, 24);
  disc(g, red, 0, 0.04, 0, 0.242, 0.013, 24);
  lathe(
    g,
    iron,
    0,
    0.046,
    0,
    [
      [0.1, 0],
      [0.158, 0.014],
      [0.192, 0.069],
      [0.205, 0.129],
      [0.183, 0.2],
      [0.131, 0.239],
      [0.101, 0.245],
    ],
    28,
  );
  disc(g, ink, 0, 0.29, 0, 0.123, 0.014, 24);
  disc(g, brass, 0, 0.297, 0, 0.112, 0.009, 24);
  bead(g, iron, 0, 0.307, 0, 0.104, 0.029);
  bead(g, brass, 0, 0.352, 0, 0.028, 0.021);
  // Tiny dots in the casting catch a ring of raking light.
  for (let i = 0; i < 44; i++) {
    const a = (i * 2 * PI) / 44;
    mesh(g, new T.OctahedronGeometry(0.009), 0x525361, 0.204 * sin(a), 0.176, 0.204 * cos(a));
  }
  const arch = new T.TorusGeometry(0.196, 0.014, 7, 32, PI);
  mesh(g, arch, ink, 0, 0.22, 0).rotation.y = PI / 2;
  mesh(g, new T.TorusGeometry(0.196, 0.018, 7, 16, 1.24), 0xad5939, 0, 0.22, 0).rotation.set(0, PI / 2, 0.95);
  for (const s of sides) bead(g, brass, 0, 0.218, s * 0.189, 0.025, 0.027);
  const spout = place(g, -0.167, 0.183, 0);
  spout.rotation.z = 0.74;
  lathe(
    spout,
    iron,
    0,
    0,
    0,
    [
      [0.072, -0.019],
      [0.048, 0.083],
      [0.031, 0.163],
      [0.036, 0.192],
      [0.026, 0.193],
      [0.022, 0.1],
    ],
    16,
  );
  disc(spout, brass, 0, 0.183, 0, 0.036, 0.009);
  disc(spout, ink, 0, 0.192, 0, 0.026, 0.002);
}
function cup(g, s) {
  const x = -0.145 * s,
    z = 0.37 * s;
  disc(g, ink, x, 0.006, z, 0.144, 0.011);
  disc(g, brass, x, 0.012, z, 0.139, 0.006);
  disc(g, cedar, x, 0.017, z, 0.133, 0.008);
  lathe(
    g,
    indigo,
    x,
    0.019,
    z,
    [
      [0.045, 0],
      [0.045, 0.012],
      [0.066, 0.019],
      [0.081, 0.06],
      [0.086, 0.122],
      [0.077, 0.121],
      [0.071, 0.085],
    ],
    20,
  );
  disc(g, ivory, x, 0.126, z, 0.086, 0.012, 20);
  mesh(g, new T.TorusGeometry(0.081, 0.005, 5, 20), brass, x, 0.143, z).rotation.x = PI / 2;
  disc(g, tea, x, 0.135, z, 0.079, 0.002, 20);
  mesh(g, new T.TorusGeometry(0.068, 0.002, 3, 9, 0.88), 0xffe2ae, x, 0.137, z).rotation.x = -PI / 2;
  for (let i = 0; i < 8; i++) {
    const a = (i * PI) / 4;
    mesh(g, new T.OctahedronGeometry(0.012), ivory, x + 0.081 * sin(a), 0.095, z + 0.081 * cos(a)).scale.y = 1.55;
  }
}
function sweets(g) {
  const x = -0.599,
    z = -0.051;
  lathe(
    g,
    ivory,
    x,
    0.006,
    z,
    [
      [0, 0],
      [0.116, 0],
      [0.219, 0.044],
      [0.203, 0.048],
      [0.147, 0.026],
      [0, 0.026],
    ],
    24,
  );
  disc(g, indigo, x, 0.03, z, 0.175, 0.009);
  for (let i = 0; i < 3; i++) {
    const a = (i * PI * 2) / 3,
      u = x + 0.082 * cos(a),
      v = z + 0.081 * sin(a),
      c = [0xfda192, 0xa6ba66, 0xffe6b6][i];
    for (let j = 0; j < 5; j++) {
      const t = j * PI * 0.4;
      bead(g, c, u + 0.029 * sin(t), 0.068, v + 0.029 * cos(t), 0.037, 0.034, 0.037);
    }
    bead(g, brass, u, 0.096, v, 0.018, 0.012);
  }
  beam(g, brass, [-0.833, 0.011, 0.213], [-0.472, 0.014, 0.302], 0.012);
}
function correspondence(g) {
  const note = place(g, 0.533, 0, 0.078, -0.15);
  box(note, indigo, 0, 0.016, 0, 0.45, 0.031, 0.54);
  box(note, brass, 0, 0.034, 0, 0.438, 0.008, 0.525);
  box(note, ivory, 0, 0.046, 0, 0.423, 0.018, 0.516);
  for (let i = 0; i < 5; i++)
    box(note, 0xafa585, -0.037, 0.057, -0.191 + 0.032 * i, i === 4 ? 0.143 : 0.267, 0.002, 0.005);
  const mail = place(note, -0.03, 0.065, 0.087, 0.28);
  box(mail, 0xffdea1, 0, 0, 0, 0.365, 0.014, 0.202);
  for (const s of sides) beam(mail, 0xcf9052, [s * 0.182, 0.009, -0.095], [0, 0.009, 0.021], 0.004);
  disc(mail, red, 0, 0.014, 0.023, 0.035, 0.013);
  disc(mail, brass, 0, 0.021, 0.023, 0.017, 0.003, 6);
  const pen = place(note, 0.278, 0.016, 0, -0.12);
  mesh(pen, new T.CylinderGeometry(0.016, 0.016, 0.343, 10), ink, 0, 0, 0).rotation.x = PI / 2;
  mesh(pen, new T.ConeGeometry(0.016, 0.057, 10), brass, 0, 0, 0.197).rotation.x = PI / 2;
  box(pen, brass, 0, 0.016, -0.114, 0.009, 0.005, 0.105);
}
function table(g, k) {
  const t = place(g, 2, 0, -0.6);
  for (const s of sides) {
    for (const v of sides) {
      box(t, ink, s * 0.775, 0.241, v * 0.472, 0.109, 0.404, 0.102);
      box(t, brass, s * 0.775, 0.123, v * 0.472, 0.114, 0.027, 0.108);
    }
    cushion(g, k, s);
  }
  box(t, 0x65242b, 0, 0.429, 0, 1.72, 0.116, 1.094);
  box(t, ink, 0, 0.486, 0, 1.904, 0.075, 1.203);
  box(t, brass, 0, 0.526, 0, 1.909, 0.012, 1.208);
  box(t, red, 0, 0.542, 0, 1.913, 0.026, 1.21);
  box(t, 0x842930, 0, 0.556, 0, 1.835, 0.005, 1.14);
  const top = place(t, 0, 0.559, 0);
  for (const s of sides) {
    box(top, brass, s * 0.305, 0, 0, 0.011, 0.005, 1.139);
    cup(top, s);
  }
  kettle(top);
  sweets(top);
  correspondence(top);
  const glaze = new T.MeshPhongMaterial({ vertexColors: true, side: T.DoubleSide, specular: 0x4e4037, shininess: 32 });
  top.traverse((o) => {
    if (o.isMesh) o.material = glaze;
  });
  for (const s of sides) {
    k.shade(2 - 0.145 * s, -0.6 + 0.37 * s, 0.413, 0.385, 0.564);
    for (const v of sides) k.shade(2 + s * 0.775, -0.6 + v * 0.472, 0.456, 0.478);
  }
  k.shade(1.4, -0.65, 0.617, 0.592, 0.563);
  k.shade(2.517, -0.537, 0.846, 0.833, 0.563);
  k.block(2, -0.6, 1.916, 1.21, 0.58);
  k.block(2, -0.6, 0.55, 0.53, 0.995);
  k.shade(2, -0.6, 3.28, 2.276);
  k.shade(2, -0.6, 0.95, 0.93, 0.563);
  k.tea(2, 0.893, -0.6);
}
function steam(g) {
  const map = paint(128, 384, (c) => {
    c.shadowColor = "white";
    c.shadowBlur = 16;
    c.lineCap = "round";
    for (let i = 0; i < 32; i++) {
      c.beginPath();
      c.lineWidth = 1 + i * 0.343;
      c.strokeStyle = "#ffffff08";
      c.moveTo(63, 380);
      c.bezierCurveTo(52 + i, 290, 18 + i, 252, 68, 173);
      c.bezierCurveTo(85 + i, 139, 102, 114, 24 + i, 30 + i * 2);
      c.stroke();
    }
  });
  const mist = place(g, 1.704, 0.88, -0.6);
  const strands = [0, 0.33, 0.67].map(() => {
    const wisp = new T.Sprite(new T.SpriteMaterial({ map, transparent: true, depthWrite: false }));
    mist.add(wisp);
    return wisp;
  });
  return (time) => {
    strands.forEach((wisp, i) => {
      const t = (time * 0.46 + i / 3 + 0.2) % 1;
      const h = 0.31 + 0.269 * t;
      wisp.position.set(0.056 * sin(time * 1.55 + i * 2), h * 0.5 + 0.286 * t, t * 0.093);
      wisp.scale.set(h * 0.47, h, 1);
      wisp.material.opacity = 0.57 * sin(PI * t);
      wisp.material.rotation = 0.14 * sin(time * 0.94 + i);
    });
  };
}
function branches(g, x, y, z) {
  for (let i = 0; i < 7; i++) {
    const side = i % 2 ? 1 : -1;
    const p = [x, y, z],
      q = [x + side * i * 0.067, y + 0.488 + i * 0.03, z + 0.124 * sin(3 * i)];
    const r = [q[0] + side * 0.199, q[1] + 0.281 - 0.026 * i, q[2] + 0.153 * cos(5 * i)];
    beam(g, 0x563128, p, q, 0.027);
    beam(g, 0x563128, q, r, 0.016);
    for (let j = 0; j < 7; j++) {
      const a = j * 2.4,
        d = Math.sqrt(j) * 0.059;
      const blossom = mesh(
        g,
        new T.IcosahedronGeometry(0.059),
        [0xc6281c, 0xe75e23, 0xffad32, 0xd43518][(i + j) % 4],
        r[0] + d * cos(a),
        r[1] + d * sin(a),
        r[2] + 0.074 * cos(5 * j),
      );
      blossom.scale.set(1.19, 0.58, 1);
      blossom.rotation.z = sin(a);
    }
  }
}
function alcove(g, k) {
  // The bare wall is part of the composition. One scroll, one arrangement.
  const o = place(g, -3.36, 0, -3.031);
  box(o, cedar, 0, 0.171, 0, 2.98, 0.304, 0.811);
  box(o, ink, 0, 0.326, 0, 3.079, 0.071, 0.86);
  box(o, brass, 0, 0.29, 0, 3.033, 0.013, 0.857);
  box(o, 0x5e7874, -0.256, 1.81, -0.34, 1.025, 1.978, 0.04);
  box(o, 0xb68448, -0.256, 1.81, -0.31, 0.86, 1.67, 0.021);
  mesh(o, new T.PlaneGeometry(0.802, 1.597), mistScroll(), -0.256, 1.815, -0.295);
  for (const s of sides) {
    mesh(o, new T.CylinderGeometry(0.034, 0.034, 1.167, 8), ink, -0.256, 1.81 + s * 0.998, -0.341).rotation.z = PI / 2;
    beam(o, ink, [-0.256, 3.045, -0.369], [-0.256 + s * 0.418, 2.815, -0.34], 0.012);
  }
  lathe(o, indigo, 0.69, 0.363, 0.057, [
    [0.129, 0],
    [0.225, 0.164],
    [0.203, 0.309],
    [0.091, 0.388],
    [0.086, 0.498],
    [0.107, 0.512],
    [0.093, 0.521],
    [0.07, 0.423],
  ]);
  disc(o, brass, 0.69, 0.86, 0.057, 0.097, 0.032);
  branches(o, 0.69, 0.818, 0.057);
  k.block(-3.36, -3.04, 3.07, 0.86, 0.395);
  k.block(-2.67, -2.961, 1.368, 0.706, 1.841);
  k.shade(-3.36, -3.02, 4, 1.54);
  k.pool(-3.882, -2.51, 2.33);
}
// Pleat one continuous painting, leaving the openwork bamboo skeleton visible.
function fan(g) {
  const f = place(g, 3.27, 1.128, -3.295);
  const n = 26,
    cloth = new T.PlaneGeometry(1, 1, n, 1),
    { position, uv } = cloth.attributes;
  for (let i = 0; i <= n; i++) {
    const a = 2.308 * (i / n - 0.5),
      x = sin(a),
      y = cos(a),
      fold = i % 2 ? 0.026 : 0;
    beam(f, cedar, [0, 0, -0.019], [1.336 * x, 1.336 * y, fold - 0.019], 0.022);
    for (const j of [0, 1]) {
      const k = i + (n + 1) * j,
        r = j ? 0.542 : 1.315;
      position.setXYZ(k, x * r, y * r, fold);
      uv.setXY(k, 0.5 + (x * r) / 2.536, (y * r - 0.17) / 1.23);
    }
  }
  cloth.computeVertexNormals();
  mesh(f, cloth, autumn(), 0, 0, 0);
  for (const s of sides) beam(f, ink, [0, 0, -0.016], [1.242 * s, 0.552, 0.001], 0.048);
  beam(f, brass, [0, 0, 0.029], [0, -0.206, 0.024], 0.012);
  bead(f, brass, 0, 0, 0.032, 0.067, 0.067, 0.041);
  mesh(f, new T.CylinderGeometry(0.021, 0.049, 0.192, 9), red, 0, -0.273, 0.027);
}
function canister(g, x, y, z, c, r = 0.098, h = 0.26) {
  disc(g, c, x, y + h / 2, z, r, h, 12);
  disc(g, brass, x, y + h * 0.8, z, r + 0.001, 0.018, 12);
  disc(g, ink, x, y + h, z, r + 0.006, 0.015, 12);
  box(g, ivory, x, y + h * 0.48, z + r, 0.082, h * 0.48, 0.009);
  box(g, red, x, y + h * 0.471, z + r + 0.006, 0.036, 0.037, 0.005);
}
function pantry(g, k) {
  const wall = place(g, -4.49, 0, 0.548, PI / 2);
  box(wall, ink, 0, 0.462, 0, 3.131, 0.816, 0.78);
  for (let j = -2; j <= 2; j++) {
    const x = 0.604 * j;
    box(wall, cedar, x, 0.46, 0.389, 0.581, 0.625, 0.046);
    box(wall, ink, x, 0.596, 0.417, 0.199, 0.05, 0.026);
    box(wall, brass, x, 0.596, 0.443, 0.147, 0.023, 0.046);
    if (j < 2) canister(wall, x * 0.676 + 0.13, 1.405, -0.217, j % 2 ? indigo : red);
  }
  box(wall, 0xc97b49, 0, 0.886, 0, 3.202, 0.113, 0.881);
  box(wall, ink, 0, 1.375, -0.181, 2.142, 0.059, 0.341);
  for (const s of sides) box(wall, cedar, s * 0.978, 1.17, -0.18, 0.084, 0.38, 0.293);
  for (let i = 0; i < 6; i++) {
    canister(wall, -1.246 + i * 0.279, 0.945, 0.238, [indigo, 0x65643b, red][i % 3], 0.12, 0.32);
  }
  for (const x of [0.703, 1.171]) {
    lathe(
      wall,
      ivory,
      x,
      0.946,
      0.157,
      [
        [0.099, 0],
        [0.169, 0.046],
        [0.192, 0.179],
        [0.182, 0.194],
        [0.146, 0.079],
        [0, 0.048],
      ],
      14,
    );
  }
  k.block(-4.497, 0.548, 0.866, 3.2, 1.68);
  k.shade(-4.435, 0.548, 1.427, 4.41);
}
function andon(g, k, x, z) {
  const lamp = place(g, x, 0, z);
  box(lamp, ink, 0, 0.11, 0, 0.441, 0.14, 0.441);
  box(lamp, materials().glow, 0, 0.543, 0, 0.367, 0.739, 0.367);
  for (const s of sides) {
    for (const v of sides) box(lamp, red, s * 0.186, 0.533, v * 0.186, 0.036, 0.796, 0.036);
  }
  for (let i = 0; i < 6; i++) box(lamp, cedar, 0, 0.187 + i * 0.146, 0, 0.406, 0.02, 0.406);
  box(lamp, ink, 0, 0.944, 0, 0.438, 0.069, 0.438);
  k.block(x, z, 0.445, 0.445, 0.99);
  k.pool(x, z, 3.24);
  k.shade(x, z, 0.843, 0.872);
}
export function teaService(group, k) {
  const g = place(group, 0, 0, 0);
  table(g, k);
  alcove(g, k);
  fan(g);
  pantry(g, k);
  andon(g, k, 4.305, -2.662);
  andon(g, k, -2.391, 2.476);
  batch(g);
  return steam(group);
}
