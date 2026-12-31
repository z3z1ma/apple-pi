import { CatmullRomCurve3, Vector3 } from "./graphics.js";
import { waterStops } from "./water-walk.js";
import { places } from "./places.js";
import { sections } from "./promenade-plan.js";
import { orchardTrees, terraceBuds } from "./garden-ridge.js";
import { basins, trails, grove, rampCentres, rampFoot, rampRun, rampHalf } from "./garden-plan.js";

// Ten drawing units per metre. Keep the roof prints and the moving layer in
// exactly the same projection, including at the edges of the garden.
const ink = "#283f40",
  paper = "#fff6d9",
  vermilion = "#cb4526",
  both = [-1, 1];
function oval(c, color, x, y, w, h = w, a = 0) {
  c.beginPath();
  c.ellipse(x, y, w, h, a, 0, 2 * Math.PI);
  c.fillStyle = color;
  c.fill();
}
function rect(c, color, x, y, w, h) {
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
}
function shape(c, color, ...points) {
  c.beginPath();
  for (let i = 0; i < points.length; i += 2) c.lineTo(points[i], points[i + 1]);
  c.closePath();
  c.fillStyle = color;
  c.fill();
}
function stroke(c, color, width) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke();
}
function tree(c, r, x, y, s, species = "green") {
  const leaves =
    species === "pink"
      ? ["#844f4c", "#ce7370", "#f5a391", "#ffcbb5", "#ffebcc"]
      : species === "red"
        ? ["#662f28", "#a74229", "#da6c35", "#fa9842", "#ffdb6c"]
        : ["#244a44", "#467660", "#7c9e57", "#b1bd5c", "#e0db83"];
  oval(c, "#35493155", x + s * 0.48, y + s * 0.36, s, s * 0.91);
  oval(c, leaves[0], x, y, s * 0.87, s * 0.87);
  for (let i = 0; i < 18; i++) {
    const a = 2.4 * i,
      d = s * (0.69 - i * 0.034),
      px = x + d * Math.cos(a),
      py = y + d * Math.sin(a),
      size = s * (0.25 + r() * 0.23);
    const light = py + px < x + y ? 2 : 1;
    oval(c, leaves[light - 1], px, py, size, size * 0.91);
    oval(c, leaves[light], px - 1, py - 2, size * 0.95, size * 0.8);
    for (let k = 0; k < 7; k++)
      oval(
        c,
        leaves[light + 1 + (k % 2)],
        px - size * (r() - 0.35),
        py - size * r(),
        size * 0.23,
        size * 0.12,
        -0.42 + r(),
      );
  }
}
// The walkway mesh and the banks in garden-paths use the same splines.
function survey(points, closed = false) {
  const line = new CatmullRomCurve3(
    points.map(([x, z]) => new Vector3(x, 0, z)),
    closed,
  );
  return line.getPoints(points.length * 8).map(({ x, z }) => [x, z]);
}
function trace(c, points) {
  c.beginPath();
  for (const [x, z] of points) c.lineTo(10 * x, 10 * z);
}
function pond(c, r, { outline, x, z }) {
  c.save();
  trace(c, survey(outline, true));
  c.closePath();
  stroke(c, "#817659", 6);
  c.fillStyle = "#339594";
  c.fill();
  c.clip();
  stroke(c, "#173e4e65", 16);
  stroke(c, "#b3eac5", 4);
  for (let i = 0; i < 75; i++) {
    const dx = x * 10 + r() * 90 - 45,
      dy = z * 10 + r() * 64 - 32;
    rect(c, i % 2 ? "#fffad484" : "#11536675", dx, dy, 3 + r() * 10, 1.2);
    if (i % 3 === 0 && Math.abs(dx - x * 10) > 20) oval(c, i % 2 ? "#a9c952" : "#619352", dx, dy, 5, 3);
  }
  for (const s of both) {
    const dx = x * 10 + 12 * s,
      dy = z * 10 + 4 * s;
    oval(c, paper, dx, dy, 6, 2.4, s * 0.45);
    oval(c, vermilion, dx + 2, dy + s, 2.7, 2, s * 0.45);
  }
  c.restore();
}

