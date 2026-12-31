// The same little cakes appear in the pastry case, on the order slip and on the saucer.
const turn = 2 * Math.PI;
function oval(c, color, x, y, r, h = r, angle = 0) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y, r, h, angle, 0, turn);
  c.fill();
}
function glaze(c, ...colors) {
  const g = c.createRadialGradient(-25, -30, 1, -5, -6, 80);
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
  return g;
}
function crumbs(c, count, radius, color) {
  for (let i = 1; i <= count; i++) {
    const r = radius * Math.sqrt(i / count),
      a = i * 2.39996;
    oval(c, color, Math.cos(a) * r, Math.sin(a) * r, 1.3 + 0.6 * Math.sin(i * 4), 0.8, i);
  }
}
function bun(c) {
  oval(c, "#7c3919", 1, 4, 69);
  oval(c, glaze(c, "#ffe3a5", "#edaf4b", "#c35d17", "#722810"), 0, 0, 70);
  c.rotate(0.74);
  c.clip();
  const dough = glaze(c, "#fff1b2", "#ffda79", "#ee9838", "#be5011");
  for (let i = -3; i <= 3; i++)
    for (let j = -3; j <= 3; j++) {
      c.beginPath();
      c.roundRect(i * 25 - 11, j * 25 - 11, 22, 22, 5);
      c.fillStyle = dough;
      c.fill();
      c.strokeStyle = "#ffe6a679";
      c.lineWidth = 1.8;
      c.stroke();
    }
  crumbs(c, 260, 68, "#fff4c0aa");
}
function roll(c) {
  oval(c, "#4a4616", 0, 6, 69);
  oval(c, glaze(c, "#c2cf6c", "#99a43b", "#6e781e", "#8d501b"), 0, 0, 70);
  crumbs(c, 180, 68, "#39491655");
  c.beginPath();
  for (let a = 0; a < turn * 2.44; a += 0.045) {
    const r = 3.93 * a;
    c.lineTo(Math.sin(a) * r, Math.cos(a) * r);
  }
  c.lineCap = "round";
  c.lineWidth = 15;
  c.strokeStyle = "#45501680";
  c.stroke();
  c.lineWidth = 12;
  c.strokeStyle = glaze(c, "#fffffa", "#fff4ca", "#dec092");
  c.stroke();
  oval(c, "#fff8dd", 0, 0, 10);
  crumbs(c, 70, 60, "#fffad9aa");
}
function berry(c, x, y, angle) {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  oval(c, "#a236204f", 1, 4, 20, 28);
  const g = c.createRadialGradient(-8, -12, 1, -3, -3, 30);
  g.addColorStop(0, "#ff9876");
  g.addColorStop(0.43, "#ee3226");
  g.addColorStop(1, "#8a0c1b");
  oval(c, g, 0, 0, 19, 26);
  for (let i = 0; i < 26; i++) {
    const r = Math.sqrt(i / 26),
      a = i * 2.4;
    oval(c, "#ffe498", 16 * r * Math.cos(a), 22 * r * Math.sin(a), 0.83, 1.48);
  }
  oval(c, "#ffffff99", -9, -12, 3, 6, 0.47);
  for (let i = -2; i <= 2; i++) oval(c, i % 2 ? "#36542f" : "#779336", 6 * i, -23 + Math.abs(i) * 3, 4, 10, i * 0.74);
  c.restore();
}
function cake(c) {
  oval(c, "#b25f36", 0, 8, 65);
  oval(c, "#ffd786", 0, 5, 65);
  oval(c, glaze(c, "#fffffc", "#fff5d7", "#ddb881"), 0, -2, 65);
  for (let i = 0; i < 15; i++) {
    c.rotate(turn / 15);
    oval(c, "#c492624f", 50, 3, 14, 12, 0.6);
    oval(c, "#fffcef", 50, 0, 14, 12, 0.6);
    oval(c, "#efd7b7", 48, 0, 9, 2, 0.6);
  }
  berry(c, -23, -12, -0.55);
  berry(c, 24, -12, 0.72);
  berry(c, 0, 21, 3.26);
}
export function pastry(c, kind) {
  if (kind === "none") return;
  c.save();
  oval(c, "#47230d45", 4, 9, 71, 69);
  ({ melon: bun, roll, berry: cake })[kind](c);
  c.restore();
}
