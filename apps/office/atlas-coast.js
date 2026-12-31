import { shoreline, shoreOutline, shops, stallRows, planters, benches, coast } from "./shore-plan.js";
import { pier, breakwater } from "./harbor-plan.js";
import { coastStops } from "./places.js";
import {
  oval,
  rect,
  shape,
  stroke,
  grain,
  tree,
  bud,
  trace,
  ink,
  paper,
  vermilion,
  gold,
  shadow,
  brick,
  honey,
  both,
  harbourGate,
} from "./atlas-print.js";

// The paper continues a little way into the garden, leaving room to
// register the same gate on both sheets. Bearings are always north-up.
export const waterfront = { left: -72, top: 20, width: 154, height: 98 };
const marine = "#1c5670",
  teal = "#227879",
  surf = "#d4f4db";

function swell(c, x, y, size) {
  c.save();
  c.translate(x, y);
  c.scale(size, size);
  for (let i = 0; i < 4; i++) {
    c.beginPath();
    c.moveTo(-22, 0);
    c.bezierCurveTo(12, -2, 4, -24, 29, -23);
    c.bezierCurveTo(40, -23, 44, -17, 47, -12);
    c.bezierCurveTo(36, -17, 29, -9, 36, -5);
    c.quadraticCurveTo(42, -1, 63, 0);
    c.fillStyle = i % 2 ? "#236686" : surf;
    c.fill();
    c.translate(2, 3);
    c.scale(0.96, 0.99);
  }
  for (const [a, b] of [
    [20, -28],
    [33, -30],
    [41, -26],
    [49, -20],
  ])
    oval(c, surf, a, b, 2);
  c.restore();
}
function tides(c, r, small) {
  const wash = c.createLinearGradient(0, 390, 0, 1170);
  wash.addColorStop(0, "#195479");
  wash.addColorStop(0.36, "#2b898b");
  wash.addColorStop(0.56, "#4ab4ad");
  wash.addColorStop(0.85, "#21768e");
  wash.addColorStop(1, "#1d5073");
  rect(c, wash, -720, 200, 1540, 980);
  for (let i = 0; i < (small ? 220 : 1500); i++) {
    const x = r() * 1540 - 720,
      z = 372 + r() * 805;
    oval(c, i % 2 ? "#f2ffdb52" : "#15396438", x, z, 4 + r() * 24, 1 + r() * 1.6, -0.035);
  }
  for (let j = 0; j < 10; j++)
    for (let i = 0; i < 10; i++) {
      const x = -685 + i * 166 + r() * 70,
        z = 417 + j * 84 + 32 * r();
      if (z > 935 && Math.abs(x - 30) < 410) continue;
      swell(c, x, z, 0.55 + r() * 0.69);
    }
}
function boat(c, x, z, s, color) {
  c.save();
  c.translate(x, z);
  c.scale(s, s);
  oval(c, "#123d5c66", 0, 10, 62, 9);
  rect(c, ink, -5, -116, 4, 121);
  shape(c, color, -4, -116, -48, -109, -4, -101);
  shape(c, paper, 3, -99, 49, -18, 3, -21);
  shape(c, honey, 3, -99, 9, -21, 3, -21);
  shape(c, paper, -10, -88, -12, -20, -47, -13);
  shape(c, color, -10, -88, -11, -44, -32, -39);
  shape(c, shadow, -68, -9, 73, -16, 48, 9, -47, 9);
  shape(c, color, -65, -6, 68, -12, 55, 1, -57, 2);
  for (let k = -2; k <= 2; k++) oval(c, gold, k * 15, -3, 2.2);
  rect(c, paper, -59, 8, 120, 3);
  for (let j = 0; j < 4; j++) rect(c, "#f9ead588", -39 + (j % 2) * 16, 15 + 6 * j, 74 - j * 12, 2);
  c.restore();
}
function garden(c, r, small) {
  rect(c, "#acc27f", -720, 200, 1540, 180);
  rect(c, ink, -720, 365, 1540, 15);
  rect(c, honey, -720, 362, 1540, 7);
  rect(c, paper, -27, 200, 54, 180);
  for (let j = 0; j < 3; j++)
    for (let i = -14; i <= 16; i++) {
      const x = i * 52 + r() * 19;
      if (Math.abs(x) < 64) continue;
      const z = 200 + j * 57 + r() * 38;
      if (small) oval(c, teal, x, z, 31);
      else tree(c, r, x, z, 26 + r() * 23, (i + j) % 5 ? "green" : "pink");
    }
}
function platform(c, areas) {
  const wood = areas === pier;
  for (const [left, right, top, bottom] of areas) {
    const x = left * 10,
      z = top * 10,
      w = (right - left) * 10,
      h = (bottom - top) * 10;
    rect(c, shadow, x - 3, z, w + 6, h + 9);
    rect(c, wood ? "#b36741" : "#747c75", x, z, w, h);
    for (let j = 0; j < h - 2; j += 6) rect(c, wood ? "#eeaf69" : "#d9cba6", x, z + j, w, 4);
    for (const k of [x, x + w])
      for (let y = z + 10; y < z + h; y += 29) {
        oval(c, ink, k, y, 4.5);
        oval(c, honey, k, y, 2.5);
      }
  }
}
function land(c, r) {
  trace(c, shoreOutline);
  stroke(c, "#9ee7c731", 66);
  stroke(c, "#c5ffe548", 26);
  stroke(c, surf, 14);
  stroke(c, ink, 8);
  c.fillStyle = "#edd3a1";
  c.fill();
  c.save();
  c.clip();
  for (let i = 0; i < 2200; i++)
    rect(c, i % 2 ? "#fff8dc63" : "#7d4c3224", -440 + r() * 1040, 380 + 520 * r(), 7 + r() * 10, 3);
  rect(c, paper, -440, 698, 1040, 42);
  rect(c, paper, -22, 380, 44, 440);
  rect(c, paper, -229, 607, 38, 183);
  for (const x of [-330, 210]) rect(c, paper, x - 19, 720, 38, 130);
  c.lineCap = "butt";
  trace(
    c,
    shoreline.map(([x, z]) => [x, z - 2]),
  );
  stroke(c, ink, 44);
  stroke(c, "#a45535", 40);
  c.setLineDash([3, 1.5]);
  stroke(c, "#f1a659", 38);
  c.restore();
  platform(c, pier);
  platform(c, breakwater);
}
function cottage(c, x, z, w, h, i) {
  c.save();
  c.translate(x * 10, z * 10);
  c.scale(w / 7, h / 6);
  const wall = ["#eca852", "#7caaaa", "#d87554", "#aab378"][i % 4],
    roof = [brick, marine, "#a23e38", ink][i % 4];
  rect(c, "#3726205c", -28, -24, 72, 65);
  rect(c, ink, -34, -31, 68, 63);
  rect(c, wall, -32, -17, 64, 46);
  for (const side of both) {
    rect(c, paper, side * 20 - 8, 2, 16, 21);
    rect(c, teal, side * 20 - 6, 4, 12, 16);
    rect(c, gold, side * 20 - 1, 4, 2, 16);
  }
  rect(c, ink, -7, 6, 14, 24);
  for (let j = -3; j <= 3; j++) rect(c, j % 2 ? paper : roof, j * 4 - 2, 3, 4, 7);
  shape(c, roof, -38, -9, -29, -39, 28, -39, 38, -9, 38, -3, -38, -3);
  stroke(c, shadow, 2.5);
  for (let j = -4; j <= 4; j++) rect(c, "#ffefa844", j * 7, -36, 2, 27);
  rect(c, honey, -37, -7, 74, 3);
  rect(c, roof, 16, -47, 11, 16);
  rect(c, paper, 14, -47, 15, 3);
  c.restore();
}
function pressHouse(c) {
  c.save();
  c.translate(-210, 600);
  rect(c, ink, -56, -46, 112, 92);
  rect(c, brick, -54, -43, 108, 86);
  for (let i = -5; i <= 5; i++) rect(c, "#ffbc8238", -54, i * 7, 108, 2);
  shape(c, marine, -64, -22, 0, -76, 64, -22, 63, -14, -64, -14);
  stroke(c, ink, 3);
  shape(c, paper, -57, -20, 0, -66, 57, -20);
  shape(c, brick, -49, -21, 0, -58, 49, -21);
  oval(c, teal, 0, -34, 11);
  stroke(c, honey, 4);
  rect(c, paper, -22, -11, 44, 57);
  rect(c, ink, -18, 0, 36, 46);
  rect(c, marine, -23, -11, 46, 16);
  for (let k = -3; k <= 3; k++) rect(c, honey, k * 5 - 1, -7, 3, 9);
  for (const side of both) {
    const x = 37 * side;
    rect(c, paper, x - 11, -6, 22, 41);
    rect(c, teal, x - 9, -4, 18, 35);
    rect(c, gold, x - 1, -4, 2, 35);
    rect(c, honey, x - 9, 10, 18, 3);
    oval(c, vermilion, side * 10, 18, 9);
    stroke(c, gold, 2);
    oval(c, ink, side * 10, 18, 4);
  }
  c.restore();
}
function stalls(c) {
  for (const [i, z] of stallRows.entries())
    for (const s of both) {
      const x = s * 37.8,
        y = z * 10,
        color = [teal, vermilion, marine, brick][i];
      rect(c, shadow, x - 17, y - 22, 34, 44);
      for (let j = -4; j <= 4; j++) rect(c, j % 2 ? paper : color, x - 15, y - 2 + j * 4.5, 30, 4.5);
      rect(c, "#36182650", x, y - 20, 15, 40);
      oval(c, gold, x - s * 16, y, 4.5);
      stroke(c, brick, 2);
    }
}
function market(c) {
  stalls(c);
  for (const [i, [x, z, w, d, , angle]] of shops.entries()) {
    const turned = Math.abs(Math.sin(angle)) > 0.5;
    cottage(c, x, z, turned ? d : w, turned ? w : d, i);
  }
  for (let i = 0; i < 4; i++) cottage(c, -21 + (i - 1.5) * 7.15, 49.5, 6.5, 6, i);
  for (const s of both) for (const j of both) cottage(c, -21 + s * 11.64, 60 + j * 3.8, 6, 7, 2 + s + j);
  pressHouse(c);
}
function tower(c) {
  c.save();
  c.translate(-330, 1040);
  oval(c, "#45363166", 17, 27, 53, 15);
  oval(c, shadow, 0, 22, 44, 13);
  shape(c, paper, -35, 22, -21, -89, 21, -89, 35, 22);
  stroke(c, ink, 3);
  for (const y of [-69, -25]) {
    const w = 32 + y * 0.12;
    shape(c, vermilion, -w, y, w, y, w + 3, y + 22, -w - 3, y + 22);
    rect(c, ink, -4, y + 3, 8, 12);
  }
  shape(c, "#052c5052", 10, -89, 21, -89, 34, 22, 12, 22);
  rect(c, marine, -10, 3, 20, 20);
  oval(c, marine, 0, 3, 10, 6);
  rect(c, ink, -31, -98, 62, 12);
  rect(c, honey, -31, -95, 62, 3);
  rect(c, shadow, -23, -132, 46, 34);
  rect(c, gold, -20, -130, 40, 29);
  for (let i = -2; i <= 2; i++) rect(c, ink, i * 10 - 1, -131, 2, 32);
  shape(c, vermilion, -30, -130, 0, -153, 30, -130);
  stroke(c, shadow, 3);
  rect(c, ink, -2, -164, 4, 13);
  oval(c, gold, 0, -164, 4);
  c.restore();
}
function rose(c) {
  c.save();
  c.translate(420, 820);
  oval(c, paper, 0, 0, 35);
  stroke(c, marine, 6);
  for (let k = 0; k < 8; k++) {
    c.rotate(Math.PI / 4);
    const len = k % 2 ? 31 : 19;
    shape(c, marine, -6, 6, 0, len, 6, 6, 0, 0);
    shape(c, teal, 0, len, 6, 6, 0, 0);
  }
  oval(c, vermilion, 0, 0, 7);
  c.restore();
}
export function harbour(canvas, miniature = false) {
  const scale = miniature ? 0.5 : 1.5;
  canvas.width = waterfront.width * 10 * scale;
  canvas.height = waterfront.height * 10 * scale;
  const c = canvas.getContext("2d");
  c.scale(scale, scale);
  c.translate(-waterfront.left * 10, -waterfront.top * 10);
  c.lineJoin = c.lineCap = "round";
  let seed = 73;
  const r = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  tides(c, r, miniature);
  garden(c, r, miniature);
  land(c, r);
  harbourGate(c);
  market(c);
  rose(c);
  tower(c);
  boat(c, 712, 684, 1.4, vermilion);
  boat(c, 636, 754, 0.68, marine);
  boat(c, -575, 832, 0.96, teal);
  boat(c, -138, 1124, 1.12, vermilion);
  if (!miniature) {
    for (const [x, z, size] of planters) tree(c, r, x * 10, z * 10, size * 19);
    for (const x of benches) {
      const y = (coast(x) - 5.41) * 10;
      rect(c, ink, x * 10 - 13, y - 6, 26, 12);
      rect(c, honey, x * 10 - 11, y - 4, 22, 3);
      rect(c, honey, x * 10 - 11, y + 1, 22, 3);
    }
    grain(c, r);
  }
}
function glitter(c, t) {
  for (let i = 0; i < 64; i++) {
    const x = ((i * 619) % 1500) - 685,
      z = 926 + ((i * 31) % 233);
    if (Math.abs(x + 330) < 66 || Math.abs(x - 210) < 65) continue;
    const phase = i * 1.7 + 1.4 * t;
    oval(c, "#e2f7d7c4", x + 5 * Math.sin(phase), z, 8 + 7 * Math.cos(phase), 1.45);
  }
}
function beacon(c, t, night) {
  c.save();
  c.globalAlpha = night;
  rect(c, "#1229508c", -720, 200, 1540, 980);
  for (const z of stallRows) for (const side of both) bud(c, side * 22, z * 10, 30);
  for (const side of both) {
    bud(c, side * 26, 380, 31);
    bud(c, 210 + side * 49, 1060, 37);
    bud(c, -210 + side * 38, 607, 32);
  }
  c.globalAlpha = 0.25 + night * 0.75;
  c.translate(-330, 924);
  c.rotate(t * 0.4);
  const light = c.createLinearGradient(0, 0, 550, 0);
  light.addColorStop(0, paper);
  light.addColorStop(1, "#ffe99100");
  shape(c, light, 0, -3, 550, -92, 550, 92, 0, 3);
  bud(c, 0, 0, 73);
  c.restore();
}
export function coastAir(c, frame, reduce, selected) {
  const t = reduce || frame.reduced ? 0 : performance.now() / 1000;
  c.save();
  c.clearRect(-720, 200, 1540, 980);
  glitter(c, t);
  beacon(c, t, frame.night);
  for (const p of coastStops) {
    trace(c, [p.label, [p.x, p.z]]);
    stroke(c, paper, 6);
    stroke(c, p === selected ? brick : ink, 3);
    oval(c, p === selected ? vermilion : ink, p.x * 10, p.z * 10, p === selected ? 14 : 7);
    stroke(c, paper, 3);
  }
  c.restore();
}
