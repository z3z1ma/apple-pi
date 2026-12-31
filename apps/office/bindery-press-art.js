// Four bookcloths. Each uses the same brass die and a different set of inks
// for the frontispieces. Draw at print size; the reader only scales the sheets.
const cloth = {
  pine: ["#093c38", "#29655a", "#93c9a8", "#f37745", "#9d4025"],
  ink: ["#172e4b", "#34537c", "#85bed7", "#ffad51", "#305783"],
  clay: ["#742e24", "#ac4a2c", "#efa875", "#fbd874", "#a24128"],
  plum: ["#44233e", "#764661", "#cc97a3", "#ff9a79", "#86365d"],
};
const paper = "#fff4d8",
  gold = "#eabe76";
export const palette = (book) => cloth[book.cover] ?? cloth.pine;
export function sheet(w = 720, h = 960) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas.getContext("2d");
}
function rect(c, color, x, y, w, h) {
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
}
function disk(c, color, x, y, r) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, 2 * Math.PI);
  c.fill();
}
function shape(c, color, path) {
  c.fillStyle = color;
  c.fill(new Path2D(path));
}
function stroke(c, color, width, path) {
  c.lineWidth = width;
  c.strokeStyle = color;
  c.stroke(path);
}
function star(c, x, y, r, ink) {
  c.save();
  c.translate(x, y);
  c.scale(r, r);
  shape(c, ink, "M0 -1 Q.14 -.1 .75 0 Q.14 .1 0 1 Q-.14 .1 -.75 0 Q-.14 -.1 0 -1");
  c.restore();
}
function pines(c, ink) {
  for (let i = 0; i < 20; i++) {
    const x = i * 33,
      y = 243 + 83 * Math.sin(x * 0.006) + 22 * Math.sin(x * 7);
    shape(
      c,
      ink,
      `M${x} ${y} l17 41 -9 -4 18 32 -12 -4 22 37 -27 -9 0 102 h-17 v-106 l-26 13 19 -39 -10 4 20 -29 -10 2Z`,
    );
  }
}
function beacon(c, ink) {
  shape(c, "#ffefad99", "M436 208 L-20 83 V211");
  shape(
    c,
    ink,
    "M350 388 L382 327 450 311 515 322 595 283 665 301 V415 H283 Z M394 193 H459 V204 H394 M420 202 L427 152 434 202",
  );
  shape(c, paper, "M410 221 H440 L450 327 H396 Z");
  shape(
    c,
    ink,
    "M410 221 H440 L450 327 H434 L428 228 H407 Z M393 217 H458 V229 H393 M398 193 H453 L426 166 Z M400 195 H407 V220 H400 M445 195 H452 V220 H445",
  );
  rect(c, ink, 415, 249, 6, 14);
  disk(c, paper, 425, 204, 12);
  shape(c, ink, "M395 328 L349 336 323 386 H497 V327 Z M-9 306 L60 331 97 345 167 355 217 380 H-9 Z");
}
function town(c, ink) {
  for (let x = -7; x < 640; x += 28) {
    const y = 233 + 42 * Math.sin(x * 0.014) + 23 * Math.sin(x * 4);
    rect(c, ink, x, y, 29, 92);
    for (let k = 0; k < 6; k++) rect(c, paper, x + 5 + (k % 2) * 12, y + 7 + 12 * Math.floor(k / 2), 6, 5);
  }
  shape(c, ink, "M282 301 L298 153 H332 L349 301 M280 154 L315 119 350 154 M312 129 L315 75 318 129");
  disk(c, paper, 315, 179, 12);
  stroke(c, ink, 3, new Path2D("M315 169 V179 L322 183"));
  for (let x = -10; x < 625; x += 84) shape(c, ink, `M${x} 367 v-53 h86 v53 h-10 a33 33 0 0 0 -66 0 Z`);
}

