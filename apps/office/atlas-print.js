import { CatmullRomCurve3, Vector3 } from "./graphics.js";
import { waterStops } from "./water-walk.js";
import { places } from "./places.js";
import { basins, trails, grove } from "./garden-plan.js";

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
function ground(c, r) {
  rect(c, "#f5e6bc", -480, -420, 960, 840);
  rect(c, "#b8c77e", -440, -390, 880, 780);
  for (let i = 0; i < 1700; i++)
    oval(c, i % 2 ? "#ebdf8438" : "#36805b29", r() * 864 - 432, r() * 764 - 382, 22 * r(), 17 * r());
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
  roof(c, [-99, -72, 99, -72, 99, 47, -99, 47], "#405c61");
  c.translate(18, -12);
  oval(c, shadow, 3, 6, 58, 54);
  oval(c, "#377d80", 0, 0, 56, 53);
  for (let i = 0; i < 32; i++) {
    c.rotate(Math.PI / 16);
    rect(c, honey, 0, 40, 2, 13);
  }
  oval(c, shadow, 0, -6, 52, 48);
  oval(c, honey, 0, -6, 48, 45);
  oval(c, "#79989a", 0, -7, 41);
  oval(c, "#dedabc", -4, -11, 36);
  oval(c, paper, -10, -15, 29);
  c.rotate(0.34);
  rect(c, shadow, -9, -12, 18, 54);
  rect(c, "#68968d", -7, 1, 14, 36);
  oval(c, shadow, 0, 39, 13, 11);
  oval(c, "#4cb6bb", 0, 39, 9, 7);
  oval(c, paper, -3, 36, 3);
}
function peak(c, x, w, h, color) {
  for (const s of both) roof(c, [x, -81, x + s * w, -69, x + s * w, 47, x, 47 - h], s === 1 ? "#383c48" : color);
  shape(c, "#c47444", x - w, 47, x, 47 - h, x + w, 47);
  stroke(c, shadow, 3);
  rect(c, honey, x - 1, -81, 2, 128 - h);
}
function forum(c) {
  peak(c, 0, 100, 53, "#8e503c");
  oval(c, shadow, 0, 24, 18);
  oval(c, paper, 0, 24, 15);
  for (let i = -1; i <= 1; i++) {
    rect(c, brick, i * 7 - 1, 11, 2, 26);
    rect(c, brick, -13, 23 + i * 7, 26, 2);
  }
}
function cafe(c) {
  roof(c, [-101, -74, 101, -74, 101, 45, -101, 45], "#884737");
  roof(c, [-101, 45, -40, -41, 40, -41, 101, 45], "#ac6244");
  for (const s of both) roof(c, [s * 101, 45, s * 40, -41, s * 101, -74], s > 0 ? "#532f30" : "#d08a56");
  rect(c, gold, -41, -44, 82, 4);
  for (const s of both)
    for (let k = -5; k <= 5; k++) {
      const x = s * 57 + k * 5,
        color = k % 2 ? "#cf472c" : paper;
      rect(c, color, x - 2.5, 44, 5, 13);
      oval(c, color, x, 57, 2.5);
    }
}
function gallery(c) {
  for (const x of [-66, 0, 66]) peak(c, x, 33, 26, "#8098a1");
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
export function illustration(canvas) {
  canvas.width = 1920;
  canvas.height = 1680;
  const c = canvas.getContext("2d");
  c.scale(2, 2);
  c.translate(480, 420);
  c.lineJoin = c.lineCap = "round";
  let seed = 41;
  const r = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  ground(c, r);
  for (const i of both) {
    for (const j of both) border(c, r, i, j);
    for (let n = -12; n <= 12; n++)
      tree(c, r, n * 34 + r() * 14, i * (348 + r() * 21), 23 + r() * 24, n % 7 === 2 ? "pink" : "green");
    for (let n = -9; n <= 9; n++)
      tree(c, r, i * (402 + r() * 13), n * 37 + r() * 8, 24 + r() * 22, n % 6 === 1 ? "red" : "green");
  }
  for (const p of places.slice(1)) print(c, p);
  for (let i = 0; i < 24000; i++)
    rect(c, i % 2 ? "#461a1313" : "#fffce52d", 960 * r() - 480, 840 * r() - 420, 4 * r(), 1.4);
}
function lights(c) {
  for (const i of both)
    for (const j of both) {
      for (const x of [23, 86, 162, 318]) {
        const light = c.createRadialGradient(i * x, j * 24, 1, i * x, j * 24, 23);
        light.addColorStop(0, paper);
        light.addColorStop(1, "#ffad3700");
        oval(c, light, i * x, j * 24, 23);
      }
    }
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
  c.clearRect(-480, -420, 960, 840);
  if (night > 0.01) {
    c.globalAlpha = night;
    rect(c, "#0b224c85", -480, -420, 960, 840);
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
    rect(c, "#33537038", -480, -420, 960, 840);
    c.beginPath();
    for (let k = 0; k < 210; k++) {
      const x = ((k * 313.3 + time * 52) % 980) - 490,
        y = ((k * 177.7 + time * 334) % 864) - 432;
      c.moveTo(x, y);
      c.lineTo(x + 2, y + 14);
    }
    stroke(c, "#fffbe199", 1.4);
    c.globalAlpha = 1;
  }
}
export function atmosphere(c, frame, reduce, preview) {
  const time = reduce || frame.reduced ? 0 : performance.now() / 1000;
  weather(c, frame, time);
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
