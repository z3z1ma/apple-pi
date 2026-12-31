import * as T from "./graphics.js";
import { beam, box, mesh, panel, place } from "./architecture-kit.js";
import { cloth, sewing } from "./tailor-print.js";

const brass = 0xffc570,
  ivory = 0xffecc8,
  indigo = 0x223254,
  rosewood = 0x672d25,
  cedar = 0xaa5335,
  saffron = 0xe9952e,
  sides = [-1, 1];

function silk(i) {
  const map = cloth(i);
  return new T.MeshLambertMaterial({
    map,
    emissiveMap: map,
    emissive: 0xffc9aa,
    emissiveIntensity: 0.24,
    side: T.DoubleSide,
  });
}

// Give the printer one flat cutting pattern, then lift each row to throw
// pleats into the hem. The sleeve and shoulder meet on the same repeat.
function cut(g, fabric, rows, divisions, fold) {
  const geo = new T.PlaneGeometry(1, 1, divisions, rows.length - 1);
  const { position, uv } = geo.attributes;
  rows.forEach(([left, right, y, z, depth, v = y], j) => {
    for (let i = 0; i <= divisions; i++) {
      const t = i / divisions,
        x = left + (right - left) * t,
        k = j * (divisions + 1) + i;
      position.setXYZ(k, x, y, z + depth * fold(t));
      uv.setXY(k, x * 2.6, v * 2.6);
    }
  });
  geo.computeVertexNormals();
  mesh(g, geo, fabric, 0, 0, 0);
}

function jacket(g, fabric) {
  const pleat = (t) => Math.sin(8 * Math.PI * t);
  cut(
    g,
    fabric,
    [
      [-0.112, 0.112, 2.088, -0.233, 0],
      [-0.29, 0.29, 2.025, -0.213, 0.014],
      [-0.252, 0.252, 1.716, -0.176, 0.012],
      [-0.238, 0.238, 1.55, -0.163, 0.006],
      [-0.308, 0.308, 1.103, -0.139, 0.037],
    ],
    24,
    pleat,
  );
  for (const s of sides) {
    cut(
      g,
      fabric,
      [
        [s * 0.264, s * 0.575, 2.025, -0.223, 0],
        [s * 0.217, s * 0.57, 1.8, -0.213, 0.017],
        [s * 0.275, s * 0.553, 1.477, -0.191, 0.026],
      ],
      12,
      (t) => Math.sin(4 * Math.PI * t),
    );
    beam(g, indigo, [s * 0.561, 2.027, -0.211], [s * 0.54, 1.473, -0.174], 0.041, 0.041);
    beam(g, brass, [s * 0.575, 2.027, -0.189], [s * 0.555, 1.475, -0.151], 0.012, 0.021);
    beam(g, cedar, [0, 2.139, -0.245], [s * 0.52, 2.01, -0.245], 0.042);
    beam(g, brass, [s * 0.56, 2.256, -0.255], [s * 0.56, 2.34, -0.255], 0.023);
  }
  beam(g, brass, [-0.68, 2.256, -0.255], [0.68, 2.256, -0.255], 0.026);
  const hook = mesh(g, new T.TorusGeometry(0.048, 0.009, 5, 14, Math.PI * 1.53), brass, 0, 2.244, -0.246);
  hook.rotation.z = -Math.PI / 2;
  box(g, brass, 0, 2.164, -0.246, 0.018, 0.079, 0.018);
  panel(g, indigo, [-0.112, 2.088, -0.197], [0.112, 2.088, -0.197], [0, 1.862, -0.154], [0, 1.862, -0.154]);
  beam(g, ivory, [-0.129, 2.097, -0.183], [0.002, 1.857, -0.156], 0.041);
  beam(g, ivory, [0.129, 2.097, -0.177], [-0.119, 1.664, -0.15], 0.051);
  box(g, indigo, 0, 1.605, -0.14, 0.522, 0.161, 0.053);
  for (const s of sides) box(g, saffron, 0, 1.605 + s * 0.069, -0.11, 0.521, 0.018, 0.012);
  box(g, brass, 0, 1.605, -0.107, 0.526, 0.016, 0.012);
  box(g, ivory, -0.064, 1.605, -0.09, 0.063, 0.063, 0.022).rotation.z = 0.785;
}

function bolt(g, fabric, length, r, unrolled = false) {
  const body = new T.CylinderGeometry(r, r, length, 16, 1, true, Math.PI);
  const uv = body.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i),
      v = uv.getY(i);
    // The loose end peels away at 5/8 of a turn. Turn the print with it.
    if (unrolled) uv.setXY(i, (0.5 - v) * length * 2.6, (0.383 + (u - 0.625) * 2 * Math.PI * r) * 2.6);
    else uv.setXY(i, u * 2, (v * length) / (Math.PI * r));
  }
  mesh(g, body, fabric, 0, 0, 0);
  for (const s of sides) {
    const y = (s * length) / 2;
    mesh(g, new T.CylinderGeometry(r, r, 0.008, 16), ivory, 0, y, 0);
    mesh(g, new T.CircleGeometry(r * 0.41, 12), cedar, 0, y + s * 0.006, 0).rotation.x = (-s * Math.PI) / 2;
    mesh(g, new T.CircleGeometry(r * 0.264, 12), indigo, 0, y + s * 0.008, 0).rotation.x = (-s * Math.PI) / 2;
    mesh(g, new T.CylinderGeometry(r + 0.002, r + 0.002, 0.014, 16, 1, true), brass, 0, y - s * 0.038, 0);
  }
}