function deck(c, points, width) {
  c.save();
  c.lineCap = "butt";
  trace(c, points);
  stroke(c, "#493f35", width + 3);
  stroke(c, "#e4a057", width);
  c.setLineDash([3.6, 1.6]);
  stroke(c, "#b66538", width - 3);
  c.restore();
}
function river(c, r) {
  const water = c.createLinearGradient(-590, 0, -437, 0);
  water.addColorStop(0, "#317786");
  water.addColorStop(0.72, "#43aba6");
  water.addColorStop(1, "#255464");
  rect(c, water, -590, -390, 150, 780);
  for (let i = 0; i < 390; i++) {
    const x = -590 + 130 * r(),
      y = 770 * r() - 385;
    rect(c, i % 3 ? "#b2f2d075" : "#103c5e66", x, y, 4 + r() * 15, 1 + r() * 2);
  }
  // The setting sun broken into little patches on the water.
  for (let i = 0; i < 75; i++) rect(c, i % 2 ? "#ffbf6cce" : paper, -589 + 80 * r(), (r() - r()) * 54, 2 + r() * 18, 2);
  const z = 252;
  oval(c, "#2145539c", -533, z, 12, 28);
  shape(c, brick, -537, z - 30, -527, z - 9, -530, z + 23, -539, z + 30, -546, z + 9, -546, z - 17);
  stroke(c, shadow, 2);
  oval(c, honey, -537, z, 7, 23);
  rect(c, ink, -545, z - 12, 16, 20);
  for (let j = -2; j <= 2; j++) rect(c, "#d4d9ba", -544, z - 3 + j * 3, 14, 1);
  oval(c, vermilion, -537, z + 14, 4);
}
// Seto River Line. The sun roundel on the wheelhouse echoes the sign
// on shore. This is a printed symbol, not the launch's current position.
function ferry(c) {
  c.save();
  c.translate(-547, -249);
  for (const side of both) {
    shape(c, "#bcebdc", side * 14, -5, side * 30, -49, side * 18, -35);
    rect(c, paper, side * 23 - 4, -28, 8, 2);
  }
  oval(c, shadow, 4, 1, 20, 43);
  c.beginPath();
  c.moveTo(-15, -37);
  c.quadraticCurveTo(-23, 24, 0, 41);
  c.quadraticCurveTo(23, 24, 15, -37);
  c.closePath();
  c.fillStyle = ink;
  c.fill();
  stroke(c, paper, 3);
  rect(c, honey, -12, -33, 24, 55);
  for (const y of [-30, -26, 18]) rect(c, brick, -12, y, 24, 2);
  rect(c, ink, -14, -22, 28, 39);
  for (const x of [-10, -2, 6]) rect(c, "#8bd4c2", x, 9, 5, 5);
  rect(c, paper, -12, -20, 24, 27);
  oval(c, vermilion, 0, -6, 8);
  shape(c, vermilion, 0, -29, -22, -39, 0, -39);
  oval(c, gold, 0, 26, 4);
  c.restore();
  oval(c, ink, -485, -249, 12);
  stroke(c, paper, 3);
  oval(c, "#fd9051", -485, -249, 7);
}
function quay(c) {
  c.save();
  const edge = sections.map(([z, x]) => [x, z]);
  trace(c, [...edge, ...sections.map(([z, , x]) => [x, z]).reverse()]);
  c.closePath();
  stroke(c, shadow, 6);
  c.fillStyle = "#b86a42";
  c.fill();
  c.clip();
  for (let y = -300; y < 300; y += 5) {
    rect(c, "#804029", -520, y, 90, 1);
    rect(c, "#ffc486", -520, y + 1, 90, 1.6);
  }
  trace(
    c,
    sections.map(([z, x, w]) => [(x + w) / 2, z]),
  );
  stroke(c, brick, 16);
  stroke(c, "#f4d9a6", 12);
  c.restore();
  trace(c, edge);
  stroke(c, vermilion, 4);
  for (const [z, x] of sections) oval(c, gold, x * 10, 10 * z, 2.8);
  for (const z of rampCentres)
    deck(
      c,
      [
        [rampFoot - rampRun, z],
        [rampFoot + 2, z],
      ],
      20 * rampHalf,
    );
  for (const z of [-171, 170]) {
    rect(c, ink, -498, z - 17, 15, 34);
    for (const x of [-495, -490]) rect(c, honey, x, z - 15, 3, 30);
  }
  oval(c, vermilion, -507, 0, 10, 15);
  stroke(c, shadow, 2);
  oval(c, gold, -507, 0, 6, 11);
}
// The tailor's scalloped awning opens east, towards the south ramp.
function tailor(c) {
  const indigo = "#243860";
  c.save();
  c.translate(-479, 245.5);
  rect(c, shadow, -16, -20, 34, 45);
  rect(c, indigo, -14, -21, 29, 42);
  rect(c, gold, -13, -20, 2, 40);
  for (let k = -3; k <= 3; k++) {
    const dye = k % 2 ? indigo : paper;
    rect(c, dye, 1, k * 6 - 3, 13, 6);
    oval(c, dye, 14, k * 6, 3);
  }
  rect(c, honey, 0, -22, 2, 44);
  oval(c, gold, -5, 0, 10);
  oval(c, indigo, -5, 0, 8);
  for (const side of both) {
    oval(c, paper, -9, side * 3, 2);
    shape(c, paper, -9, side * 3, 1, -side * 4, -2, 0);
  }
  c.restore();
}
function stalls(c) {
  for (const [z, color, h] of [
    [-56.5, "#27415a", 23],
    [52.5, "#226450", 19],
    [107, vermilion, 19],
  ]) {
    rect(c, shadow, -470, z - h - 2, 32, 2 * h + 4);
    rect(c, color, -468, z - h, 28, 2 * h);
    for (let k = -3; k <= 3; k++) {
      rect(c, gold, -466, z + k * 5, 25, 1.5);
      rect(c, k % 2 ? paper : vermilion, -473, z + k * 5 - 2, 8, 4.5);
    }
    rect(c, gold, -454, z - h - 2, 3, 2 * h + 4);
    for (const side of both) oval(c, "#ffdd75", -469, z + side * h, 3.5);
  }
}
function ground(c, r) {
  rect(c, "#f5e6bc", -600, -420, 1320, 840);
  rect(c, "#b8c77e", -440, -390, 1130, 780);
  for (let i = 0; i < 2240; i++)
    oval(c, i % 2 ? "#ebdf8438" : "#36805b29", r() * 1114 - 432, r() * 764 - 382, 22 * r(), 17 * r());
  // East bank and the mosaic landing between walk and canopy.
  const hill = c.createLinearGradient(370, 0, 450, 0);
  hill.addColorStop(0, "#37563500");
  hill.addColorStop(0.3, "#22513b4d");
  hill.addColorStop(1, "#fffbb257");
  rect(c, hill, 370, -390, 320, 780);
  const paths = trails.map((t) => ({ ...t, points: survey(t.points) }));
  for (const [color, padding] of [
    ["#70774c", 3],
    ["#fae6b7", 0],
  ]) {
    for (const trail of paths) {
      trace(c, trail.points);
      stroke(c, color, trail.width * 10 + padding);
    }
  }
  for (const basin of basins) pond(c, r, basin);
  for (const trail of paths) if (trail.cedar) deck(c, trail.points, trail.width * 10);
  for (const s of both)
    deck(
      c,
      [
        [0, 2 * s],
        [0, 7 * s],
      ],
      38,
    );
  for (const [x, z, size, species] of grove) tree(c, r, x * 10, z * 10, size * 19, species);
}
function border(c, r, i, j) {
  rect(c, ink, i * 120 - 30, j * 170 - 22, 60, 45);
  for (let k = -6; k <= 6; k++) rect(c, "#d09d5c", i * 120 + k * 4 - 1, j * 170 - 20, 2, 40);
  tree(c, r, i * 133, j * 123, 12, "red");
  tree(c, r, i * 133, j * 216, 12);
  rect(c, ink, i * 170 - 13, j * 306 - 5, 26, 10);
  rect(c, "#c77447", i * 170 - 12, j * 306 - 5, 24, 6);
}
// Bird's-eye elevations: anchored to the door sill, with the nearer face
// unfolded into the footprint. The southern row faces back into the court.
const gold = "#ffca76",
  shadow = "#192e32",
  brick = "#a54929",
  honey = "#f7cc8a";
