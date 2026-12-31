import * as T from "./graphics.js";
import { brass, canvas, paper, vermilion } from "./library-craft.js";
import { lettering } from "./library-index.js";

// Keep the illustration in register with the big seasonal print over the window seat.
function frontispiece(c, image) {
  c.save();
  c.textAlign = "center";
  c.fillStyle = "#1b4241";
  c.font = "bold 54px Georgia";
  c.fillText("Reading room", 256, 126);
  c.fillStyle = "#984727";
  c.font = "bold 20px monospace";
  c.fillText("T H E   L I B R A R Y", 256, 58);
  c.font = "italic 27px Georgia";
  c.fillText("Lake  ·  Four seasons", 256, 587);
  c.beginPath();
  c.arc(256, 340, 171, 0, 2 * Math.PI);
  c.strokeStyle = "#b08346";
  c.lineWidth = 3;
  c.stroke();
  c.beginPath();
  c.arc(256, 340, 164, 0, 2 * Math.PI);
  c.clip();
  c.drawImage(image, 92, 176, 328, 328);
  c.restore();
}
function titlePage(c, title, subtitle) {
  c.save();
  c.translate(512, 0);
  c.textAlign = "center";
  c.fillStyle = "#97432a";
  c.font = "bold 20px monospace";
  c.fillText("O N   T H E   D E S K", 256, 58);
  c.fillRect(66, 81, 380, 2);
  c.fillRect(66, 556, 380, 2);
  c.fillStyle = "#203b38";
  c.font = "bold 49px Georgia";
  const lines = lettering(c, title || "Choose a volume", 380, 4);
  lines.forEach((line, i) => c.fillText(line, 256, 310 - (lines.length - 1 - i) * 54));
  c.fillStyle = "#89402b";
  c.font = "italic 32px Georgia";
  lettering(c, subtitle || "Field notes, ideas and more", 364, 3).forEach((line, i) =>
    c.fillText(line, 256, 395 + 38 * i),
  );
  c.translate(256, 556);
  c.rotate(Math.PI / 4);
  c.fillRect(-9, -9, 18, 18);
  c.restore();
}
function spread(c, image, title, subtitle, aim) {
  const gradient = c.createLinearGradient(0, 0, 1024, 0);
  for (const [x, color] of [
    [0, "#e8cea5"],
    [0.07, "#fff2cf"],
    [0.33, "#fff5da"],
    [0.43, "#f9e8c6"],
    [0.49, "#d5b88b"],
    [0.5, "#967453"],
  ]) {
    gradient.addColorStop(x, color);
    gradient.addColorStop(1 - x, color);
  }
  c.fillStyle = gradient;
  c.fillRect(0, 0, 1024, 640);
  frontispiece(c, image);
  titlePage(c, title, subtitle);
  if (aim === null) return;
  const light = c.createRadialGradient(1024 * aim, 250, 35, 1024 * aim, 250, 810);
  light.addColorStop(0, "#ffdc7f1e");
  light.addColorStop(0.36, "#ffca6306");
  light.addColorStop(1, "#53342154");
  c.fillStyle = light;
  c.fillRect(0, 0, 1024, 640);
}

// Sweep one sheet down over the ends of the signatures, with a narrow valley at the sewing.
function leaves() {
  const geometry = new T.PlaneGeometry(0.52, 0.325, 64, 3);
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const u = uv.getX(i),
      s = 2 * Math.abs(u - 0.5);
    const row = Math.floor(i / 65);
    const top = row === 1 || row === 2;
    const z = row < 2 ? -0.1625 : 0.1625;
    const height = 0.031 + 0.025 * (1 - s) * (1 - Math.exp(-13 * s));
    position.setXYZ(i, position.getX(i), top ? height : 0.028, z);
    uv.setY(i, z < 0 ? 1 : 0);
  }
  geometry.computeBoundingSphere();
  return geometry;
}
function binding(f) {
  f.shade(0.01, 0.001, 0.015, 0.88, 0.62);
  f.box(0x722f25, 0, 0.005, 0, 0.548, 0.01, 0.35);
  f.box(paper, 0, 0.02, 0, 0.52, 0.021, 0.325);
  for (let i = 0; i < 4; i++) f.box(0xd7ae7b, 0, 0.013 + i * 0.004, 0, 0.521, 0.0009, 0.326);
  for (const x of [-0.26, 0.26]) for (const z of [-0.167, 0.167]) f.box(brass, x, 0.011, z, 0.027, 0.003, 0.016);
  const ribbon = f.child(0.042, 0.019, 0.194, -0.12);
  ribbon.box(vermilion, 0, -0.005, 0, 0.023, 0.002, 0.07, 0.247);
  ribbon.box(0xfaaf61, 0, -0.009, 0.022, 0.023, 0.003, 0.003, 0.247);
  for (const [i, color] of [0x42837a, 0xd89b47, vermilion].entries())
    f.box(color, 0.265, 0.021 + i * 0.002, -0.114 + 0.046 * i, 0.047, 0.002, 0.035);
}
export function volume(f, print) {
  binding(f);
  const { ctx, texture, material } = canvas(1024, 640);
  f.place(new T.Mesh(leaves(), material), 0, 0, 0);
  let lastTitle,
    lastSubtitle,
    version,
    aim = 0.35;
  function page(title, subtitle, target = aim) {
    if (title === lastTitle && subtitle === lastSubtitle && print.version === version && target === aim) return;
    lastTitle = title;
    lastSubtitle = subtitle;
    version = print.version;
    aim = target;
    spread(ctx, print.image, title, subtitle, aim);
    texture.needsUpdate = true;
  }
  page();
  return {
    page,
    update() {
      if (version !== print.version) page(lastTitle, lastSubtitle);
    },
    light(lit, aim) {
      page(lastTitle, lastSubtitle, lit ? aim : null);
      material.color.set(lit ? 0xffffff : 0xb8c5c7);
    },
  };
}

// Foil stamp the same fanlight that crowns the library entrance onto each cloth cover.
export function stamp(f, label, color) {
  const { ctx: c, material } = canvas(320, 400);
  c.fillStyle = color;
  c.fillRect(0, 0, 320, 400);
  c.strokeStyle = "#efbf76";
  c.lineWidth = 2;
  for (const inset of [16, 22]) c.strokeRect(inset, inset, 320 - inset * 2, 400 - inset * 2);
  c.textAlign = "center";
  c.font = "bold 44px Georgia";
  c.fillStyle = "#ffe6b1";
  c.fillText(label, 160, 121, 247);
  c.font = "17px monospace";
  c.fillText("L I B R A R Y", 160, 338);
  c.translate(160, 275);
  for (const r of [31, 89, 98]) {
    c.beginPath();
    c.arc(0, 0, r, Math.PI, 2 * Math.PI);
    c.closePath();
    c.stroke();
  }
  for (let i = 0; i < 15; i++) {
    c.rotate(-Math.PI / 16);
    c.fillRect(31, -1, 58, 2);
    c.fillRect(74, -3, 6, 6);
  }
  f.place(new T.Mesh(new T.PlaneGeometry(0.245, 0.315), material), 0, 0.0425, 0, -Math.PI / 2);
}
