import { catalogue, lettering } from "./library-index.js";
import * as T from "./graphics.js";
import { canvas, walnut, oak, honey, brass, ink } from "./library-craft.js";

const sections = [
  ["observations", "Field notes", "#864222"],
  ["direction", "Direction", "#204e50"],
  ["ideas", "Ideas", "#b74227"],
  ["archive", "Alumni", "#354260"],
];

// The gilt details of every spine and every changeable jacket share two
// print sheets. Dynamic titles never force the static bindings to re-upload.
function press(w, h) {
  const { ctx, material, texture } = canvas(w, h);
  const positions = [],
    uv = [],
    indices = [];
  function paste(frame, x, y, z, width, height, sx, sy, sw, sh, angle = 0) {
    const n = positions.length / 3;
    for (const [a, b] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]) {
      const dx = (a - 0.5) * width,
        dy = (b - 0.5) * height;
      const p = frame.pos(
        x + dx * Math.cos(angle) - dy * Math.sin(angle),
        y + dy * Math.cos(angle) + dx * Math.sin(angle),
        z,
      );
      positions.push(p.x, p.y, p.z);
      uv.push((sx + 1 + a * (sw - 2)) / w, 1 - (sy + 1 + (1 - b) * (sh - 2)) / h);
    }
    indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
  }
  function bind(group) {
    const geo = new T.BufferGeometry();
    geo.setIndex(indices);
    geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
    geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    group.add(new T.Mesh(geo, material));
  }
  return { ctx, texture, paste, bind };
}
const cloth = [
  "#455d59",
  "#745444",
  "#cfa863",
  "#5b7280",
  "#af5941",
  "#928773",
  "#284044",
  "#c38153",
  "#ba925f",
  "#3b736d",
  "#8f4740",
  "#3c4454",
  "#a8705e",
  "#7c835e",
  "#66464b",
  "#c8bca0",
];
function spine(c, i, random) {
  c.save();
  c.translate((i % 16) * 64, Math.floor(i / 16) * 256);
  c.fillStyle = cloth[i % 16];
  c.fillRect(0, 0, 64, 256);
  const gradient = c.createLinearGradient(0, 0, 64, 0);
  gradient.addColorStop(0, "#281c1caa");
  gradient.addColorStop(0.18, "#ffdfad29");
  gradient.addColorStop(0.65, "#35202000");
  gradient.addColorStop(1, "#2b191988");
  c.fillStyle = gradient;
  c.fillRect(0, 0, 64, 256);
  c.fillStyle = "#22172236";
  c.fillRect(0, 0, 64, 14);
  c.fillStyle = "#ffde98";
  c.fillRect(3, 22, 58, 2);
  c.fillRect(3, 232, 58, 3);
  if (i % 3 === 0) {
    c.fillRect(3, 28, 58, 1);
    c.fillRect(3, 220, 58, 1);
  }
  c.textAlign = "center";
  c.font = "bold 15px Georgia";
  c.fillText(["I", "II", "III", "IV", "V"][i % 5], 32, 51);
  for (let n = 0; n < 7; n++) {
    const width = 12 + random() * 30;
    c.fillRect(32 - width / 2, 67 + n * 6, width, 2);
  }
  if (i % 4 !== 0) {
    c.fillStyle = "#f5dcad";
    c.fillRect(8, 169, 48, 31);
    c.fillStyle = "#584334";
    c.font = "14px monospace";
    c.fillText(String(100 + i * 13), 32, 191);
  }
  c.restore();
}
function row(f, print, start, y, end) {
  const { random, box } = f;
  let x = start;
  while (x < end - 0.08) {
    const w = 0.043 + random() * 0.05,
      h = 0.246 + random() * 0.11;
    const index = Math.floor(random() * 32),
      z = 0.1 + random() * 0.035;
    const lean = random() < 0.09 && end - x > 0.26 ? -0.22 : 0;
    const center = x + w / 2 - (lean * h) / 2;
    box(cloth[index % 16], center, y + h / 2, z - 0.11, w, h, 0.22, 0, 0, lean);
    print.paste(f, center, y + h / 2, z + 0.001, w, h, (index % 16) * 64, Math.floor(index / 16) * 256, 64, 256, lean);
    x += w + 0.002 - lean * h;
  }
}
function header(print, f, i) {
  const [, label, color] = sections[i];
  const c = print.ctx;
  c.save();
  c.translate(0, 1536 + i * 128);
  c.fillStyle = color;
  c.fillRect(0, 0, 1024, 128);
  c.fillStyle = "#eeb880";
  c.font = "42px Georgia";
  c.fillText(`0${i + 1}`, 44, 79);
  c.fillRect(136, 29, 2, 70);
  c.fillStyle = "#fff1d4";
  c.font = "60px Georgia";
  c.fillText(label, 181, 83);
  c.strokeStyle = "#efbf86";
  c.lineWidth = 2;
  for (let j = 0; j < 4; j++) {
    c.beginPath();
    c.arc(997 - j * 22, 115, 78, Math.PI, Math.PI * 2);
    c.stroke();
  }
  c.restore();
  f.box(walnut, 0, 2.51, 0.23, 2.25, 0.335, 0.07);
  print.paste(f, 0, 2.51, 0.27, 2.18, 0.272, 0, 1536 + i * 128, 1024, 128);
}
function jacket(c, section, number, title) {
  const [, label, color] = sections[section];
  c.save();
  c.translate(number * 256, section * 384);
  c.beginPath();
  c.rect(0, 0, 256, 384);
  c.clip();
  c.fillStyle = color;
  c.fillRect(0, 0, 256, 384);
  c.fillStyle = "#fff0c9";
  c.font = "bold 17px sans-serif";
  c.fillText(label.toUpperCase(), 25, 42);
  c.fillRect(25, 57, 208, 2);
  c.font = "26px Georgia";
  lettering(c, title, 202, 6).forEach((line, n) => c.fillText(line, 25, 99 + n * 31));
  c.fillStyle = "#f6bf7c";
  c.beginPath();
  c.arc(131, 350, 44 + number * 6, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = color;
  for (let i = 0; i < 6; i++) c.fillRect(45, 340 + i * 8, 170, 2 + i);
  c.fillStyle = "#25191240";
  c.fillRect(9, 0, 4, 384);
  c.restore();
}
function books(kit, f, print, i) {
  const jackets = [];
  const [kind, label, color] = sections[i];
  for (let j = 0; j < 4; j++) {
    const x = [-1.68, -1.26, 1.26, 1.68][j];
    const y = 1.49;
    f.box(color, x, y, 0.164, 0.274, 0.41, 0.074);
    print.paste(f, x, y, 0.202, 0.274, 0.41, j * 256, i * 384, 256, 384);
    let card, lastTitle;
    f.action(`${kind}-${j}`, () => card?.title || `Browse ${label}`, kind, x, y, 0.21, 0.34, 0.46, 0.09, {
      frontOnly: true,
      ref: () => card?.ref,
    });
    jackets.push((next) => {
      card = next;
      const title = card?.title || label;
      if (lastTitle === title) return;
      lastTitle = title;
      jacket(print.ctx, i, j, title);
      print.texture.needsUpdate = true;
    });
  }
  return catalogue(kit, f, sections[i], jackets);
}
function gallery(f, print) {
  const { box } = f;
  box(0x432d27, 0, 2, -0.183, 4, 4, 0.075);
  for (const x of [-1.97, -0.99, 0.99, 1.97]) box(oak, x, 2, 0, 0.065, 4, 0.425);
  for (const y of [0.46, 0.86, 1.26, 1.73, 2.13, 2.53, 2.93, 3.33, 3.73]) {
    for (const x of [-1.48, 1.48]) {
      box(honey, x, y, 0.01, 0.96, 0.043, 0.39);
      if (y !== 1.26 && y !== 3.73) row(f, print, x - 0.45, y + 0.022, x + 0.45);
    }
  }
  for (const y of [0.46, 0.86, 2.93, 3.33, 3.73]) {
    box(honey, 0, y, 0.01, 1.965, 0.043, 0.39);
    if (y !== 3.73) row(f, print, -0.945, y + 0.022, 0.945);
  }
  for (const x of [-1.48, -0.49, 0.49, 1.48]) {
    box(walnut, x, 0.22, 0, 0.968, 0.44, 0.41);
    box(oak, x, 0.232, 0.203, 0.942, 0.374, 0.046);
    box(brass, x, 0.335, 0.244, 0.186, 0.022, 0.052);
  }
  box(walnut, 0, 3.854, 0, 4, 0.23, 0.446);
  box(honey, 0, 3.98, 0, 4.06, 0.067, 0.54);
  for (let i = 0; i < 49; i++) box(oak, -1.94 + i * 0.081, 3.85, 0.235, 0.032, 0.182, 0.044);
  box(brass, 0, 3.734, 0.212, 3.975, 0.014, 0.032);
  f.block(0, 0, 4, 0.465, 4);
}
export function stacks(kit, frame) {
  const spines = press(1024, 512),
    covers = press(1024, 2048),
    update = [];
  const angle = 0.85;
  for (let j = 0; j < 32; j++) spine(spines.ctx, j, frame().random);
  sections.forEach(([kind, label], i) => {
    const side = i < 2 ? -1 : 1,
      outer = i === 0 || i === 3;
    const f = outer
      ? frame(side * (5.71 + 2 * Math.cos(angle)), 0, -6.2 + 2 * Math.sin(angle), -side * angle)
      : frame(side * 3.7, 0, -6.2);
    gallery(f, spines);
    header(covers, f, i);
    update.push(books(kit, f, covers, i));
    f.box(ink, 0, 1.62, 0.161, 1.94, 1.37, 0.12);
    f.box(brass, 0, 1.62, 0.224, 1.876, 1.288, 0.012);

    for (const sideX of [-1.48, 1.48]) {
      f.action(`${kind}-shelf-${sideX}`, `Browse ${label}`, kind, sideX, 1.68, 0.018, 0.905, 2.85, 0.276, {
        frontOnly: true,
      });
      f.box(brass, sideX, 1.285, 0.211, 0.912, 0.017, 0.025);
    }
  });
  spines.bind(kit.group);
  covers.bind(kit.group);
  return (data) => {
    for (const refresh of update) refresh(data);
  };
}
