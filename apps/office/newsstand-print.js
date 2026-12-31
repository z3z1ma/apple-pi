import * as T from "./graphics.js";
import { paint, mesh } from "./architecture-kit.js";

const red = "#993323",
  ink = "#202d3d",
  cream = "#fff2d2";
function type(c, text, x, y, size, color, width, face = "Georgia,serif") {
  c.font = `bold ${size}px ${face}`;
  c.textAlign = "center";
  c.fillStyle = color;
  c.fillText(text, x, y, width);
}
function disk(c, x, y, r, color) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
}
// Six small lithographs with different silhouettes in the same inks.
function sail(c) {
  c.fillStyle = cream;
  c.fill(new Path2D("M43 257L203 257L181 275L72 275Z M119 124L119 248L54 248Z M126 159L126 248L180 248Z"));
}
function pines(c) {
  for (let k = 0; k < 36; k++) disk(c, 19 + ((k * 53) % 222), 109 + ((k * 79) % 202), 1 + (k % 4), cream);
  for (let k = 0; k < 4; k++) {
    const x = k * 68 + 21,
      y = 128 + ((k * 51) % 77);
    c.beginPath();
    c.moveTo(x - 64, 351);
    c.lineTo(x, y);
    c.lineTo(x + 47, 346);
    c.fillStyle = ink;
    c.fill();
    c.beginPath();
    c.moveTo(x - 22, y + 76);
    c.lineTo(x, y);
    c.lineTo(x + 17, y + 76);
    c.fillStyle = cream;
    c.fill();
  }
}
function folded(c) {
  c.fillStyle = cream;
  c.fill(
    new Path2D(
      "M25 167 L66 142 L109 211 L62 194 L45 123 L151 201 L210 111 L169 219 L232 184 L152 268 L76 213 L63 156Z",
    ),
  );
  c.fillStyle = "#efb778";
  c.fill(new Path2D("M62 194L151 201L152 268Z"));
}
function train(c) {
  c.fillStyle = ink;
  c.fillRect(0, 237, 256, 11);
  for (let k = 0; k < 3; k++) {
    const x = k * 87 - 2;
    c.fillStyle = red;
    c.fillRect(x, 198, 83, 39);
    c.fillStyle = ink;
    c.fillRect(x, 244, 11, 94);
    c.fillStyle = cream;
    for (let j = 0; j < 4; j++) c.fillRect(x + 7 + 18 * j, 205, 14, 17);
  }
}
function telescope(c) {
  for (let k = 0; k < 23; k++) disk(c, 11 + k * 11, 100 + ((k * 39) % 111), 1 + (k % 3), cream);
  disk(c, 135, 291, 76, cream);
  c.fillRect(41, 287, 187, 32);
  c.fillStyle = ink;
  c.fillRect(46, 278, 171, 9);
  c.translate(137, 259);
  c.rotate(-0.52);
  c.fillRect(-21, -78, 42, 99);
  c.fillStyle = cream;
  c.fillRect(-26, -76, 52, 13);
}
function reeds(c) {
  c.fillStyle = cream;
  for (let k = 0; k < 6; k++) {
    const x = 23 + k * 38,
      y = 176 + 36 * Math.sin(k * 1.6);
    c.fillRect(x, y, 3, 149);
    c.beginPath();
    c.ellipse(x + 6, y, 7, 30, 0.26, 0, Math.PI * 2);
    c.fill();
  }
}
const jackets = [sail, pines, folded, train, telescope, reeds];
function horizon(c, i) {
  const palette = ["#fcb873", "#f6dba5", "#56a3a9", "#dd8c76", "#453a52", "#a5c7ac"];
  c.fillStyle = palette[i];
  c.fillRect(0, 0, 256, 384);
  disk(c, 80 + ((i * 73) % 108), 165, 61, i % 2 ? red : cream);
  for (let j = 0; j < 4; j++) {
    c.beginPath();
    c.moveTo(0, 384);
    for (let x = 0; x <= 256; x += 4)
      c.lineTo(x, 175 + j * 51 + 44 * Math.cos(x * 0.022 + j + i) + 8 * Math.cos(x * 0.052 + j));
    c.lineTo(256, 384);
    c.fillStyle = ["#d85839", "#254968", "#3d8391", ink][(j + i) % 4];
    c.fill();
  }
  c.fillStyle = cream;
  for (let j = 0; j < 8; j++) c.fillRect((j * 37) % 220, 224 + j * 14, 12 + 33 * Math.abs(Math.cos(j)), 2);
  c.save();
  jackets[i](c);
  c.restore();
  const light = i === 4 ? cream : ink;
  type(c, ["Cove", "季 節", "Paper", "旅", "Azure", "川 音"][i], 128, 74, 58, light, 221);
  c.fillStyle = light;
  c.fillRect(21, 91, 214, 3);
  c.fillStyle = cream;
  c.fillRect(16, 332, 48, 32);
  for (let j = 0; j < 9; j++) {
    c.fillStyle = ink;
    c.fillRect(20 + j * 5, 337, j % 2 ? 2 : 3, 22);
  }
}
function panorama(c) {
  c.fillStyle = "#f5b36d";
  c.fillRect(0, 0, 1536, 400);
  disk(c, 1028, 130, 101, red);
  for (let j = 0; j < 3; j++) {
    c.beginPath();
    c.moveTo(0, 400);
    for (let x = 0; x <= 1536; x += 3)
      c.lineTo(x, 140 + j * 62 + 66 * Math.cos(x * 0.009 - j) + 15 * Math.sin(x * 0.037 - j * 3));
    c.lineTo(1536, 400);
    c.fillStyle = ["#b25d52", "#484862", ink][j];
    c.fill();
  }
  c.fillStyle = "#206475";
  c.fillRect(0, 294, 1536, 106);
  for (let j = 0; j < 95; j++) {
    c.fillStyle = j % 4 ? "#fff3bb82" : "#efad64";
    c.fillRect((347 * j) % 1536, 295 + ((j * 23) % 102), 32 + 28 * Math.sin(j), 2 + (j % 3));
  }
  c.fillStyle = ink;
  for (let i = 0; i < 6; i++) {
    const x = 365 + i * 61,
      y = 164 - 39 * Math.sin(i);
    c.beginPath();
    c.moveTo(x - 31, y - 20);
    c.quadraticCurveTo(x, y - 6, x + 26, y - 24);
    c.lineTo(x, y);
    c.fill();
  }
}
function stationery(c) {
  c.fillStyle = red;
  c.fillRect(0, 0, 1536, 216);
  type(c, "The Campus Gazette", 768, 153, 143, cream, 1378);
  for (const x of [46, 1490]) disk(c, x, 107, 11, "#f9bc72");
  for (let i = 0; i < 6; i++) {
    c.save();
    c.translate(i * 256, 228);
    c.beginPath();
    c.rect(0, 0, 256, 384);
    c.clip();
    horizon(c, i);
    c.restore();
  }
  c.translate(0, 624);
  panorama(c);
}
// One print run for the awning, the six jacket designs and the back of the shop.
export function woodcuts() {
  const map = paint(1536, 1024, stationery);
  const mat = new T.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0xc6ac87 });
  return (g, x, y, z, w, h, index) => {
    const face = new T.PlaneGeometry(w, h),
      uv = face.attributes.uv;
    const [a, b, d, e] =
      index === "sign" ? [0, 0, 1536, 216] : index === "river" ? [0, 624, 1536, 400] : [index * 256, 228, 256, 384];
    for (let j = 0; j < 4; j++)
      uv.setXY(j, (a + 3 + (d - 6) * uv.getX(j)) / 1536, 1 - (b + 3 + (e - 6) * (1 - uv.getY(j))) / 1024);
    return mesh(g, face, mat, x, y, z);
  };
}

