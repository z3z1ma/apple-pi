// The jackets on the counter and beside the player come off the same plates.
const ivory = "#ffebc6",
  ink = "#132f3e",
  tomato = "#eb4e2d",
  ochre = "#ffb055";
export const labels = { local: "#ea6041", eddy: "#72cabb", kite: "#ffb645" };
function press(c) {
  return {
    disc(x, y, r, color) {
      c.fillStyle = color;
      c.beginPath();
      c.arc(x, y, r, 0, 2 * Math.PI);
      c.fill();
    },
    block(x, y, w, h, color) {
      c.fillStyle = color;
      c.fillRect(x, y, w, h);
    },
    line(color, w, ...points) {
      c.strokeStyle = color;
      c.lineWidth = w;
      c.beginPath();
      for (let i = 0; i < points.length; i += 2) c.lineTo(points[i], points[i + 1]);
      c.stroke();
    },
    type(color, x, y, font, str) {
      c.fillStyle = color;
      c.font = font;
      c.fillText(str, x, y, 710);
    },
    cut(color, path) {
      c.fillStyle = color;
      c.fill(new Path2D(path));
    },
  };
}
function local(c, p) {
  p.block(0, 0, 800, 800, "#25475a");
  p.disc(492, 383, 239, "#f16343");
  for (let i = 0; i < 52; i++) p.disc(25 + ((i * 173) % 786), 14 + ((i * 529) % 306), i % 4 === 0 ? 2.2 : 1.3, ivory);
  p.cut("#b95741", "M0 362 L130 301 L239 348 L375 318 L432 352 L664 298 L800 346 V430 H0Z");
  p.cut("#7f4543", "M0 377 L152 347 L325 383 L411 361 L493 387 L694 350 L800 301 V460 H0Z");
  p.block(0, 399, 800, 401, ink);
  for (let i = 0; i < 23; i++) {
    const y = 402 + i * 13,
      width = 310 + 42 * Math.sin(13 * i) - 8 * i;
    p.block(0, y, 800, 6, "#365363");
    p.block(490 - width / 2 + Math.sin(i * 7) * 24, y, width, 5, i % 3 === 0 ? ochre : tomato);
  }
  // Bridge and pantographs in silhouette; the last car slips out of frame.
  c.save();
  c.translate(0, 457);
  c.transform(1, 0.085, 0, 1, 0, 0);
  for (let x = -47; x < 820; x += 176) {
    p.block(x, -170, 7, 180, ink);
    p.block(x - 35, -155, 69, 6, ink);
    p.line(ink, 3, x - 30, -155, x, -134, x + 30, -155);
    p.line(ink, 3, x, -154, x + 88, -137, x + 176, -154);
    p.block(x, 16, 30, 164, ink);
    p.line(ink, 12, x, 100, x + 88, 14, x + 180, 100);
  }
  for (let x = -126; x < 650; x += 244) {
    p.line(ink, 5, x + 66, -74, x + 39, -100, x + 64, -125, x + 88, -100, x + 66, -74);
    p.block(x, -84, 232, 81, ink);
    p.block(x, -72, 232, 45, ivory);
    p.block(x, -33, 232, 10, tomato);
    for (let i = 0; i < 8; i++) p.block(x + 5 + 28 * i, -68, 21, 25, i % 3 ? "#354655" : ochre);
    p.block(x + 199, -71, 24, 54, "#364759");
    p.block(x + 202, -67, 17, 20, ochre);
  }
  p.block(0, 0, 800, 26, ink);
  p.block(0, 4, 800, 3, "#714143");
  c.restore();
  p.block(0, 636, 800, 164, ink);
  p.type(ivory, 35, 156, "bold 146px Georgia", "Last Local");
  p.type(ivory, 43, 704, "500 37px serif", "終 電");
}
function eddy(c, p) {
  const blue = "#173e89",
    jade = "#55b5ab",
    sea = "#143a5d";
  p.block(0, 0, 800, 800, "#bce2ca");
  for (let i = 0; i < 15; i++) {
    const x = 526 - 38 * Math.sin(i * 0.61),
      y = 410 + i * 6;
    p.disc(x, y, 432 - i * 27, [blue, jade, ivory, sea][i % 4]);
  }
  c.save();
  c.translate(271, 368);
  c.rotate(-0.22);
  // A transparent fish: oblique strips of the whirlpool show through its scales.
  p.cut(
    blue,
    "M-167 85 Q-36 -166 242 -121 Q168 50 -167 85 M198 -53 Q263 -112 290 -215 Q351 -153 389 -144 Q294 -70 198 -53",
  );
  p.cut(tomato, "M-182 69 Q-51 -170 235 -114 Q100 35 -182 69 M223 -100 L285 -235 L305 -151 L401 -149Z");
  for (let x = -40; x < 151; x += 33) {
    c.strokeStyle = ivory;
    c.lineWidth = 5;
    c.beginPath();
    c.arc(x, -x * 0.28 - 23, 33, -1.5, 1.35);
    c.stroke();
  }
  p.cut(ochre, "M-5 27 L106 86 L81 9Z");
  p.disc(-97, 9, 20, ivory);
  p.disc(-102, 11, 11, ink);
  c.restore();
  for (let i = 0; i < 6; i++) p.disc(69 + Math.cos(i) * 35, 502 + i * 26, 10 - i, blue);
  p.block(0, 644, 800, 156, blue);
  p.type(ivory, 36, 720, "italic bold 87px Georgia", "Glass Eddy");
}
function kite(c, p) {
  p.block(0, 0, 800, 800, ivory);
  p.disc(334, 424, 271, tomato);
  for (let i = 0; i < 9; i++) {
    c.strokeStyle = i % 3 === 0 ? ink : ochre;
    c.lineWidth = i % 3 === 0 ? 4 : 8;
    c.beginPath();
    c.moveTo(-60, 341 + i * 25);
    c.bezierCurveTo(300, 222, 361, 982 - i * 25, 860, 343 + i * 34);
    c.stroke();
  }
  c.save();
  c.translate(510, 365);
  c.rotate(0.34);
  p.cut(ink, "M0 -214 L173 -50 L0 275 L-173 -50Z");
  p.cut(ochre, "M0 -214 L173 -50 H0Z");
  p.cut(ivory, "M0 -50 H-173 L0 275Z");
  for (let i = 0; i < 7; i++) p.line(ink, 5, -155 + i * 20, -29 + i * 38, 0, -29 + i * 38);
  p.disc(69, 14, 28, tomato);
  c.restore();
  p.type(ink, 49, 120, "900 98px sans-serif", "Kite Weather");
  p.block(0, 734, 800, 66, ink);
}
function grain(c) {
  // A deterministic, small two-ink screen; don't disturb the café layout seed.
  const tile = document.createElement("canvas");
  tile.width = tile.height = 121;
  const ctx = tile.getContext("2d"),
    image = ctx.createImageData(121, 121);
  let seed = 715;
  for (let i = 0; i < image.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = seed & 1024 ? 255 : 0;
    image.data[i + 3] = seed >>> 27;
  }
  ctx.putImageData(image, 0, 0);
  c.fillStyle = c.createPattern(tile, "repeat");
  c.fillRect(0, 0, 800, 800);
}
export function jacket(id) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 800;
  const c = canvas.getContext("2d"),
    p = press(c);
  ({ local, eddy, kite })[id](c, p);
  p.type(
    ivory,
    46,
    777,
    "bold 20px monospace",
    `KH–0${Object.keys(labels).indexOf(id) + 1}    K O H A R U    ◉    S T E R E O`,
  );
  p.disc(739, 769, 17, ivory);
  p.disc(739, 769, 10, ink);
  p.disc(739, 769, 4, ivory);
  grain(c);
  return canvas;
}