function windows(c, x, y, w, h, n) {
  rect(c, shadow, x - 1, y - 1, w + 2, h + 2);
  for (let i = 0; i < n; i++) {
    const left = x + (i * w) / n;
    rect(c, i % 2 ? "#ce7746" : "#ec9850", left + 1, y, w / n - 2, h);
    rect(c, "#ffe3a1", left + 1, y + 3, w / n - 2, h * 0.53);
    rect(c, "#fff3b2", left + 1, y + 4, 1.4, h - 5);
  }
}
function roof(c, points, color) {
  shape(c, color, ...points);
  stroke(c, shadow, 2);
  c.save();
  c.clip();
  for (let i = -105; i < 105; i += 6) {
    rect(c, "#fff0b42f", i, -100, 2, 200);
    rect(c, "#15232d38", i + 2, -100, 1.5, 200);
  }
  c.restore();
}
function vault(c, x, w, y) {
  const patina = c.createLinearGradient(x - w, 0, x + w, 0);
  for (const [t, col] of [
    [0, "#244e55"],
    [0.18, "#89c8ab"],
    [0.4, "#4ea399"],
    [0.8, "#23626a"],
    [1, "#163c48"],
  ])
    patina.addColorStop(t, col);
  rect(c, shadow, x - w - 2, -78, 2 * w + 4, 80 + y);
  rect(c, patina, x - w, -77, 2 * w, y + 77);
  for (let i = -75; i < y; i += 13) {
    rect(c, "#11393891", x - w, i, 2 * w, 2);
    rect(c, "#fffac167", x - w, i + 2, 2 * w, 1);
  }
  for (const [size, color] of [
    [w + 2, shadow],
    [w, honey],
    [w - 4, brick],
    [w - 8, shadow],
  ]) {
    c.beginPath();
    c.arc(x, y, size, Math.PI, 2 * Math.PI);
    c.fillStyle = color;
    c.fill();
  }
  const glass = ["#fff1a7", "#e36f38", "#f6ac4c", "#78c5b9"];
  for (let i = 0; i < 13; i++) {
    c.beginPath();
    c.moveTo(x, y);
    c.arc(x, y, w - 10, Math.PI * (1 + (i + 0.08) / 13), Math.PI * (1 + (i + 0.92) / 13));
    c.fillStyle = glass[Math.abs(i - 6) % 4];
    c.fill();
  }
  oval(c, gold, x, y, w * 0.27);
  stroke(c, shadow, 2);
  rect(c, honey, x - w, y, 2 * w, 4);
}
function library(c) {
  rect(c, brick, -90, -65, 180, 134);
  for (const s of both) {
    vault(c, 65 * s, 25, 39);
    windows(c, 65 * s - 19, 43, 38, 24, 5);
    for (const x of [40, 88]) {
      rect(c, honey, s * x - 4, 24, 8, 45);
      rect(c, brick, s * x - 3, 29, 6, 37);
    }
  }
  vault(c, 0, 40, 22);
  windows(c, -35, 26, 70, 42, 8);
  rect(c, shadow, -18, 44, 36, 26);
  rect(c, "#4d9797", -16, 46, 32, 22);
  rect(c, honey, -1, 46, 2, 22);
  rect(c, shadow, -32, 43, 64, 12);
  for (let k = -3; k <= 3; k++) rect(c, "#9be0cb", k * 9 - 4, 44, 8, 8);
}
function atelier(c) {
  for (const k of [-1, 1, 0]) {
    const x = k * 65,
      h = k === 0 ? 55 : 38;
    roof(c, [x - 33, -65, x - 17, -83, x - 17, 44 - h, x - 33, 44], "#9adcd4");
    roof(c, [x - 17, -83, x + 33, -65, x + 33, 44, x - 17, 44 - h], "#445963");
    shape(c, brick, x - 33, 44, x - 17, 44 - h, x + 33, 44);
    stroke(c, shadow, 2);
    rect(c, honey, x - 18, -83, 3, 127 - h);
    oval(c, shadow, x - 10, 31, 7);
    oval(c, gold, x - 10, 31, 5);
    for (let i = -60; i < 4; i += 14) rect(c, shadow, x - 32, i, 14, 2);
  }
  rect(c, brick, 63, -88, 14, 38);
  rect(c, honey, 61, -90, 18, 5);
  rect(c, shadow, 64, -91, 12, 3);
}
function dome(c) {
  const blue = "#213855";
  rect(c, blue, -95, -74, 190, 120);
  rect(c, paper, -93, -72, 186, 113);
  rect(c, "#457080", -88, -67, 176, 100);
  for (const s of both) {
    for (let i = 0; i < 4; i++) rect(c, gold, s * 71 - 11, -49 + i * 5, 22, 2);
    oval(c, blue, s * 74, 2, 11);
    stroke(c, honey, 3);
    oval(c, "#82cdcf", s * 74 - 1, 1, 6);
    oval(c, paper, s * 74 - 3, -1, 2);
  }
  c.translate(0, -12);
  oval(c, shadow, 4, 6, 58, 54);
  oval(c, blue, 0, 0, 56);
  for (let i = 0; i < 36; i++) {
    c.rotate(Math.PI / 18);
    rect(c, honey, 0, 44, 2, 11);
  }
  oval(c, gold, 0, 0, 50);
  oval(c, "#79989a", 0, 0, 48);
  oval(c, "#dedabc", -4, -4, 42);
  oval(c, paper, -10, -9, 35);
  c.beginPath();
  c.arc(0, 0, 48, 0, 2 * Math.PI);
  c.rotate(0.62);
  c.save();
  c.clip();
  for (const s of both) for (const x of [22, 34]) rect(c, "#52797980", s * x, -50, 1.6, 100);
  c.restore();
  rect(c, shadow, -11, -47, 22, 94);
  for (const s of both) rect(c, gold, s * 11 - 1.5, -47, 3, 94);
  rect(c, honey, -8, 23, 16, 36);
  rect(c, brick, 3, 23, 4, 36);
  for (const y of [23, 36, 52]) rect(c, blue, -9, y, 18, 4);
  oval(c, blue, 0, 58, 12, 9);
  stroke(c, gold, 2);
  oval(c, "#4cb6bb", 0, 58, 8, 5);
  oval(c, paper, -3, 56, 3);
}
function eaves(c, w, ridge, y, h) {
  // Lift both corners away from the low, curved line of the eaves.
  const rake = (x) => y - 17 * (x / w) ** 6;
  shape(c, "#202739", -w, rake(w), -ridge, y - h, ridge, y - h, w, rake(w), 0, y);
  for (const s of both) {
    for (let i = 0; i < w; i += 5) {
      const x = i * s,
        next = (i + 5) * s;
      shape(
        c,
        s > 0 ? "#37435e" : "#496080",
        x,
        rake(x),
        (ridge * x) / w,
        y - h,
        (ridge * next) / w,
        y - h,
        next,
        rake(next),
      );
      stroke(c, "#243147", 1);
      rect(c, gold, x - 1, rake(x), 3, 3);
    }
    shape(c, "#182337", s * w, rake(w), s * ridge, y - h, s * w, y - h + 14);
    const end = y > 0 ? 67 : 9;
    rect(c, vermilion, s * (w - 12) - 3, y - 4, 6, end - y);
    rect(c, gold, s * (w - 12) - 2, y - 4, 1.5, end - y);
  }
  rect(c, honey, -ridge, y - h - 2, 2 * ridge, 4);
}
function forum(c) {
  eaves(c, 105, 50, 44, 115);
  rect(c, vermilion, -54, -49, 108, 59);
  rect(c, "#f4a754", -50, -36, 100, 42);
  oval(c, paper, 0, -12, 16);
  shape(c, brick, -50, 6, -50, -14, -22, -8, -9, -13, 23, 2, 44, -10, 50, -9, 50, 6);
  for (let i = -50; i <= 50; i += 10) rect(c, shadow, i - 1, -43, 2, 50);
  eaves(c, 65, 22, -25, 59);
  for (const s of both) oval(c, gold, s * 22, -85, 5);
}
function cafe(c) {
  const jade = "#256259",
    mint = "#92d6b4";
  function tier(w, y, h) {
    c.beginPath();
    c.roundRect(-w, y, 2 * w, h, 20);
    c.fillStyle = jade;
    c.fill();
    stroke(c, shadow, 6);
    stroke(c, mint, 3);
  }
  tier(102, -75, 118);
  for (let k = -11; k <= 11; k++) rect(c, "#73b190", k * 8, -67, 2, 104);
  windows(c, -71, -38, 142, 42, 16);
  tier(79, -64, 49);
  for (let i = -3; i <= 3; i++) rect(c, shadow, -69 + i * i, -40 + 6 * i, 138 - 2 * i * i, 2);
  for (const s of both)
    for (let k = -5; k <= 5; k++) {
      const x = s * 57 + k * 5,
        color = k % 2 ? vermilion : paper;
      rect(c, color, x - 2.5, 44, 5, 13);
      oval(c, color, x, 57, 2.5);
    }
  for (let i = 0; i < 3; i++) rect(c, vermilion, -39 + i * 4, 14 + i * 7, 78 - i * 8, 5);
  oval(c, shadow, 0, 22, 23);
  stroke(c, gold, 2);
  oval(c, vermilion, 0, 22, 15);
  c.beginPath();
  c.arc(0, 22, 9, 0, Math.PI);
  c.fillStyle = paper;
  c.fill();
  for (const x of [-5, 0, 5]) rect(c, paper, x - 1, 13, 2, 6);
}
function gallery(c) {
  const teal = "#245963";
  const rise = (x) => 0.0035 * x * x;
  windows(c, -89, 0, 178, 44, 16);
  for (let x = -104; x < 104; x += 8) {
    const y = rise(x),
      next = rise(x + 8);
    shape(c, x < 0 ? paper : "#c6deda", x, -52 - y, x + 8, -52 - next, x + 8, 43 - next, x, 43 - y);
    stroke(c, "#849e98", 1.3);
    shape(c, teal, x, 43 - y, x + 8, 43 - next, x + 8, 50 - next, x, 50 - y);
    shape(c, honey, x, 43 - y, x + 8, 43 - next, x + 8, 45 - next, x, 45 - y);
  }
  rect(c, teal, -27, -45, 54, 80);
  for (let x = -2; x < 2; x++)
    for (let y = -4; y < 4; y++) rect(c, x < 0 ? "#82c9bf" : "#5c9e9d", x * 12, -4 + y * 9, 10, 7);
  for (const s of both) {
    const x = s * 64;
    rect(c, s > 0 ? teal : vermilion, x - 11, 25, 22, 41);
    oval(c, paper, x, 44, 6, 11, s * 0.3);
    oval(c, vermilion, x - s * 2, 42, 4, 5);
    shape(c, paper, x - 2 * s, 51, x - 8, 61, x + 6, 60);
  }
}
const engravings = { library, atelier, ops: dome, cafe, forum, gallery };
function print(c, p) {
  c.save();
  c.translate(10 * p.x, 10 * p.z);
  rect(c, "#37433342", -85, -60, 196, 147);
  c.rotate(p.yaw);
  rect(c, shadow, -92, -72, 184, 143);
  windows(c, -88, 41, 176, 28, 16);
  rect(c, shadow, -18, 48, 36, 23);
  rect(c, "#558689", -14, 48, 28, 21);
  rect(c, honey, -1, 49, 2, 20);
  rect(c, honey, -31, 46, 62, 7);
  engravings[p.id](c);
  c.restore();
}
// The palm house is drawn in plan: look through the panes to find
// the wisteria, then trace the brass ribs up to the central lantern.
function lantern(c) {
  const glass = c.createRadialGradient(-32, -32, 0, -11, -11, 97);
  glass.addColorStop(0, "#fffcd7eb");
  glass.addColorStop(0.28, "#92f2da98");
  glass.addColorStop(0.6, "#68cdbc74");
  glass.addColorStop(0.88, "#186172a6");
  glass.addColorStop(1, "#12444d");
  oval(c, glass, 0, 0, 85);
  stroke(c, shadow, 4);
  for (const radius of [83, 77, 68, 56, 41, 26]) {
    c.beginPath();
    c.arc(0, 0, radius, 0, 2 * Math.PI);
    stroke(c, radius === 83 ? gold : "#133638a6", radius === 83 ? 2 : 1.4);
  }
  c.save();
  for (let i = 0; i < 32; i++) {
    c.rotate(Math.PI / 16);
    rect(c, ink, 12, -0.9, 70, 1.8);
    if (i % 4 === 0) rect(c, gold, 12, -1.4, 70, 2.8);
    if (i % 2 === 0) {
      shape(c, "#95ecd880", 80, -14, 64, 0, 80, 14, 74, 0);
      stroke(c, ink, 1);
      oval(c, paper, 68, 0, 2.7);
    }
  }
  c.restore();
  oval(c, "#204352", 0, 0, 18);
  stroke(c, gold, 3);
  oval(c, "#399887", -2, -3, 12);
  shape(c, gold, 0, -15, 5, -5, 15, 0, 5, 5, 0, 15, -5, 5, -15, 0, -5, -5);
  oval(c, paper, -2, -2, 4);
}
function sunbursts(c) {
  rect(c, ink, 370, -22, 90, 44);
  rect(c, gold, 370, -20, 90, 40);
  rect(c, "#ffe5b2", 370, -17, 90, 34);
  for (const x of [382, 415, 448]) {
    const size = x === 415 ? 15 : 8;
    oval(c, ink, x, 0, size);
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      oval(c, i % 2 ? gold : paper, x + Math.cos(a) * size * 0.5, Math.sin(a) * size * 0.5, size * 0.4, size * 0.11, a);
    }
    oval(c, vermilion, x, 0, size * 0.3);
  }
}
function terrace(c, r) {
  sunbursts(c);
  for (const s of both) {
    for (const [x, z, size, kind] of orchardTrees) tree(c, r, x * 10, s * z * 10, 20 * size, kind);
    for (let j = 0; j < 170; j++) {
      const y = 31 + r() * 115;
      oval(
        c,
        ["#426b47", "#7665a0", "#ccaeff", gold][j % 4],
        (y < 40 ? 380 : 412) + r() * (y < 40 ? 65 : 38),
        s * y,
        2,
        3,
        r(),
      );
    }
    rect(c, shadow, 598, 301 * s - 14, 14, 28);
    for (const x of [600, 605]) rect(c, honey, x, 301 * s - 13, 3, 26);
    for (const [x, z, size] of terraceBuds) {
      oval(c, paper, x * 10, s * z * 10, size * 3.5);
      stroke(c, ink, 1.5);
    }
  }
}
function conservatory(c, r) {
  c.save();
  c.translate(550, 0);
  rect(c, "#22403857", -79, -140, 189, 313);
  rect(c, ink, -92, -152, 184, 304);
  rect(c, "#549483", -88, -148, 176, 296);
  oval(c, "#236881", 51, 0, 25);
  stroke(c, honey, 3);
  for (const s of both) {
    for (const y of [-125, -52, 52, 125]) tree(c, r, 70 * s, y, 17);
    for (const y of [-75, 0, 75]) {
      oval(c, "#245649", 40 * s, y, 16);
      for (let i = 0; i < 48; i++)
        oval(c, ["#6b5295", "#af8dc9", "#ffe6fb"][i % 3], 40 * s + 22 * (r() - 0.5), y + 22 * (r() - 0.5), 3, 5, r());
    }
    for (let j = 0; j < 6; j++) {
      const x = j * 15 - 90;
      rect(c, "#bbffe582", x + 1, s * 90, 13, s * 58);
      rect(c, "#154b555c", x + 91, s * 90, 13, s * 58);
      rect(c, "#fffae28c", x + 2, s * 90, 2, s * 58);
    }
    for (let j = 0; j <= 4; j++) rect(c, ink, -90, s * (90 + 15 * j) - 1, 180, 2);
    rect(c, gold, -2, s * 90, 4, s * 61);
    rect(c, honey, -88, s * 148, 176, 2);
    rect(c, ink, -22, s * 145, 44, s * 10);
    for (let j = -2; j <= 2; j++) rect(c, paper, j * 8 - 3, s * 147, 6, s * 6);
  }
  lantern(c);
  rect(c, shadow, -106, -27, 20, 54);
  for (let j = -2; j <= 2; j++) {
    rect(c, "#80d4c4", -103, j * 10 - 4, 14, 8);
    rect(c, gold, -103, j * 10 - 4, 14, 2);
  }
  for (const s of both) oval(c, gold, -104, 26 * s, 4);
  c.restore();
}
function grain(c, r) {
  // Print the paper fibres once on a small tile, at final resolution.
  const tile = document.createElement("canvas");
  tile.width = 640;
  tile.height = 480;
  const t = tile.getContext("2d");
  for (let i = 0; i < 2000; i++) rect(t, i % 2 ? "#461a1313" : "#fffce52d", 640 * r(), 480 * r(), 8 * r(), 2.8);
  c.save();
  c.resetTransform();
  rect(c, c.createPattern(tile, "repeat"), 0, 0, c.canvas.width, c.canvas.height);
  c.restore();
}
export function illustration(canvas) {
  canvas.width = 2640;
  canvas.height = 1680;
  const c = canvas.getContext("2d");
  c.scale(2, 2);
  c.translate(600, 420);
  c.lineJoin = c.lineCap = "round";
  let seed = 41;
  const r = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  ground(c, r);
  for (const i of both) {
    for (const j of both) border(c, r, i, j);
    for (let n = -12; n <= 19; n++)
      tree(c, r, n * 34 + r() * 14, i * (348 + r() * 21), 23 + r() * 24, n % 7 === 2 ? "pink" : "green");
    for (let n = -9; n <= 9; n++)
      tree(c, r, (i > 0 ? 680 : -409) + r() * 10, n * 37 + r() * 8, 24 + r() * 22, n % 6 === 1 ? "red" : "green");
  }
  river(c, r);
  quay(c);
  stalls(c);
  ferry(c);
  tailor(c);
  for (const p of places.slice(1)) print(c, p);
  terrace(c, r);
  conservatory(c, r);
  trailhead(c);
  harbourGate(c);
  grain(c, r);
}
function lights(c) {
  for (const side of both) {
    bud(c, side * 19, -368, 26);
    bud(c, side * 26, 380, 26);
  }
  const palm = c.createRadialGradient(550, 0, 8, 550, 0, 85);
  palm.addColorStop(0, "#ffde7e9c");
  palm.addColorStop(1, "#ffbb4000");
  oval(c, palm, 550, 0, 85);
  for (const s of both) {
    oval(c, paper, 446, 26 * s, 4);
    for (let j = -2; j <= 2; j++) rect(c, gold, 547 + j * 8, s * 147, 6, s * 6);
  }

  for (const z of [-80, -33, 33, 72, 89, 126, 224, 267]) bud(c, -469, z, 20);
  for (const s of both) for (const [x, z, size] of terraceBuds) bud(c, 10 * x, 10 * s * z, 16 * size);
  for (const i of both) for (const j of both) for (const x of [23, 86, 162, 318]) bud(c, i * x, j * 24, 23);
}
function bud(c, x, z, size) {
  const lamp = c.createRadialGradient(x, z, 1, x, z, size);
  lamp.addColorStop(0, paper);
  lamp.addColorStop(0.35, "#ffc457aa");
  lamp.addColorStop(1, "#ffa42200");
  oval(c, lamp, x, z, size);
}
function windowsAtNight(c) {
  for (const p of places.slice(1)) {
    c.save();
    c.translate(p.x * 10, p.z * 10);
    c.rotate(p.yaw);
    for (let i = -8; i <= 8; i++) rect(c, "#ffda83", i * 10 - 4, 58, 8, 9);
    if (p.id === "library") {
      c.globalCompositeOperation = "screen";
      const glow = c.createRadialGradient(0, 15, 0, 0, 15, 46);
      glow.addColorStop(0, "#ffbc42");
      glow.addColorStop(1, "#ff8b2700");
      oval(c, glow, 0, 15, 46);
    }
    c.restore();
  }
}
function weather(c, { night, rain }, time) {
  c.clearRect(-600, -420, 1320, 840);
  if (night > 0.01) {
    c.globalAlpha = night;
    rect(c, "#0b224c85", -600, -420, 1320, 840);
    windowsAtNight(c);
    lights(c);
    c.globalAlpha = 1;
  }
  // Blossoms drift off the cherry trees onto the crossing.
  for (let n = 0; n < 26; n++) {
    const phase = (time * 0.18 + n * 0.381) % 1;
    const x = (n % 2 ? 45 : -45) + phase * 55 + Math.sin(time * 0.84 + n) * 18;
    const y = (n % 4 < 2 ? -76 : 76) * (1 - phase) + Math.cos(time + n) * 7;
    c.globalAlpha = Math.sin(phase * Math.PI);
    oval(c, n % 2 ? "#fff8ed" : "#ffacac", x, y, 4, 2, n + time);
  }
  c.globalAlpha = 1;
  if (rain > 0.01) {
    c.globalAlpha = rain;
    rect(c, "#33537038", -600, -420, 1320, 840);
    c.beginPath();
    for (let k = 0; k < 252; k++) {
      const x = ((k * 313.3 + time * 52) % 1340) - 610,
        y = ((k * 177.7 + time * 334) % 864) - 432;
      c.moveTo(x, y);
      c.lineTo(x + 2, y + 14);
    }
    stroke(c, "#fffbe199", 1.4);
    c.globalAlpha = 1;
  }
}
export function atmosphere(c, frame, reduce, preview, sailing) {
  const time = reduce || frame.reduced ? 0 : performance.now() / 1000;
  weather(c, frame, time);
  if (sailing) {
    // The return leg is beyond the western edge of this sheet.
    c.save();
    c.setLineDash([12, 11]);
    c.lineDashOffset = -time * 23;
    c.beginPath();
    c.moveTo(-547, -379);
    c.lineTo(-547, -292);
    c.moveTo(-547, -202);
    c.lineTo(-547, 375);
    stroke(c, ink, 7);
    stroke(c, paper, 4);
    c.restore();
  }
  if (!preview) return;
  c.save();
  c.lineJoin = c.lineCap = "round";
  trace(c, waterStops);
  stroke(c, paper, 12);
  stroke(c, "#a03219", 8);
  c.save();
  c.setLineDash([5, 16]);
  c.lineDashOffset = -time * 21;
  stroke(c, "#ffe78b", 4);
  c.restore();
  for (const [x, z] of [waterStops[0], waterStops.at(-1)]) {
    oval(c, vermilion, x * 10, z * 10, 10);
    stroke(c, paper, 4);
  }
  c.restore();
}

