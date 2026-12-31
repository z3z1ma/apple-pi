import { boatPosition } from "./sky-boats.js";

// Seto line. The same enamel, ivory and lacquer cross from the travel
// poster to the working instruments; only the ticket takes a grain.
const sea = "#103d43",
  black = "#092c39",
  ivory = "#fff0cc",
  red = "#b93924",
  orange = "#e7532b",
  gold = "#ffc564",
  jade = "#338982",
  blue = "#195b68",
  mist = "#90c7b8";
const { PI, sin, cos } = Math;
function plate(canvas, width, height) {
  const scale = 2;
  if (canvas.width !== width * scale || canvas.height !== height * scale) {
    canvas.width = width * scale;
    canvas.height = height * scale;
  }
  const c = canvas.getContext("2d");
  c.setTransform(scale, 0, 0, scale, 0, 0);
  function draw(d, fill, edge, weight = 1) {
    const p = typeof d === "string" ? new Path2D(d) : d;
    if (fill) {
      c.fillStyle = fill;
      c.fill(p);
    }
    if (edge) {
      c.strokeStyle = edge;
      c.lineWidth = weight;
      c.stroke(p);
    }
  }
  function rule(d, ink, weight) {
    draw(d, null, ink, weight);
  }
  function bar(x, y, w, h, ink) {
    c.fillStyle = ink;
    c.fillRect(x, y, w, h);
  }
  function disc(x, y, r, ink, edge, weight) {
    const p = new Path2D();
    p.arc(x, y, r, 0, PI * 2);
    draw(p, ink, edge, weight);
  }
  function label(s, x, y, font, ink = sea) {
    c.fillStyle = ink;
    c.font = font;
    c.textAlign = "center";
    c.fillText(s, x, y);
  }
  return { c, draw, bar, rule, disc, label };
}

// Hand the plotter an actual fleet position, not a second easing clock.
// Rotate the survey a quarter turn so that north is to the left.
function banks({ bar, draw, disc }) {
  bar(0, 0, 360, 85, ivory);
  bar(0, 21, 360, 43, "#a7d1be");
  for (let y = 22; y < 64; y += 4)
    for (let x = -30; x < 360; x += 30) bar(x + ((y * 7) % 27), y, 8 + ((x + y) % 13), 0.55, ivory);
  for (const y of [21, 64]) bar(0, y - 0.5, 360, 1, sea);
  for (const x of [17.6, 342.4]) {
    bar(x - 4, 17, 8, 51, ivory);
    for (const offset of [-4, 4]) bar(x + offset - 0.65, 17, 1.3, 51, red);
    for (let y = 20; y < 68; y += 5) bar(x - 4, y, 8, 1, red);
  }
  for (const x of [65, 83, 101, 119, 241, 259, 277, 295]) {
    bar(x - 7, 66, 14, 8, "#d99a64");
    draw(`M${x - 8} 71l2 -5h12l2 5Z`, sea);
    bar(x - 5, 72, 10, 2, ivory);
    for (let i = -5; i <= 5; i += 4) bar(x + i, 71, 2, 4, sea);
    disc(x, 13, 4.4, jade);
    disc(x - 1.1, 10, 3.3, "#7caa80");
    bar(x - 0.6, 14, 1.2, 6, sea);
  }
}
function route(p) {
  banks(p);
  const { c, draw, disc, label, rule } = p;
  const track = new Path2D();
  track.roundRect(45.6, 31.3, 268.8, 22.4, 11.2);
  rule(track, ivory, 3.5);
  c.setLineDash([4, 3]);
  rule(track, sea, 1.5);
  c.setLineDash([]);
  for (const [x, y, d] of [
    [92, 31, 1],
    [268, 31, 1],
    [92, 54, -1],
    [268, 54, -1],
  ])
    draw(`M${x + 4 * d} ${y}l${-7 * d} -4v8Z`, sea);
  const font = "bold 12.5px Georgia,serif";
  label("North", 34, 13, font);
  label("South", 326, 13, font);
  label("Moon Gate", 180, 14, font);
  label("Old town", 180, 81, font);
  for (const y of [21, 64]) disc(180, y, 3.2, ivory, red, 1.5);
}
function dial({ c, disc, rule, draw, label }) {
  c.translate(30.5, 30.5);
  disc(0, 0, 30, sea, ivory, 0.8);
  disc(0, 0, 27.2, ivory, gold, 1.2);
  for (let i = 0; i < 48; i++) {
    c.rotate(PI / 24);
    rule(`M0 -26V${i % 3 ? -24 : -22.5}`, sea, i % 3 ? 0.6 : 1.25);
    if (i % 12 === 6) draw("M-2 -3L0 -19L2 -3Z", mist);
  }
  for (const [s, x, y] of [
    ["N", 0, -13],
    ["S", 0, 21],
    ["E", 17, 3.5],
    ["W", -16.5, 3.5],
  ])
    label(s, x, y, "bold 10px Arial,sans-serif", s === "N" ? red : sea);
}
// Retain the static layers between ticks, not the DOM of the last ride.
function instrument(width, height, engrave) {
  let base;
  return (canvas) => {
    if (!base) {
      base = document.createElement("canvas");
      engrave(plate(base, width, height));
    }
    const p = plate(canvas, width, height);
    p.c.globalCompositeOperation = "copy";
    p.c.drawImage(base, 0, 0, width, height);
    p.c.globalCompositeOperation = "source-over";
    return p;
  };
}
const rose = instrument(61, 61, dial),
  chart = instrument(360, 85, route);