function shelves(g, fabrics, s) {
  for (const x of [-0.372, 0.372]) box(g, rosewood, x, 1.703, -0.29, 0.041, 1.322, 0.394);
  for (const y of [1.04, 1.417, 2.318]) {
    box(g, cedar, 0, y, -0.28, 0.794, 0.054, 0.414);
    box(g, brass, 0, y, -0.071, 0.782, 0.012, 0.009);
  }
  for (let i = 0; i < 3; i++) {
    const x = (i - 1) * 0.233;
    bolt(place(g, x, 1.855, -0.24), fabrics[s > 0 ? i + 1 : 2 - i], 0.81, 0.109);
    box(g, indigo, x, 1.412, -0.057, 0.176, 0.054, 0.021);
    box(g, ivory, x, 1.412, -0.045, 0.078, 0.011, 0.009);
  }
  const colors = [0x2a8281, ivory, 0xd64234, saffron];
  for (let j = 0; j < 4; j++) {
    const towel = place(g, 0.018 * Math.sin(j * 5), 1.106 + 0.078 * j, -0.249, 0.045 * Math.cos(j * 3));
    mesh(towel, new T.RoundedBoxGeometry(0.6, 0.078, 0.341, 1, 0.036), colors[s > 0 ? j : 3 - j], 0, 0, 0);
  }
}

function counter(g) {
  box(g, rosewood, 0, 0.535, 0.237, 2.864, 0.87, 0.486);
  box(g, indigo, 0, 0.163, 0.242, 2.89, 0.121, 0.512);
  box(g, cedar, 0, 0.979, 0.246, 2.889, 0.087, 0.54);
  box(g, brass, 0, 0.961, 0.516, 2.884, 0.012, 0.009);
  for (let i = -36; i <= 36; i++) {
    const d = i % 5 ? 0.022 : 0.062;
    box(g, indigo, i * 0.039, 1.024, 0.507 - d / 2, 0.005, 0.003, d);
  }
  for (let i = -2; i <= 2; i++) {
    const x = i * 0.56;
    for (let j = 0; j < 3; j++) {
      const y = 0.349 + 0.227 * j;
      box(g, cedar, x, y, 0.477, 0.531, 0.207, 0.041);
      box(g, rosewood, x, y, 0.49, 0.486, 0.159, 0.024);
      box(g, brass, x, y, 0.504, 0.14, 0.064, 0.014);
      box(g, indigo, x, y, 0.513, 0.092, 0.031, 0.009);
      box(g, brass, x, y - 0.018, 0.525, 0.108, 0.018, 0.026);
    }
  }
}

function drape(g, fabric) {
  const roll = place(g, 0, 1.142, 0.184);
  roll.rotation.z = Math.PI / 2;
  bolt(roll, fabric, 0.741, 0.115, true);
  // V follows the path down over the lip, not the vertical projection.
  cut(
    g,
    fabric,
    [
      [-0.315, 0.315, 1.223, 0.265, 0, 0.383],
      [-0.315, 0.315, 1.032, 0.493, 0, 0.074],
      [-0.315, 0.315, 1.016, 0.53, 0, 0.034],
      [-0.315, 0.315, 0.981, 0.546, 0, 0],
      [-0.315, 0.315, 0.81, 0.561, 0.014, -0.171],
      [-0.329, 0.329, 0.362, 0.563, 0.022, -0.619],
    ],
    30,
    (t) => Math.sin(t * 10 * Math.PI),
  );
  for (let i = -11; i <= 11; i++) {
    const x = i * 0.028;
    box(g, ivory, x, 0.337, 0.563 + 0.022 * Math.sin((0.5 + x / 0.658) * 10 * Math.PI), 0.012, 0.062, 0.009);
  }
}

export function tailorCraft(g) {
  const fabrics = [0, 1, 2, 3].map(silk);
  counter(g);
  box(g, rosewood, 0, 2.319, -0.289, 1.323, 0.059, 0.399);
  for (const s of sides) shelves(place(g, 1.049 * s, 0, 0), fabrics, s);
  jacket(g, fabrics[1]);
  drape(place(g, -0.936, 0, 0), fabrics[0]);
  sewing(place(g, 0, 1.023, 0.251));
  for (let i = 0; i < 3; i++) {
    const roll = place(g, 0.856 + i * 0.132, i === 1 ? 1.368 : 1.151, 0.251);
    roll.rotation.x = Math.PI / 2;
    bolt(roll, fabrics[3 - i], 0.502, 0.126);
  }
}
