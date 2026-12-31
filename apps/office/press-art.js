import { carve, cuts } from "./press-art-blocks.js";
import { typeset } from "./press-art-type.js";
export { fonts } from "./press-art-type.js";
export { cuts };

export const inks = [
  ["#133f45", "Bottle green"],
  ["#c33f24", "Vermilion"],
  ["#201c24", "Lampblack"],
  ["#2958a0", "Lapis"],
  ["#883651", "Madder"],
  ["#27704f", "Emerald"],
  ["#663879", "Mulberry"],
  ["#cd8017", "Ochre"],
].map(([id, label]) => ({ id, label }));
export const papers = [
  ["shell", "Shell", "#fff1d4"],
  ["wheat", "Wheat", "#f7d697"],
  ["blush", "Blush", "#ffd1c1"],
  ["mist", "Mist", "#d2eae4"],
  ["newsprint", "Newsprint", "#e4dfd2"],
].map(([id, label, color]) => ({ id, label, color }));
function surface(w, h) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  return canvas.getContext("2d");
}

// Bound the working set by area, not by number of layers or undo states.
// Changing registration or moving a block never needs another carving.
const plates = new Map();
let area = 0;
function plate(key, create) {
  if (plates.has(key)) {
    const hit = plates.get(key);
    plates.delete(key);
    plates.set(key, hit);
    return hit;
  }
  const canvas = create();
  area += canvas.width * canvas.height;
  while (area > 9_000_000 && plates.size) {
    const [old, item] = plates.entries().next().value;
    area -= item.width * item.height;
    plates.delete(old);
  }
  plates.set(key, canvas);
  return canvas;
}
function plateSize(b, proof) {
  const max = Math.max(b.w, b.h) * (proof ? 2 : 1);
  return Math.min(2000, Math.max(128, 2 ** (Math.ceil(2 * Math.log2(max)) / 2)));
}
function woodcut(c, b, face, proof) {
  const cut = cuts.find((item) => item.id === b.cut) ?? cuts[0];
  const size = plateSize(b, proof);
  const canvas = plate(`${cut.id}:${face}:${size}:${c.fillStyle}`, () => {
    const layer = surface(size * Math.min(1, cut.ratio), size * Math.min(1, 1 / cut.ratio));
    layer.fillStyle = c.fillStyle;
    layer.strokeStyle = c.fillStyle;
    carve(layer, cut, face);
    return layer.canvas;
  });
  c.drawImage(canvas, -b.w / 2, -b.h / 2, b.w, b.h);
}
export function drawCut(c, id, w, h) {
  const block = { cut: id, w, h };
  woodcut(c, block, 0, false);
  woodcut(c, block, 1, false);
}

const originals = new WeakMap();
let next = 0;
function sample(photo) {
  if (!originals.has(photo)) {
    const scale = 118 / Math.max(photo.width, photo.height, 1);
    const c = surface(photo.width * scale, photo.height * scale);
    c.imageSmoothingQuality = "high";
    c.drawImage(photo, 0, 0, c.canvas.width, c.canvas.height);
    const { data, width, height } = c.getImageData(0, 0, c.canvas.width, c.canvas.height);
    originals.set(photo, { id: ++next, data, width, height });
  }
  return originals.get(photo);
}
function screen(image, face, single, ink, proof) {
  const { width, height, data } = image;
  const pitch = proof ? 10 : 5;
  const c = surface(width * pitch, height * pitch);
  c.scale(pitch / 10, pitch / 10);
  c.fillStyle = ink;
  // A broad midtone plate, interleaved with the darker key screen. The
  // key alone carries the whole range for a single-ink photograph.
  for (let i = 0; i < width * height; i++) {
    const j = i * 4;
    const value = 1 - (0.23 * data[j] + 0.67 * data[j + 1] + 0.1 * data[j + 2]) / 255;
    const amount = single ? value : face === 0 ? (value - 0.31) / 0.69 : Math.min(1, value * 1.62);
    // Dot area, not its diameter, should follow the tone. Grow the
    // deepest shadows a little more where the circles start touching.
    const tone = Math.max(0, (amount * data[j + 3]) / 255);
    const radius = 5.64 * Math.sqrt(tone) + 1.03 * tone ** 6;
    if (radius < 0.25) continue;
    const y = Math.floor(i / width),
      x = i % width;
    c.beginPath();
    c.arc(x * 10 + 3.5 + 3 * ((y + face) % 2), y * 10 + 5, radius, 0, 2 * Math.PI);
    c.fill();
  }
  return c.canvas;
}
function photograph(c, b, face, proof) {
  if (b.single && face) return;
  const image = sample(b.photo);
  const key = `photo:${image.id}:${face}:${!!b.single}:${proof}:${c.fillStyle}`;
  const dots = plate(key, () => screen(image, face, b.single, c.fillStyle, proof));
  c.drawImage(dots, -b.w / 2, -b.h / 2, b.w, b.h);
}
function printLayer(c, b, doc, face, proof) {
  const ink = b.single ? b.ink : b.ink ^ face;
  c.save();
  try {
    c.translate(b.x + (ink ? doc.dx : 0), b.y + (ink ? doc.dy : 0));
    c.rotate(((b.angle ?? 0) * Math.PI) / 180);
    c.fillStyle = doc.inks[ink];
    if (b.kind === "text") typeset(c, b);
    if (b.kind === "cut") woodcut(c, b, face, proof);
    if (b.kind === "photo") photograph(c, b, face, proof);
  } finally {
    c.restore();
  }
}

// A fixed stock texture, independent of the order of rendering or dragging.
// A proof shows the broken contact of the rollers at the high fibres.
function texture(proof) {
  const n = 512,
    c = surface(n, n);
  let seed = 1327;
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pixels = c.createImageData(n, n);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const v = r() < 0.56 ? 255 : 36;
    pixels.data[i] = v;
    pixels.data[i + 1] = v;
    pixels.data[i + 2] = v;
    pixels.data[i + 3] = r() ** 3 * (proof ? 46 : 29);
  }
  c.putImageData(pixels, 0, 0);
  for (let i = 0; i < 2050; i++) {
    c.strokeStyle = i % 3 ? "#fffcdf38" : "#4e2d181e";
    c.lineWidth = 0.3 + r();
    c.beginPath();
    c.moveTo(n * r(), n * r());
    c.lineTo(n * r(), n * r());
    // Only the first few pixels of a fibre catch the light.
    c.setLineDash([1 + 9 * r(), 800]);
    c.stroke();
  }
  if (proof) {
    c.fillStyle = "#fff3d995";
    for (let i = 0; i < 2400; i++) c.fillRect(r() * n, r() * n, 0.35 + r() ** 5 * 2, 0.26 + r());
  }
  return c.canvas;
}
const grain = new Map();
export function drawPoster(c, doc, proof = false) {
  c.save();
  try {
    c.fillStyle = papers.find((item) => item.id === doc.paper)?.color ?? papers[0].color;
    c.fillRect(0, 0, 900, 1200);
    for (const block of doc.blocks) {
      if (block.kind !== "text") printLayer(c, block, doc, 1, proof);
      printLayer(c, block, doc, 0, proof);
    }
    if (!grain.has(proof)) grain.set(proof, texture(proof));
    c.fillStyle = c.createPattern(grain.get(proof), "repeat");
    c.fillRect(0, 0, 900, 1200);
  } finally {
    c.restore();
  }
}
