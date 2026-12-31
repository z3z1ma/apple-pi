import * as T from "./graphics.js";
import { beam, box, materials, mesh, place } from "./architecture-kit.js";

const iron = 0x184340,
  green = 0x2f7163,
  brass = 0xe8ad59,
  cedar = 0xaa6639,
  honey = 0xe1a658,
  umber = 0x683726,
  terra = 0xc95b38,
  ivory = 0xffe3aa,
  sides = [-1, 1];
function turn(g, c, y, top, base, h, open = false, n = 16) {
  return mesh(g, new T.CylinderGeometry(top, base, h, n, 1, open), c, 0, y, 0);
}
function stand(g) {
  for (const s of sides) {
    for (const t of sides) {
      const x = s * 1.422,
        z = t * 0.438;
      box(g, iron, x, 0.4, z, 0.12, 0.8, 0.12);
      box(g, brass, x, 0.088, z, 0.144, 0.065, 0.144);
      beam(g, iron, [x, 0.49, z], [x - s * 0.244, 0.762, z], 0.06);
    }
    box(g, cedar, 0, 0.71, s * 0.487, 3.118, 0.134, 0.099);
    box(g, brass, 0, 0.71, s * 0.54, 3.127, 0.021, 0.021);
    box(g, iron, s * 1.42, 0.174, 0, 0.13, 0.083, 1.066);
  }
  for (let i = -2; i <= 2; i++) box(g, cedar, 0, 0.226, i * 0.176, 3.018, 0.059, 0.167);
  box(g, umber, 0, 0.792, 0, 3.194, 0.068, 1.148);
  for (let i = -3; i <= 3; i++) box(g, i % 2 ? honey : 0xeeb274, 0, 0.841, i * 0.163, 3.194, 0.052, 0.16);
}
function light(g, s) {
  const head = place(g, s * 1.076, 2.074, 0);
  turn(head, iron, 0.057, 0.031, 0.031, 0.146, true, 8);
  turn(head, green, -0.028, 0.084, 0.197, 0.116);
  turn(head, brass, -0.091, 0.199, 0.199, 0.019, true);
  turn(head, materials().glow, -0.104, 0.185, 0.152, 0.016);
}
function gantry(g, heading) {
  for (const s of sides) {
    const x = s * 1.516;
    box(g, iron, x, 1.53, 0, 0.067, 1.338, 0.067);
    box(g, brass, x, 0.954, 0, 0.092, 0.191, 0.092);
    beam(g, iron, [x, 1.862, 0], [s * 1.201, 2.177, 0], 0.044);
    box(g, brass, x, 2.181, 0, 0.094, 0.122, 0.094);
    light(g, s);
    heading(place(g, 0, 2.095, s * 0.065, s > 0 ? 0 : Math.PI));
  }
  box(g, iron, 0, 2.179, 0, 3.101, 0.068, 0.082);
  box(g, brass, 0, 2.095, 0, 1.377, 0.28, 0.117);
}
function watering(g, color) {
  turn(g, color, 0.149, 0.183, 0.178, 0.29);
  turn(g, brass, 0.267, 0.189, 0.187, 0.029, true);
  turn(g, iron, 0.297, 0.11, 0.11, 0.014);
  mesh(g, new T.TorusGeometry(0.141, 0.017, 5, 18), color, -0.176, 0.163, 0);
  beam(g, color, [0.114, 0.072, 0], [0.398, 0.344, 0], 0.072);
  const rose = mesh(g, new T.CylinderGeometry(0.079, 0.034, 0.058, 12), brass, 0.405, 0.356, 0);
  rose.rotation.z = -0.82;
  mesh(g, new T.TorusGeometry(0.144, 0.015, 5, 12, Math.PI), green, 0, 0.289, 0);
}
function press(g) {
  // Birch boards and thumb screws pinch the drying papers.
  for (let i = 0; i < 7; i++)
    box(g, i % 2 ? ivory : cedar, 0, 0.055 + 0.032 * i, 0, 0.626, 0.032, 0.54).rotation.y = 0.015 * Math.cos(i * 3);
  for (const y of [0.027, 0.274]) box(g, honey, 0, y, 0, 0.774, 0.047, 0.613);
  for (const s of sides)
    for (const t of sides) {
      const pin = place(g, s * 0.35, 0.174, t * 0.257);
      turn(pin, iron, 0, 0.013, 0.013, 0.361, false, 6);
      box(pin, brass, 0, 0.146, 0, 0.088, 0.032, 0.045).rotation.y = s * t * 0.614;
    }
}
function stores(g, index) {
  const side = index % 2 ? 1 : -1;
  watering(place(g, side * 0.815, 0.256, 0.108, side * 0.28), index % 2 ? green : terra);
  press(place(g, 0, 0.256, -0.033, 0.07));
  for (let k = 0; k < 3; k++) {
    const pile = place(g, side * (-0.702 - 0.439 * (k % 2)), 0.256, k === 2 ? 0.221 : -0.15);
    turn(pile, terra, 0.108, 0.154, 0.109, 0.216, true, 12);
    for (let j = 0; j <= k; j++) turn(pile, j % 2 ? terra : 0xe07b4c, 0.215 + j * 0.052, 0.171, 0.165, 0.049, true, 12);
    turn(pile, umber, 0.211 + k * 0.052, 0.159, 0.159, 0.021, false, 12);
  }
}
export function bench(g, index, heading) {
  stand(g);
  gantry(g, heading);
  stores(g, index);
}
export function planter(g, index, label) {
  const glaze = [green, terra, 0x426283, 0xe69b3f][index % 4];
  turn(g, umber, 0.887, 0.273, 0.271, 0.037);
  turn(g, glaze, 1.061, 0.267, 0.184, 0.317, true);
  turn(g, brass, 0.959, 0.208, 0.201, 0.02, true);
  turn(g, ivory, 1.175, 0.261, 0.252, 0.033, true);
  turn(g, glaze, 1.228, 0.286, 0.281, 0.067, true);
  turn(g, umber, 1.242, 0.28, 0.28, 0.023);
  for (let j = 0; j < 7; j++) {
    const a = j * 2.4,
      r = 0.179 + 0.048 * Math.cos(j + index);
    mesh(
      g,
      new T.IcosahedronGeometry(0.034),
      j % 2 ? 0x956137 : 0x73803c,
      r * Math.sin(a),
      1.251,
      r * Math.cos(a),
    ).scale.y = 0.59;
  }
  for (const s of sides) {
    const tag = place(g, 0, 1.036, s * 0.477, s > 0 ? 0 : Math.PI);
    tag.rotation.order = "YXZ";
    tag.rotation.x = -0.318;
    box(tag, iron, 0, 0, 0, 0.935, 0.374, 0.043);
    box(tag, brass, 0, 0, 0.02, 0.916, 0.355, 0.019);
    label(tag);
  }
}