// Wrap measured glyphs rather than counting letters: dispatches include CJK
// text, filenames and long uninterrupted references. Keep the excerpt literal.
function headline(c, body) {
  c.fillStyle = ink;
  c.textAlign = "left";
  c.font = "bold 60px Georgia,serif";
  const glyphs = Array.from(body.trim().split(/\r?\n/, 1)[0].slice(0, 300));
  for (let line = 0; line < 4 && glyphs.length; line++) {
    let end = 1;
    while (end < glyphs.length && c.measureText(glyphs.slice(0, end + 1).join("")).width < 902) end++;
    if (end < glyphs.length && line < 3) {
      const gap = glyphs.lastIndexOf(" ", end);
      if (gap > end * 0.57) end = gap + 1;
    }
    const row = glyphs.splice(0, end).join("").trimEnd();
    c.fillText(row + (line === 3 && glyphs.length ? "…" : ""), 53, 322 + line * 73, 918);
  }
}
function edition(c, item, failed) {
  c.fillStyle = cream;
  c.fillRect(0, 0, 1024, 768);
  type(c, "The Campus Gazette", 512, 106, 91, ink, 928);
  c.fillStyle = ink;
  for (const y of [132, 141, 215, 629]) c.fillRect(48, y, 928, 4);
  const available = !!item?.body?.trim();
  const section = available ? "LATEST DISPATCH" : "PROMENADE  /  NEWSSTAND";
  type(c, failed ? "DISPATCHES UNAVAILABLE" : section, 512, 193, 36, red, 912, "sans-serif");
  if (!failed && available) {
    headline(c, item.body);
    type(c, item.subtitle || item.ref || "", 512, 600, 30, red, 908);
  } else type(c, "The river edition", 512, 445, 76, ink, 856);
  c.fillStyle = red;
  c.fillRect(48, 654, 928, 76);
  type(c, "READ THE PAPER   →", 512, 708, 42, cream, 842, "sans-serif");
}
export function frontPage(g) {
  const map = paint(1024, 768, edition),
    mat = new T.MeshBasicMaterial({ map });
  mesh(g, new T.PlaneGeometry(1.46, 1.095), mat, 0, 1.611, 0.986);
  let previous, offline;
  return ({ data }) => {
    const item = data?.observations?.[0],
      failed = data?.errors?.observations;
    if (previous === item && offline === failed) return;
    previous = item;
    offline = failed;
    edition(map.image.getContext("2d"), item, failed);
    map.needsUpdate = true;
  };
}