// Paired indigo mountain banners at the shared edge of the two sheets.
export function trailhead(c) {
  c.save();
  c.translate(0, -370);
  rect(c, "#756851", -23, -50, 46, 110);
  rect(c, "#ffedbd", -21, -50, 42, 110);
  for (const side of both) {
    const x = 34 * side;
    rect(c, ink, x - 2, -47, 4, 57);
    rect(c, shadow, x - 14, -42, 28, 43);
    rect(c, gold, x - 12, -42, 24, 39);
    rect(c, "#235361", x - 11, -41, 22, 36);
    oval(c, gold, x, -29, 7);
    shape(c, brick, x - 11, -24, x - 3, -20, x + 6, -28, x + 11, -23, x + 11, -6, x - 11, -6);
    shape(c, ink, x - 11, -21, x - 5, -23, x + 7, -14, x + 11, -19, x + 11, -6, x - 11, -6);
    rect(c, vermilion, x - 17, -43, 34, 4);
    oval(c, ink, side * 19, 2, 7);
    oval(c, gold, side * 19, 2, 4);
  }
  c.restore();
}
export { oval, rect, shape, stroke, grain, tree, bud, trace, ink, paper, vermilion, gold, shadow, brick, honey, both };

// The south gate appears on both sides of the fold. Two carp streamers
// pick out the market road even at the scale of the full campus sheet.
export function harbourGate(c) {
  rect(c, ink, -23, 310, 46, 110);
  rect(c, paper, -21, 310, 42, 110);
  for (const side of both) {
    c.save();
    c.translate(side * 26, 380);
    rect(c, ink, -2, -58, 4, 60);
    oval(c, ink, 0, 0, 7);
    oval(c, gold, 0, 0, 4);
    c.scale(side, 1);
    c.translate(0, -46);
    shape(c, side > 0 ? vermilion : "#207381", 0, -10, 20, -11, 40, -4, 54, -10, 49, 0, 54, 11, 38, 4, 20, 11, 0, 10);
    stroke(c, ink, 2);
    oval(c, paper, 10, -2, 6);
    oval(c, ink, 10, -2, 3);
    for (let i = 0; i < 3; i++) {
      c.beginPath();
      c.arc(16 + 6 * i, 0, 8 - i, -1, 1);
      stroke(c, paper, 2);
    }
    c.restore();
  }
}