export function compass(canvas, headingRadians) {
  const { c, draw, disc } = rose(canvas);
  c.translate(30.5, 30.5);
  c.rotate(-headingRadians);
  draw("M0 -12L4.5 0L0 12L-4.5 0Z", sea, ivory, 1.5);
  draw("M0 -12L4.5 0H-4.5Z", red);
  draw("M0 -12L-4.5 0H0Z", orange);
  draw("M0 12L4.5 0H0Z", blue);
  disc(0, 0, 2.6, gold, black, 1);
  disc(-0.6, -0.6, 0.9, ivory);
}
export function strip(canvas, timeSeconds) {
  const { c, draw, disc } = chart(canvas);
  const { x, z, yaw } = boatPosition(timeSeconds);
  c.translate(180 + z * 2.8, 42.5 - (x + 58.7) * 2.8);
  c.rotate(-yaw);
  disc(0, 0, 9, "#0a353c33");
  draw("M10 0L-6 -6L-4.5 0L-6 6Z", red, ivory, 2);
  disc(0, 0, 1.5, ivory);
}

function sky({ c, draw, disc, rule, bar }) {
  const wash = c.createLinearGradient(0, 0, 0, 140);
  wash.addColorStop(0, "#58a9aa");
  wash.addColorStop(0.52, "#bee0c4");
  wash.addColorStop(1, ivory);
  bar(0, 0, 490, 255, wash);
  for (let y = 0; y < 42; y += 2.8) for (let x = y % 5.6; x < 490; x += 3.8) disc(x, y, 0.72 - y / 70, "#11607174");
  disc(351, 64, 52, orange);
  draw("M-3 42H17Q29 34 43 36Q60 19 94 33Q114 31 122 41H167L142 45H-3ZM121 52H187L112 55H53Z", ivory);
  draw("M395 34H430Q448 22 468 26Q477 20 490 20V35ZM436 39H517L443 42H414Z", ivory);
  draw("M176 121Q268 94 334 53L339 54L345 52L355 53L362 52L369 54Q428 93 526 114V170H176Z", blue);
  draw("M350 53L361 53L367 54Q417 88 507 110L432 115L396 89L405 102L370 75L375 90L359 69L364 88Z", jade);
  draw(
    "M264 91Q302 73 334 53L339 54L345 52L355 53L362 52L369 54Q404 78 442 91L398 78L382 69L396 84L368 66L373 75L355 61L356 75L346 64L330 80L337 64L302 87L321 69L312 74L299 78Z",
    ivory,
  );
  draw("M279 81L334 53L339 54L322 63L327 59ZM347 53L356 53L365 59L357 57L361 61ZM367 54L375 57L393 71L383 66Z", mist);
  draw("M237 91H282L290 88H315L303 91H348L295 95H233ZM401 86H457L468 80H490V90H427Z", ivory);
  draw("M0 109Q44 83 65 92Q113 71 152 94Q203 64 251 95Q293 81 360 110L383 103L416 106Q469 81 490 87V153H0Z", mist);
  draw("M0 119Q62 83 99 104L155 95L226 123L352 119L414 111L435 112Q462 94 490 98V160H0Z", jade);
  for (const [x, y, s, a] of [
    [191, 30, 1, -0.28],
    [240, 26, 0.46, 0.2],
    [222, 47, 0.62, 0.16],
    [168, 49, 0.42, -0.21],
  ]) {
    c.save();
    c.translate(x, y);
    c.rotate(a);
    c.scale(s, s);
    draw("M-24 -10Q-8 -9 0 0Q5 -4 23 -2Q8 -1 1 5L0 9L-2 5Q-11 -6 -24 -10", ivory);
    rule("M-24 -10L-17 -8M17 -2H23", sea, 1.25);
    c.restore();
  }
}
function channel({ bar, draw, disc }) {
  bar(0, 153, 490, 102, jade);
  draw("M0 167L172 175L15 181L167 186L76 190L211 220L345 218L490 205V255H0Z", blue);
  draw("M366 165H490V184L442 179L490 175L374 171ZM0 208L267 236L113 217L189 216L490 234V255H0Z", sea);
  for (let i = 0; i < 163; i++) {
    const y = (i * 32.73) % 98,
      x = ((i * 141.7) % 566) - 76,
      w = 4 + ((i * 15.33) % 54);
    bar(x, y + 155, w, 0.5 + y * 0.014, ["#fff0cc90", mist, blue, "#74c4aa"][i % 4]);
  }
  for (let i = 0; i < 17; i++) {
    const x = 435 + 19 * sin(i * 8.2),
      y = 156 + i * 2.83;
    bar(x, y, 19 + 16 * cos(i * 1.6), i % 4 === 2 ? 2.5 : 1.2, i % 3 ? gold : ivory);
    disc(x - 3, y, 1.04, ivory);
  }
}
function quay({ draw, bar, disc, rule }) {
  for (let i = 0; i < 5; i++) {
    const x = 384 + i * 25,
      y = 132 - 6 * i + 7 * (i % 2);
    bar(x, y, 25, 20 + i * 6, ivory);
    draw(`M${x - 3} ${y + 2}l5 -8h19l8 8Z`, sea);
    bar(x + 2, y + 4, 22, 11, blue);
    for (let k = 0; k < 6; k++) bar(x + 3.5 * k + 3, y + 5, 1.8, 8, k % 3 ? gold : red);
    bar(x, y + 15, 25, 2, sea);
    bar(x + 1, y + 18, 24, 12, red);
    bar(x + 1, y + 19, 24, 7, black);
    for (let k = 0; k < 3; k++) disc(x + 5 + 7 * k, y + 21, 1.8, orange);
  }
  bar(369, 151, 121, 3, sea);
  for (let x = 381; x < 490; x += 17) {
    rule(`M${x} 154V139`, sea, 1.2);
    bar(x - 1.8, 139, 3.6, 5, orange);
    bar(x - 2.8, 138, 5.6, 1.4, sea);
  }
}
function bridge({ draw, rule, disc, bar }) {
  // Every upright rises from the same parabola as the arch.
  const arch = "M-20 130Q80 38 180 130";
  for (let i = 0; i < 3; i++)
    rule(`M-20 ${130 + i * 5}Q80 ${38 + i * 5} 180 ${130 + i * 5}`, i === 0 ? orange : red, i === 0 ? 3 : 2);
  for (let x = -20; x <= 180; x += 5) {
    const y = 84 + 0.0046 * (x - 80) ** 2;
    bar(x - 1, y - 0.7, 1.8, 14, red);
    if (x % 20 === 0) {
      bar(x - 1.5, y - 5, 3, 20, red);
      disc(x, y - 6, 2.1, gold);
    }
  }
  rule(`M-20 147Q80 55 180 147`, black, 11);
  rule(`M-20 144Q80 52 180 144`, orange, 6);
  rule(arch, red, 1.2);
  draw("M6 125H24V151H32V158H-2V151H6Z", sea);
  bar(9, 123, 4, 28, red);
  bar(14, 120, 2, 32, red);
  for (let x = 0; x < 118; x += 7) bar(x, 152, 7 - x / 26, 6 + (x % 3), sea);
  bar(0, 151, 126, 2, black);
}
function rig({ draw, disc, bar, rule }) {
  // Flag, funnels and the warm navigation lamp read in silhouette even
  // at the smallest size of the boarding slip.
  bar(111, 56, 2, 91, sea);
  bar(112, 56, 0.9, 91, ivory);
  disc(112, 56, 2.1, gold);
  draw("M111 58C94 53 94 65 67 59L77 65L67 73C85 77 93 66 111 71Z", orange);
  draw("M104 58V70M85 68L93 61L101 63L93 70Z", ivory, ivory, 1);
  rule("M254 59L137 127M254 59L355 111", sea, 0.95);
  draw("M172 126L164 83L193 78L202 123Z", ivory, sea, 1.5);
  draw("M164 85L193 78L197 97L167 102Z", orange);
  draw("M181 82L193 78L197 97L186 99Z", red);
  draw("M160 80L195 73L197 83L162 90Z", black);
  draw("M182 76L191 74L193 84L184 86ZM186 99L197 97L201 117L190 119Z", blue);
  rule("M160 79L195 72", ivory, 1.8);
  disc(178, 92, 6.4, ivory);
  draw("M173 94L176 88L183 91L179 96Z", red);
  bar(252, 57, 4, 53, sea);
  bar(254.5, 55, 1.5, 44, gold);
  rule("M238 69L270 62", sea, 2.3);
  bar(251, 50, 6, 10, red);
  bar(252, 50, 4, 8, gold);
  bar(250, 49, 8, 2, sea);
  disc(254, 48, 1.9, sea);
  rule("M316 102V82H330V94", black, 2.5);
  bar(316, 84, 14, 8, red);
  bar(323, 84, 6, 8, orange);
}
function ring({ c, disc, rule }, x, y, r) {
  c.save();
  c.translate(x, y);
  c.rotate(-0.18);
  c.scale(0.88 * r, r);
  disc(0, 0.1, 0.82, null, sea, 0.51);
  disc(0, 0, 0.82, null, red, 0.41);
  for (let i = 0; i < 4; i++) {
    c.rotate(PI / 2);
    rule("M-.24 -.78Q0 -.87 .24 -.78", ivory, 0.42);
  }
  c.restore();
}
function saloon(p) {
  const { c, draw, rule, disc, bar } = p;
  draw("M92 137L305 84L377 104V163L92 176Z", ivory);
  draw("M92 137L305 84V170L92 176Z", "#e9dcb3");
  const glass = new Path2D("M92 139L305 88V137L92 163Z");
  draw(glass, black);
  c.save();
  c.clip(glass);
  for (let i = 0; i < 8; i++) {
    const u = i / 8,
      v = (i + 1) / 8;
    const x = 96 + 206 * u ** 1.5,
      b = 96 + 206 * v ** 1.5 - 2 - 2 * v;
    const y = 141 - (x - 96) * 0.22,
      t = 160 - (x - 96) * 0.12;
    draw(`M${x} ${y}L${b} ${y - (b - x) * 0.22}V${t - (b - x) * 0.12}L${x} ${t}Z`, i % 3 ? gold : jade);
    draw(`M${x} ${y}L${b} ${y - (b - x) * 0.22}V${y + (t - y) * 0.35}L${x} ${t - 4}Z`, i % 3 ? blue : sea);
    const mid = (x + b) / 2,
      h = 3 + v * 4;
    if (i % 3 !== 2) {
      disc(mid, t - h * 1.35, h * 0.57, black);
      disc(mid + 1, t - h * 0.07, h * 0.96, black);
      if (i % 2) disc(mid - h * 0.55, t - h * 1.45, h * 0.34, black);
      else rule(`M${mid - h * 0.55} ${t - h * 1.61}h${h * 1.47}`, black, h * 0.28);
    }
    rule(`M${x} ${y + 4 + i * 0.44}l${b - x} ${-(b - x) * 0.21}`, black, 1.7);
  }
  c.restore();
  draw("M303 91L377 107V141L303 137Z", sea);
  for (let i = 0; i < 4; i++) {
    const x = 308 + i * 17,
      y = 99 + i * 3.4;
    draw(`M${x} ${y}l13 2.5V${134 + i}l-13 -1Z`, i % 2 ? gold : ivory);
    draw(`M${x} ${y}l13 2.5v3l-13 18Z`, jade);
    rule(`M${x} ${y + 8}l13 2`, sea, 2);
  }
  rule("M90 163L305 137L378 141", black, 3.3);
  rule("M91 164L305 139L379 143", gold, 1.4);
  draw("M84 132L304 78L385 102V107L304 87L84 136Z", ivory);
  draw("M84 136L304 86L385 105L384 110L304 95L85 141Z", black);
  rule("M84 135L305 85L385 104", red, 2.5);
  rule("M92 170L303 156", blue, 5);
  // The registry plate follows the sheer between the glass and the rub rail.
  c.save();
  c.translate(336, 147);
  c.rotate(-0.063);
  bar(-24, -8, 48, 16, sea);
  bar(-23, -7, 46, 14, ivory);
  p.label("瀬戸号", 0, 4, "900 12px serif");
  c.restore();
  ring(p, 136, 158, 8.5);
  ring(p, 244, 146, 12.6);
}
function rail({ rule, disc }) {
  for (const i of [0, 2.72, 3.48, 4.24, 5]) {
    const x = 302 + i * 23,
      y = 137 - i * i * 0.45;
    rule(`M${x} ${y}v27`, sea, 2.7);
    rule(`M${x + 0.5} ${y}v27`, ivory, 1.5);
  }
  rule("M301 137Q361 139 417 126", black, 3.5);
  rule("M301 137Q361 139 417 126", ivory, 1.75);
  disc(417, 126, 2.6, gold);
  for (let i = 0; i < 4; i++) rule(`M${72 + i * 8} ${159 - i * 0.3}v20`, ivory, 1.2);
  rule("M71 159L99 158", sea, 2);
}
function hull({ draw, disc, rule }) {
  draw("M65 171Q249 166 335 157Q394 151 439 131Q416 190 386 225Q178 212 90 192Z", black);
  draw("M65 171Q249 166 335 157Q394 151 439 131Q431 152 421 170Q380 199 184 192L84 187Z", blue);
  draw("M65 171Q249 166 335 157Q394 151 439 131L428 154Q350 190 76 180Z", sea);
  draw("M69 175Q383 168 437 136L431 149Q378 183 73 179Z", orange);
  rule("M66 171Q249 166 335 157Q394 151 439 131", gold, 4);
  rule("M66 170Q249 165 335 156Q394 150 439 130", ivory, 2);
  rule("M83 186Q342 200 422 167", ivory, 2);
  draw("M439 131Q422 178 386 225Q406 191 412 159Z", red);
  draw("M439 131Q421 177 396 207Q417 173 424 151Z", orange);
  disc(390, 162, 7, ivory, black, 1.6);
  disc(390, 162, 4.5, sea);
  for (let i = 0; i < 7; i++) {
    const x = 127 + i * 37;
    disc(x, 179 - i * i * 0.092, 2.25 + i * 0.29, black, ivory, 1.1);
  }
}
function wake({ draw, disc, rule }) {
  draw("M0 181Q42 192 59 185L52 181Q77 188 119 189L104 192L127 192L168 201L118 196L86 197Z", ivory);
  draw("M0 200L169 216L19 207L151 222L0 213ZM95 208L204 211L183 207L292 217L216 218Z", mist);
  draw("M0 221L168 244L22 237L117 255H0ZM128 218L296 241L263 236L434 246L489 235L490 255H278Z", black);
  draw(
    "M102 200L132 200Q177 192 226 202L201 203Q255 211 299 206L262 203Q332 204 358 197L350 203Q389 200 404 185L404 191L429 178Q423 189 416 192L451 186Q439 196 418 202L449 199L429 211L449 209Q434 220 394 224L417 227L363 226L249 215L277 216L188 209L210 208Z",
    ivory,
  );
  draw(
    "M199 201L285 211L230 207L345 219L311 212L361 214L341 212Q386 208 420 194Q398 209 373 212Q406 211 428 202Q416 217 367 219L384 222Z",
    mist,
  );
  draw(
    "M162 226L302 239L291 235L382 240L319 232L419 235L388 231L490 218V225L463 229L490 228V238L399 244L422 249Z",
    jade,
  );
  for (let i = 0; i < 46; i++) {
    const x = 362 + ((i * 61.3) % 91),
      y = 189 + 8 * sin(i * 9) - i * 0.24;
    disc(x, y, 0.55 + (i % 4) * 0.28, ivory);
  }
  rule(
    "M0 236L63 245M63 226L147 233M213 232L340 249M222 223L312 232M417 250L490 240M446 221L482 211M318 222L387 229M382 235L405 235",
    ivory,
    1.45,
  );
}
// A small repeat of dry flecks reads as paper at 1× without a full
// image readback or a second ticket-sized backing store.
function paper(c) {
  const tile = document.createElement("canvas");
  tile.width = tile.height = 192;
  const surface = tile.getContext("2d"),
    image = surface.createImageData(192, 192);
  let seed = 1201;
  for (let i = 0; i < image.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const light = seed > 0x7fffffff;
    image.data[i] = light ? 255 : 61;
    image.data[i + 1] = light ? 240 : 32;
    image.data[i + 2] = light ? 204 : 19;
    image.data[i + 3] = 32 * ((seed & 255) / 255) ** 3;
  }
  surface.putImageData(image, 0, 0);
  c.save();
  c.scale(0.58, 0.58);
  c.fillStyle = c.createPattern(tile, "repeat");
  c.fillRect(0, 0, 850, 440);
  c.restore();
}
export function ticket(canvas) {
  const p = plate(canvas, 490, 255);
  sky(p);
  channel(p);
  quay(p);
  bridge(p);
  rig(p);
  saloon(p);
  rail(p);
  hull(p);
  wake(p);
  paper(p.c);
}
