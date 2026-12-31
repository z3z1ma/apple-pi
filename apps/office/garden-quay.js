import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
import { rampFoot, rampHalf, rampRun, rampCentres, rampHeight } from "./garden-plan.js";
import { deckY } from "./promenade-plan.js";

const red = 0xa63d26,
  coal = 0x27353e,
  gold = 0xeab264,
  granite = 0xbcb7a4;
const mid = rampFoot - rampRun / 2,
  run = Math.hypot(rampRun, deckY),
  slope = -Math.atan2(deckY, rampRun);
const sides = [-1, 1];

function coping(g, x, a, b) {
  const z = (a + b) / 2;
  g.box(x, 0.46, z, 0.45, 0.92, b - a, granite);
  g.box(x, 0.94, z, 0.53, 0.075, b - a, coal);
  g.block(x, z, 0.5, b - a, 0, 0.98);
  if (x < 0) masonry(g, x, a, b);
}
// Three staggered courses of dressed stone, with the joints kept just
// behind the faces. The wall is also the sill of the market seen inland.
function masonry(g, x, a, b) {
  const stone = [0x736f6b, 0x93877c, 0x948880, 0x877972, 0x776f69];
  const bays = Math.ceil((b - a) / 1.24);
  for (let j = 0; j < 3; j++) {
    const n = bays + (j % 2);
    const width = (b - a) / n;
    for (let k = 0; k < n; k++) {
      g.box(
        x,
        j * 0.3 + 0.14,
        a + width * (k + 0.5),
        0.489,
        0.287,
        width - 0.016,
        stone[(j * 2 + k * 3 + j * k) % stone.length],
      );
    }
  }
}
function rail(g, z) {
  const post = 0.14;
  g.block(mid, z, rampRun, post, 0, deckY + 0.92);
  for (const [height, size, color] of [
    [0.8, 0.13, red],
    [0.4, 0.045, coal],
    [0.885, 0.045, coal],
  ]) {
    g.box(mid, deckY / 2 + height, z, run, size, size + 0.016, color, 0, 0, slope);
  }
  for (let k = 0; k < 4; k++) {
    const x = rampFoot - 0.1 - ((rampRun - 0.2) * k) / 4,
      y = rampHeight(x);
    g.box(x, y + 0.39, z, post, 0.9, post, red);
    g.box(x, y + 0.12, z, 0.178, 0.25, 0.178, coal);
    g.box(x, y + 0.25, z, 0.18, 0.03, 0.18, gold);
    g.box(x, y + 0.92, z, 0.167, 0.092, 0.167, coal);
    if (k % 2 === 1) continue;
    g.glow(x, y + 1.09, z, 0.159, 0.24, 0.159);
    g.box(x, y + 1.226, z, 0.252, 0.047, 0.252, coal);
    g.facet(x, y + 1.265, z, 0.224, 0.103, 0.224, coal);
    g.facet(x, y + 1.322, z, 0.077, 0.098, 0.077, gold);
    g.block(x, z, 0.2, 0.2, 0, y + 1.36);
    g.shine(x, z, 2, y + 0.044).quaternion.premultiply(
      new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), slope),
    );
  }
}
function approach(g, z) {
  // Offset the slab normal to the incline; the top spans exactly the two
  // butt lines. Transverse setts key into the dark granite margins.
  const depth = 0.19;
  g.box(
    mid + (Math.sin(slope) * depth) / 2,
    deckY / 2 - (Math.cos(slope) * depth) / 2,
    z,
    run,
    depth,
    rampHalf * 2,
    coal,
    0,
    0,
    slope,
  );
  for (let j = 0; j < 13; j++) {
    const x = rampFoot - (rampRun * (j + 0.5)) / 13;
    const n = 3 + (j % 2),
      d = (rampHalf * 2 - 0.52) / n;
    for (let k = 0; k < n; k++) {
      const tint = [0xb5a493, 0xc3b39e, 0xd0c4ac, 0xb3a696, 0xc4b39a][(k * 3 + j * 2 + k * j) % 5];
      g.box(x, rampHeight(x) - 0.031, z + (k - (n - 1) / 2) * d, run / 13 - 0.01, 0.074, d - 0.009, tint, 0, 0, slope);
    }
  }
  for (const side of sides) {
    const edge = z + side * (rampHalf - 0.12);
    rail(g, edge);
    g.box(mid, deckY / 2 - 0.42, edge, rampRun, 0.816, 0.23, coal, 0, 0, slope);
    g.box(mid, deckY / 2 + 0.004, z + side * (rampHalf - 0.215), run, 0.007, 0.037, gold, 0, 0, slope);
  }
}
// A pair of illuminated blades instead of a crossbar: the snowcap should
// stay framed all the way from the library steps to the moon window.
function silk(c) {
  c.fillStyle = "#16333f";
  c.fillRect(0, 0, 256, 1024);
  c.fillStyle = "#d84e30";
  c.beginPath();
  c.arc(128, 144, 86, 0, 7);
  c.fill();
  c.fillStyle = "#ffe4ab";
  c.beginPath();
  c.moveTo(10, 208);
  c.lineTo(91, 135);
  c.lineTo(105, 135);
  c.lineTo(134, 107);
  c.lineTo(156, 107);
  c.lineTo(183, 146);
  c.lineTo(246, 205);
  c.fill();
  c.fillStyle = "#16333f";
  c.beginPath();
  c.moveTo(0, 222);
  c.lineTo(108, 146);
  c.lineTo(104, 162);
  c.lineTo(146, 130);
  c.lineTo(172, 170);
  c.lineTo(170, 152);
  c.lineTo(256, 205);
  c.lineTo(256, 237);
  c.lineTo(0, 237);
  c.fill();
  c.fillStyle = "#e59d5d";
  for (let j = 0; j < 3; j++) c.fillRect(42 + 20 * j, 220 + j * 16, 172 - 40 * j, 6);
  c.textAlign = "center";
  c.font = "bold 106px serif";
  c.fillStyle = "#ffdd99";
  Array.from("西の市").forEach((char, k) => c.fillText(char, 128, 402 + k * 127));
  c.fillStyle = "#fff1d2";
  c.font = "bold 41px system-ui";
  c.fillText("WEST", 128, 775);
  c.fillText("MARKET", 128, 828);
  c.strokeStyle = "#d1a96e";
  c.lineWidth = 4;
  for (let j = 0; j < 5; j++)
    for (let k = -1; k <= 2; k++)
      for (let r = 8; r <= 64; r += 12) {
        c.beginPath();
        c.arc(k * 128 + (j % 2) * 64, 952 + j * 32, r, Math.PI, Math.PI * 2);
        c.stroke();
      }
}
function beacons(g) {
  const map = paint(256, 1024, silk);
  const cloth = g.form(
    new T.PlaneGeometry(),
    new T.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0xffbb82 }),
    false,
  );
  for (const s of sides) {
    const x = rampFoot + 0.21,
      z = s * 2.34;
    g.block(x, z, 0.62, 0.62, 0, 3.86);
    g.ao(x, z, 2.2, 2.2);
    g.shine(x, z, 3.7);
    g.box(x, 0.23, z, 0.57, 0.46, 0.57, coal);
    g.box(x, 1.98, z, 0.35, 3.47, 0.35, red);
    g.box(x, 0.49, z, 0.5, 0.08, 0.5, gold);
    g.box(x, 2.17, z, 0.41, 2.5, 0.62, coal);
    for (const direction of sides) {
      cloth(x + direction * 0.207, 2.17, z, 0.6, 2.4, 1, 0xffffff, (direction * Math.PI) / 2);
      g.glow(x, 2.17, z + direction * 0.314, 0.37, 2.34, 0.04);
      for (let k = -4; k <= 4; k++) g.box(x, 2.17 + k * 0.226, z + direction * 0.335, 0.385, 0.025, 0.03, red);
      for (const j of sides) g.box(x + j * 0.205, 2.17, z + direction * 0.32, 0.04, 2.42, 0.055, gold);
    }
    for (const y of [0.89, 3.45]) g.box(x, y, z, 0.56, 0.12, 0.76, red);
    g.box(x, 3.58, z, 0.8, 0.15, 1.04, coal);
    g.box(x, 3.69, z, 0.59, 0.1, 0.83, coal);
    g.facet(x, 3.78, z, 0.28, 0.28, 0.28, gold);
  }
}
export function approaches(g) {
  beacons(g);
  let last = -38.5;
  for (const z of rampCentres) {
    coping(g, -43.75, last, z - rampHalf);
    last = z + rampHalf;
    approach(g, z);
  }
  coping(g, -43.75, last, 38.5);
  coping(g, 43.75, -38.5, 38.5);
}
