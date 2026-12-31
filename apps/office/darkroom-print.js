import { stocks } from "./negative.js";

export const number = (i) => String(i + 1).padStart(2, "0");
export function film(photo) {
  const stock = stocks.find((s) => s.id === photo.film?.stock);
  return stock ? `${stock.name} ${stock.iso}` : "Quick shot";
}
function surface(w, h) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas.getContext("2d");
}
// One negative frame, both for the interactive filmstrip and the exported proof.
function frame(c, photo, index, marked) {
  c.fillStyle = "#211e1c";
  c.fillRect(0, 0, 480, 360);
  c.fillStyle = "#e0c693";
  c.beginPath();
  for (let x = 14; x < 480; x += 48) {
    for (const y of [7, 333]) c.roundRect(x, y, 21, 20, 4);
  }
  c.fill();
  c.fillStyle = "#090908";
  c.fillRect(7, 36, 466, 262);
  const { canvas: image } = photo;
  const scale = Math.min(466 / image.width, 262 / image.height);
  const w = image.width * scale,
    h = image.height * scale;
  c.drawImage(image, 240 - w / 2, 167 - h / 2, w, h);
  c.fillStyle = "#edaa5a";
  c.font = "bold 21px monospace";
  c.fillText(`${number(index)}  ▸  ${film(photo).toUpperCase()}`, 11, 322);
  c.fillText(`${number(index)}A`, 424, 322);
  if (!marked) return;
  c.beginPath();
  c.ellipse(241, 169, 226, 148, -0.08, 0, Math.PI * 2);
  c.ellipse(241, 168, 229, 151, -0.06, 0, 1.9);
  c.strokeStyle = "#ff512d";
  c.lineWidth = 6;
  c.stroke();
}
export function thumbnail(photo, index, marked) {
  const c = surface(480, 360);
  frame(c, photo, index, marked);
  return c.canvas;
}
export function contact(photos, pin) {
  const cols = Math.min(4, photos.length),
    rows = Math.ceil(photos.length / cols);
  const c = surface(cols * 480 + 80, rows * 374 + 126);
  c.fillStyle = "#f8e8c8";
  c.fillRect(0, 0, c.canvas.width, c.canvas.height);
  c.fillStyle = "#2e2722";
  c.font = "italic 40px Georgia, serif";
  c.fillText("Contact sheet", 40, 60);
  c.font = "bold 19px monospace";
  c.textAlign = "right";
  c.fillText(`OFFICE   /   ${String(photos.length).padStart(2, "0")} FR`, c.canvas.width - 40, 58);
  c.textAlign = "left";
  photos.forEach((photo, i) => {
    c.save();
    c.translate(40 + 480 * (i % cols), 90 + 374 * Math.floor(i / cols));
    frame(c, photo, i, photo === pin);
    c.restore();
  });
  return c.canvas;
}
export function proof(photo, index) {
  const { canvas: image } = photo;
  const w = Math.max(image.width, Math.min(800, Math.round((2400 * image.width) / image.height))),
    h = Math.round((w * image.height) / image.width);
  const b = Math.max(1, Math.round(w * 0.035)),
    c = surface(w + b * 2, h + b * 5);
  c.fillStyle = "#fff7e6";
  c.fillRect(0, 0, c.canvas.width, c.canvas.height);
  c.drawImage(image, b, b, w, h);
  c.fillStyle = "#322821";
  c.font = `italic ${b}px Georgia, serif`;
  c.fillText(photo.caption || "", b, h + 2.65 * b, w);
  c.fillStyle = "#735745";
  c.font = `bold ${b * 0.52}px monospace`;
  c.fillText(`${number(index)}   /   ${film(photo).toUpperCase()}`, b, h + 4 * b);
  return c.canvas;
}
