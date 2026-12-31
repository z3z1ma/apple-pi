import { walks, altitude } from "./highland.js";
import { mountain } from "./places.js";
import {
  oval,
  rect,
  shape,
  stroke,
  grain,
  tree,
  bud,
  trace,
  trailhead,
  ink,
  paper,
  vermilion,
  gold,
  shadow,
  brick,
  honey,
  both,
} from "./atlas-print.js";

// A second sheet, with the same ten drawing units per metre. Keep the two
// projections independent; the gate is the registration mark in common.
export const uplands = { left: -77, top: -122, width: 154, height: 98 };
const spines = walks.map((walk) => walk.map(([x, , z]) => [x, z]));
const [entrance, west, east, pass] = spines;
const trails = { gate: entrance, falls: entrance, teahouse: west, summit: east, ridge: pass };
const indigo = "#243555";

// Alternating bands and a single oblique light reveal the terraces, cliff
// face and rounded switchbacks in the same survey the player walks on.
function relief(c) {
  const layer = document.createElement("canvas");
  layer.width = 744;
  layer.height = 672;
  const g = layer.getContext("2d"),
    pixels = g.createImageData(layer.width, layer.height);
  for (let j = 0; j < layer.height; j++) {
    const z = j / 8 - 122;
    for (let i = 0; i < layer.width; i++) {
      const x = i / 8 - 44,
        y = altitude(x, z),
        band = (y + 0.62) % 3;
      const sun = altitude(x + 0.28, z - 0.17) - altitude(x - 0.28, z + 0.17);
      const light = 36 * Math.tanh(sun * 1.4) + band * 3.5 - (band < 0.15 ? 24 : 0);
      const at = (j * layer.width + i) * 4;
      pixels.data[at] = 158 + light - y * 2.35;
      pixels.data[at + 1] = 173 + light - y * 1.13;
      pixels.data[at + 2] = 96 + light + y * 0.85;
      pixels.data[at + 3] = Math.min(1, (44 + x) / 9, (49 - x) / 9, (-z - 38) / 5) * 255;
    }
  }
  g.putImageData(pixels, 0, 0);
  c.drawImage(layer, -440, -1220, 930, 840);
}
function pagoda(c) {
  c.save();
  c.translate(-559, -1045);
  rect(c, ink, -2, -157, 4, 157);
  for (let i = 0; i < 6; i++) oval(c, brick, 0, -136 - i * 4, 7 - i, 2);
  for (let i = 0; i < 5; i++) {
    const w = 80 - i * 7,
      y = -24 * i;
    rect(c, ink, -w * 0.51, y - 28, w * 1.02, 32);
    rect(c, vermilion, -w * 0.48, y - 27, w * 0.96, 24);
    for (let k = -2; k <= 2; k++) rect(c, gold, w * k * 0.18 - 3, y - 17, 6, 11);
    shape(
      c,
      indigo,
      -w,
      y - 31,
      -w * 0.65,
      y - 29,
      0,
      y - 48,
      w * 0.65,
      y - 29,
      w,
      y - 31,
      w * 0.76,
      y - 20,
      0,
      y - 15,
      -w * 0.76,
      y - 20,
    );
    stroke(c, ink, 2);
    shape(
      c,
      honey,
      -w,
      y - 30,
      -w * 0.8,
      y - 25,
      0,
      y - 21,
      w * 0.8,
      y - 25,
      w,
      y - 30,
      w * 0.76,
      y - 22,
      0,
      y - 18,
      -w * 0.76,
      y - 22,
    );
  }
  c.restore();
}
function skyline(c, r) {
  const sky = c.createLinearGradient(0, -1220, 0, -250);
  sky.addColorStop(0, "#edab71");
  sky.addColorStop(0.22, "#ffe5af");
  sky.addColorStop(0.43, "#a3c7b5");
  sky.addColorStop(1, "#f9deb0");
  rect(c, sky, -770, -1220, 1540, 980);
  oval(c, "#da5a35", -563, -1081, 112);
  for (let k = 0; k < 15; k++) rect(c, "#ffeeb981", -741 + r() * 281, -1150 + 142 * r(), 16 + r() * 149, 2 + r() * 5);
  pagoda(c);
  for (let j = 0; j < 5; j++) {
    const base = -1015 + j * 172;
    const wash = c.createLinearGradient(0, base - 85, 0, base + 171);
    wash.addColorStop(0, ["#5f8486", "#467374", "#316162", "#35635a", "#2b5049"][j]);
    wash.addColorStop(1, "#f9e0af");
    c.beginPath();
    c.moveTo(-770, -240);
    for (let x = -770; x <= 770; x += 5)
      c.lineTo(x, base + 50 * Math.sin(x * 0.026 + j * 4) + 17 * Math.sin(x * 0.061 + j) + 8 * r());
    c.lineTo(770, -240);
    c.fillStyle = wash;
    c.fill();
    for (let n = 0; n < 27; n++) oval(c, "#fff2c48e", 1540 * r() - 770, base + 47 + 62 * r(), 100 * r(), 1 + r() * 5);
  }
}
function cedar(c, x, z, h) {
  oval(c, "#16344155", x + 7, z, h * 0.4, h * 0.13, -0.14);
  rect(c, ink, x - 2, z - h * 0.67, 4, h * 0.67);
  for (let j = 0; j < 4; j++) {
    const y = z - h * (0.14 + 0.18 * j),
      w = h * (0.32 - j * 0.044);
    shape(c, ink, x - w, y, x, y - 0.32 * h, x + w, y, x, y + 0.045 * h);
    shape(c, ["#365f50", "#3f7960", "#609262", "#8ea65c"][j], x - w, y - 2, x, y - 0.32 * h, x + 3, y - 0.09 * h);
  }
}
function forest(c, r) {
  for (let j = 0; j < 13; j++) {
    for (let i = 0; i < 26; i++) {
      const x = i * 60 - 744 + r() * 50,
        z = j * 54 - 948 + r() * 45;
      if (j < 3 && Math.abs(x) < 338) continue;
      cedar(c, x, z, 23 + r() * 58);
    }
  }
  for (const [x, z] of [
    [-7.7, -42],
    [5.7, -45],
    [8.8, -54],
    [-13.85, -55],
    [20, -61],
    [23, -79],
    [-31, -65],
    [-20, -98],
    [-31, -81],
    [-19.5, -81],
  ])
    tree(c, r, x * 10, z * 10, 23 + r() * 14, "red");
}
function road(c, points) {
  trace(c, points);
  stroke(c, ink, 43);
  stroke(c, "#c48b52", 39);
  stroke(c, paper, 32);
  c.save();
  c.lineCap = "butt";
  c.setLineDash([1.5, 6]);
  stroke(c, "#d4a86d", 31);
  c.restore();
}
function waterfall(c, r) {
  c.save();
  c.translate(0, -708);
  oval(c, ink, 0, 8, 104, 79);
  oval(c, "#31878f", 0, 15, 98, 70);
  stroke(c, "#93ded0", 5);
  for (let i = 0; i < 78; i++) rect(c, "#dcffe096", r() * 132 - 66, 20 + r() * 45, 4 + r() * 14, 2);
  for (let i = 0; i < 39; i++) {
    const a = i * 0.164;
    const x = Math.cos(a) * 105,
      z = Math.sin(a) * 79 + 9;
    oval(c, ink, x, z, 11 + r() * 8, 8 + r() * 7);
    oval(c, "#8c9764", x - 3, z - 4, 10, 8);
  }
  for (const side of both) {
    shape(c, "#2c4d53", 0, -116, 84 * side, -95, 100 * side, -23, 0, 0);
    for (let i = 0; i < 19; i++) {
      const x = side * (i * 3.45 + 3),
        top = -111 + 11 * r() + i * 0.23;
      c.beginPath();
      c.moveTo(x, top);
      c.bezierCurveTo(x + side * 22, -68, x - 9 * side, -72, x + side * 6, -40);
      c.quadraticCurveTo(x + side * 15, -33, x + side * 14, 15 + r() * 7);
      stroke(c, ["#9cdece", "#eefee9", "#6dbbb9", "#d9f9ef"][i % 4], 6);
    }
    for (let i = 0; i < 38; i++) oval(c, "#ecfff1cc", side * r() * 82, 12 + r() * 14, 3 + r() * 10, 2 + r() * 6);
  }
  c.restore();
}
function tea(c) {
  c.save();
  c.translate(-240, -870);
  rect(c, shadow, -70, -40, 140, 81);
  rect(c, brick, -65, -28, 130, 64);
  for (let i = -6; i <= 6; i++) {
    const x = i * 10;
    rect(c, i % 2 ? gold : paper, x - 4, -8, 8, 41);
    rect(c, brick, x - 4, 17, 8, 2);
  }
  rect(c, ink, -21, 2, 42, 39);
  for (const x of [-12, 0, 12]) rect(c, indigo, x - 5, 0, 11, 29);
  oval(c, paper, 0, 13, 7);
  oval(c, indigo, 0, 13, 4);
  shape(c, indigo, -96, -14, -47, -66, 47, -66, 96, -14, 82, -4, 0, 2, -82, -4);
  stroke(c, shadow, 3);
  for (let i = -14; i < 15; i++) {
    c.beginPath();
    c.moveTo(i * 3, -64);
    c.lineTo(i * 6, -2 - 0.06 * i * i);
    stroke(c, "#647790", 3);
  }
  rect(c, gold, -53, -67, 106, 4);
  for (const side of both) {
    oval(c, vermilion, side * 50, 13, 11, 14);
    stroke(c, shadow, 2);
    oval(c, gold, side * 50, 13, 5, 12);
  }
  c.restore();
}
function telescope(c) {
  c.save();
  c.translate(240, -1095);
  oval(c, indigo, 0, 0, 76);
  stroke(c, ink, 5);
  stroke(c, honey, 2);
  oval(c, "#47607c", 0, 0, 63);
  stroke(c, gold, 2);
  for (let i = 0; i < 36; i++) {
    c.rotate(Math.PI / 18);
    rect(c, honey, -1, 64, 2, i % 3 ? 4 : 9);
  }
  for (const side of both) {
    shape(c, gold, -7, -8, side * 41, 46, side * 31, 46, 0, 6, 7, -8);
    stroke(c, ink, 2);
  }
  rect(c, gold, -5, -15, 10, 67);
  c.translate(0, -17);
  c.rotate(0.51);
  rect(c, ink, -67, -17, 125, 34);
  rect(c, paper, -64, -14, 110, 28);
  rect(c, honey, -63, -4, 120, 15);
  rect(c, brick, -63, 7, 119, 6);
  rect(c, ink, 44, -11, 28, 22);
  for (const x of [-62, -42, 22, 41, 66]) {
    rect(c, indigo, x - 5, -17, 10, 34);
    rect(c, gold, x, -17, 4, 34);
  }
  oval(c, ink, -65, 0, 13, 24);
  stroke(c, gold, 4);
  oval(c, "#5cbfcb", -67, -2, 8, 17);
  oval(c, paper, -69, -8, 3, 5);
  c.restore();
}
function leaders(c) {
  for (const p of mountain) {
    trace(c, [p.label, [p.x, p.z]]);
    stroke(c, paper, 6);
    stroke(c, ink, 3);
    oval(c, ink, p.x * 10, p.z * 10, 7);
    stroke(c, paper, 3);
  }
}
export function panorama(canvas, miniature = false) {
  const scale = miniature ? 0.5 : 1.5;
  canvas.width = uplands.width * 10 * scale;
  canvas.height = uplands.height * 10 * scale;
  const c = canvas.getContext("2d");
  c.scale(scale, scale);
  c.translate(-uplands.left * 10, -uplands.top * 10);
  c.lineJoin = c.lineCap = "round";
  let seed = 89;
  const r = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  skyline(c, r);
  if (!miniature) {
    relief(c);
    forest(c, r);
  }
  waterfall(c, r);
  for (const path of spines) road(c, path);
  trailhead(c);
  tea(c);
  telescope(c);
  if (!miniature) grain(c, r);
}
export function mountainAir(c, frame, reduce, selected) {
  const t = reduce || frame.reduced ? 0 : performance.now() / 1000;
  c.save();
  c.clearRect(-770, -1220, 1540, 980);
  // Keep callout lines off the original: the pocket crop has no labels.
  leaders(c);
  c.globalAlpha = frame.night;
  rect(c, "#13245280", -770, -1220, 1540, 980);
  for (const s of both) {
    bud(c, -240 + s * 50, -857, 43);
    bud(c, s * 19, -368, 26);
  }
  for (let i = 0; i < 64; i++) oval(c, paper, ((i * 567) % 1530) - 770, -1215 + ((i * 101) % 125), 2 + Math.sin(t + i));
  c.globalAlpha = 1;
  for (let i = 0; i < 26; i++) {
    const phase = (i * 0.381 + t * 0.72) % 1;
    oval(c, "#edfef6ba", (i % 2 ? 1 : -1) * (18 + ((i * 7) % 59)), -805 + phase * 112, 2, 8);
  }
  if (selected) {
    c.lineJoin = c.lineCap = "round";
    trace(c, trails[selected.id]);
    stroke(c, paper, 17);
    stroke(c, "#a13522", 12);
    c.setLineDash([3, 19]);
    c.lineDashOffset = -t * 22;
    stroke(c, honey, 6);
    c.setLineDash([]);
    oval(c, vermilion, selected.x * 10, selected.z * 10, 14);
    stroke(c, paper, 4);
  }
  c.restore();
}