// A landscape inside an arched plate. Depth comes from the overlapping cuts;
// lines on the water are left unprinted around the reflection.
export function plate(c, colors, variant, x, y, w, h) {
  const [ink, mid, pale, sun] = colors;
  const arch = new Path2D("M0 390 V200 C0 -61 620 -61 620 200 V390 Z");
  c.save();
  c.translate(x, y);
  c.scale(w / 620, h / 390);
  c.save();
  c.clip(arch);
  rect(c, pale, 0, 0, 620, 390);
  const sx = variant === 0 ? 363 : 205;
  for (let i = 0; i < 48; i++) {
    c.save();
    c.translate(sx, 162);
    c.rotate((i * Math.PI) / 24);
    shape(c, "#fff0bd49", "M0 0 L-6 -455 H6 Z");
    c.restore();
  }
  disk(c, sun, sx, 162, 87);
  disk(c, paper, sx, 162, 74);
  for (let i = 0; i < 28; i++)
    rect(c, "#fff7d480", ((i * 139) % 676) - 82, 65 + ((i * 43) % 163), 36 + i * 3, 1 + (i % 5));
  shape(
    c,
    mid,
    "M0 216 Q57 156 127 190 L169 210 210 203 278 220 Q326 235 375 196 L420 164 466 147 567 182 620 153 V391 H0",
  );
  shape(c, ink, "M0 183 Q101 213 168 227 L257 249 337 251 454 225 542 196 621 174 V390 H0");
  rect(c, mid, 0, 263, 620, 128);
  for (let i = 0; i < 256; i++) {
    const u = ((i * 61) % 677) - 42,
      v = (i * 29) % 128;
    const reflected = Math.abs(u - sx) < (i % 17) * 4;
    rect(c, reflected ? paper : i % 2 ? pale : ink, u, 263 + v, 5 + (i % 33), (i % 4) + 1);
  }
  [pines, beacon, town][variant](c, ink);
  for (let i = 0; i < 3; i++) {
    const u = 155 + 53 * i,
      v = 136 - 31 * i + 7 * (i % 2);
    shape(c, ink, `M${u} ${v} q13 -5 28 5 q10 -13 28 -14 q-18 7 -27 20 q-14 -10 -29 -11`);
  }
  c.restore();
  stroke(c, gold, 5, arch);
  c.restore();
}

function medallion(c, x, y, ink) {
  c.save();
  c.translate(x, y);
  for (let i = 0; i < 12; i++) {
    c.rotate(Math.PI / 6);
    shape(c, ink, "M0 0 Q-11 -22 0 -29 Q11 -22 0 0");
  }
  disk(c, paper, 0, 0, 7);
  c.restore();
}
export function endmark(c, x, y, ink) {
  medallion(c, x, y, ink);
  for (const d of [-1, 1]) {
    rect(c, ink, x + d * 40, y, d * 98, 2);
    star(c, x + d * 148, y, 10, ink);
  }
}

function rails(c) {
  for (const n of [0, 9])
    stroke(c, gold, n === 0 ? 3 : 1, new Path2D(`M${79 + n} ${41 + n} H${679 - n} V${919 - n} H${79 + n}Z`));
  for (const x of [102, 656]) for (const y of [65, 894]) star(c, x, y, 17, gold);
  for (let i = 0; i < 28; i++) {
    star(c, 109, 109 + i * 27, 6, gold);
    star(c, 649, 109 + i * 27, 6, gold);
  }
}
function grain(c) {
  // Interlaced threads with a deep channel at the joint.
  for (let x = 0; x < 720; x += 3) rect(c, "#ffefcb12", x, 0, 1, 960);
  for (let y = 0; y < 960; y += 4) rect(c, "#00000019", 0, y, 720, 1);
  const fold = c.createLinearGradient(0, 0, 66, 0);
  for (const [stop, color] of [
    [0, "#0008"],
    [0.3, "#fff2"],
    [0.7, "#0003"],
    [0.81, "#0008"],
    [0.9, "#fff1"],
    [1, "#0000"],
  ])
    fold.addColorStop(stop, color);
  rect(c, fold, 0, 0, 66, 960);
  for (const y of [103, 116, 844, 857]) rect(c, gold, 2, y, 43, 4);
}
export function jacket(c, colors, lines, size, count) {
  rect(c, colors[0], 0, 0, 720, 960);
  grain(c);
  rails(c);
  c.textAlign = "center";
  c.fillStyle = gold;
  c.font = "bold 18px monospace";
  c.fillText("T H E    B I N D E R Y", 379, 104);
  c.fillStyle = "#ffedbb";
  c.font = `bold ${size}px Georgia, serif`;
  lines.forEach((v, i) => c.fillText(v, 379, 260 + (i - (lines.length - 1) / 2) * size * 1.07 + size * 0.28, 488));
  plate(c, colors, count % 3, 141, 419, 476, 302);
  endmark(c, 379, 797, gold);
  c.fillStyle = gold;
  c.font = "italic 28px Georgia, serif";
  c.fillText(count ? `${count} ${count === 1 ? "chapter" : "chapters"}` : "Unbound", 379, 875);
}

export function paperStock(c, left) {
  const fold = c.createLinearGradient(left ? 720 : 0, 0, left ? 0 : 720, 0);
  for (const [stop, color] of [
    [0, "#c1a17b"],
    [0.023, "#ead8b6"],
    [0.1, "#fff3d9"],
    [0.36, "#fff8e6"],
    [0.94, "#fff4de"],
    [1, "#f1e4c9"],
  ])
    fold.addColorStop(stop, color);
  rect(c, fold, 0, 0, 720, 960);
  for (let i = 0; i < 3300; i++) rect(c, i % 2 ? "#89673813" : "#fff9", (i * 61) % 720, (i * 37) % 959, 1 + (i % 4), 1);
}
