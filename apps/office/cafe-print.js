import { jacket } from "./vinyl-art.js";
import * as T from "./graphics.js";

// One sheet of café stationery, including the long screen print over the bar.
const cream = "#fff0ce",
  ink = "#183940",
  vermillion = "#e35d3c";
function type(c, text, x, y, size, color, weight = 600, font = "sans-serif") {
  c.font = `${weight} ${size}px ${font}`;
  c.fillStyle = color;
  c.fillText(text, x, y);
}
function circle(c, x, y, r, color) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, 2 * Math.PI);
  c.fill();
}
function hill(c, i, y, color, random) {
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(0, 510);
  for (let x = 0; x <= 2048; x += 4) {
    const height =
      y + 50 * Math.sin(x * 0.008 + i) + 29 * Math.sin(x * 0.01 + 2 * i) + 6 * Math.sin(x * 0.05) + random() * 6;
    c.lineTo(x, height);
    if (i > 1 && random() < 0.35) {
      const h = 8 + random() ** 2 * 52;
      c.lineTo(x + 6, height - h);
      c.lineTo(x + 10, height);
    }
  }
  c.lineTo(2048, 510);
  c.fill();
}
function mural(c, random) {
  c.fillStyle = "#ffdcac";
  c.fillRect(0, 0, 2048, 512);
  circle(c, 1660, 197, 150, vermillion);
  for (let i = 0; i < 16; i++) {
    c.fillStyle = "#ffefc59e";
    c.fillRect(random() * 2000, 50 + random() * 220, 40 + random() * 320, 2 + random() * 7);
  }
  hill(c, 0, 297, "#cc8e70", random);
  hill(c, 1, 327, "#ae7970", random);
  hill(c, 2, 371, "#426669", random);
  hill(c, 3, 447, ink, random);
  type(c, "K O H A R U", 686, 150, 110, ink, 600, "Georgia");
  type(c, "小 春 喫 茶   /   C O F F E E   &   R E C O R D S", 693, 207, 30, ink);
  for (let i = 0; i < 6; i++) {
    const x = 180 + random() * 400,
      y = 80 + random() * 100;
    c.strokeStyle = ink;
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(x, y);
    c.quadraticCurveTo(x + 14, y - 2, x + 22, y + 9);
    c.quadraticCurveTo(x + 22, y - 2, x + 38, y - 8);
    c.stroke();
  }
}
function chalk(c) {
  c.fillStyle = ink;
  c.fillRect(0, 512, 640, 512);
  type(c, "AT THE COUNTER", 35, 585, 36, cream);
  c.fillStyle = "#e99863";
  c.fillRect(36, 610, 570, 3);
  const names = ["House espresso", "Hojicha latte", "Melon pan", "Strawberry cake", "Matcha roll"];
  const kana = ["エスプレッソ", "ほうじ茶ラテ", "メロンパン", "苺のケーキ", "抹茶ロール"];
  names.forEach((name, i) => {
    type(c, name, 35, 677 + i * 69, 35, cream, 500, "Georgia");
    type(c, kana[i], 390, 677 + i * 69, 27, "#ffca90");
  });
}
function decals(c) {
  c.fillStyle = vermillion;
  c.fillRect(1152, 512, 896, 190);
  type(c, "ラムネ", 1200, 650, 119, cream, 900);
  type(c, "COLD  SODA", 1632, 632, 56, cream);
  c.fillStyle = ink;
  c.fillRect(1152, 702, 896, 160);
  type(c, "本 日 の 珈 琲     /     HOUSE BLEND", 1200, 800, 45, cream);
  c.fillStyle = cream;
  c.fillRect(1152, 862, 896, 162);
  type(c, "Melon pan     Strawberry     Matcha", 1195, 966, 54, ink, 500, "Georgia");
}
export function prints(parent, random) {
  const sheet = document.createElement("canvas");
  sheet.width = 2048;
  sheet.height = 1024;
  const c = sheet.getContext("2d");
  mural(c, random);
  chalk(c);

  decals(c);
  const grain = document.createElement("canvas");
  grain.width = grain.height = 128;
  const ctx = grain.getContext("2d"),
    image = ctx.createImageData(128, 128);
  for (let i = 0; i < image.data.length; i += 4) {
    const value = random() > 0.5 ? 255 : 0;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = value;
    image.data[i + 3] = random() * 14;
  }
  ctx.putImageData(image, 0, 0);
  c.fillStyle = c.createPattern(grain, "repeat");
  c.fillRect(0, 0, 2048, 1024);
  const map = new T.CanvasTexture(sheet);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  const mat = new T.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0x61584b });
  function print(x, y, z, w, h, u, v, a, b) {
    const plane = new T.PlaneGeometry(w, h),
      uv = plane.attributes.uv;
    for (let i = 0; i < 4; i++)
      uv.setXY(i, (u + 2 + (a - 4) * uv.getX(i)) / 2048, 1 - (v + 2 + (b - 4) * (1 - uv.getY(i))) / 1024);
    const m = new T.Mesh(plane, mat);
    m.position.set(x, y, z);
    parent.add(m);
  }
  print(0, 2.37, -6.49, 7.6, 1.9, 0, 0, 2048, 512);
  print(-2.23, 2.37, -3.35, 1.51, 1.17, 0, 512, 640, 512);

  print(-6.3, 2, -2.32, 1.37, 0.29, 1152, 512, 896, 190);
  print(0.45, 1.61, -2.397, 0.79, 0.133, 1152, 702, 896, 160);
  print(-1.87, 1.066, -2.237, 1.79, 0.176, 1152, 862, 896, 162);
}

// A separate plate lets the record change without uploading the whole bar mural.
export function easel(parent) {
  let id = "local";
  const map = new T.CanvasTexture(jacket(id));
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  const mat = new T.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0x61584b });
  const panel = new T.Mesh(new T.PlaneGeometry(0.85, 0.85), mat);
  panel.position.set(6.42, 1.61, -2.98);
  parent.add(panel);
  return (next) => {
    if (next !== id) {
      id = next;
      map.image = jacket(id);
      map.needsUpdate = true;
    }
  };
}
