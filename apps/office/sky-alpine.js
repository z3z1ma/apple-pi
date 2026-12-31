// Paint the distant relief into a single panorama. Snow, rock, foothills
// and lights occupy the same sheet, so the ridges can occlude one another.
const width = 4096;
function patch(c, tone, points) {
  c.beginPath();
  c.fillStyle = tone;
  for (const [x, y] of points) c.lineTo(x, y);
  c.closePath();
  c.fill();
}
function saddle(x) {
  const d = Math.max(0, Math.abs(x) - 25);
  return 108 + 1.36 * d ** 0.84 + 3 * Math.sin(x * 0.028) + 1.7 * Math.cos(x * 0.16);
}
function ravines(c, rand, snow) {
  for (let i = 0; i < 275; i++) {
    const x = (rand() - 0.5) * (snow ? 282 : 670),
      y = saddle(x) - 2 + rand() * 25;
    const length = 18 + rand() * (snow ? 60 : 168),
      dx = (x / 117 - 0.13 + rand() * 0.18) * length;
    const w = 1 + rand() ** 2 * (snow ? 15 : 36),
      end = x + dx;
    const left = x < 15;
    const colour = snow ? (left ? "#978dba84" : "#d1a0af63") : left ? "#53488545" : "#ffe0ba49";
    patch(c, i % 5 ? colour : "#fff4d451", [
      [x, y],
      [x + w, y + rand() * 12],
      [x + dx * 0.36 + w * 0.64, y + length * 0.47],
      [end, y + length],
      [x + dx * 0.32, y + length * 0.41],
    ]);
  }
}
function volcano(c, rand) {
  c.save();
  c.translate(width / 2 + 22, 0);
  const ridge = [];
  for (let x = -512; x <= 512; x += 2) ridge.push([x, saddle(x) + rand() * 2.9]);
  patch(c, "#887daa", [...ridge, [512, 390], [-512, 390]]);
  c.clip();
  patch(c, "#b392ae", [
    [6, 77],
    [460, 120],
    [460, 324],
    [147, 278],
    [50, 163],
    [35, 164],
  ]);
  ravines(c, rand, false);
  const snow = [];
  for (let x = -174; x <= 174; x += 3) {
    const tongue = 22 * Math.cos(x * 0.14) ** 6 + 14 * Math.sin(x * 0.061) + rand() * 12;
    snow.push([x, 165 + Math.abs(x) * 0.14 + tongue]);
  }
  c.save();
  patch(c, "#ffecd7", [[-174, 65], ...snow, [174, 65]]);
  c.clip();
  ravines(c, rand, true);
  c.restore();
  const veil = c.createLinearGradient(0, 143, 0, 292);
  veil.addColorStop(0, "#f5ccb400");
  veil.addColorStop(1, "#f5ccb4fc");
  c.fillStyle = veil;
  c.fillRect(-512, 143, 1024, 240);
  c.restore();
}
function valley(c, rand, edge, i) {
  c.save();
  c.clip();
  for (let n = 0; n < 520; n++) {
    const [x, y] = edge[Math.floor(rand() * (edge.length - 1))];
    const span = rand() * 123;
    patch(c, n % 3 ? "#5954831e" : "#fddbc32a", [
      [x, y - 4],
      [x + span * 0.42, y + 17],
      [x + span, y + 78],
      [x + span * 0.1, y + 39],
    ]);
  }
  const mist = c.createLinearGradient(0, 230 + i * 38, 0, 303 + i * 38);
  mist.addColorStop(0, "#f9cbb900");
  mist.addColorStop(1, "#f9cbb9b5");
  c.fillStyle = mist;
  c.fillRect(0, 140, width, 250);
  for (let n = 0; n < 135; n++) {
    const [x, y] = edge[Math.floor(rand() * (edge.length - 1))];
    const base = y + 14 + rand() * 26;
    for (let j = 0; j < 12; j++) {
      c.fillStyle = j % 2 ? "#cab0b9" : "#b29cab";
      const u = x + rand() * 52,
        v = base + rand() * 9;
      c.fillRect(u, v, 2 + rand() * 6, 4);
      if (rand() < 0.55) {
        c.fillStyle = "#ffaf3c";
        c.fillRect(u, v + 1, 1.8, 1.35);
      }
    }
  }
  c.restore();
}
export function hills(c, rand) {
  volcano(c, rand);
  for (let i = 0; i < 3; i++) {
    const edge = [];
    let drift = 0;
    for (let x = 0; x <= width; x += 2) {
      drift = 0.94 * drift + rand() * 5 - 2.5;
      const a = (x * Math.PI * 2) / width;
      const y =
        255 +
        i * 38 +
        Math.cos(a * 7 + i) * 18 +
        Math.sin(22 * a + i) * 8 +
        Math.cos(4 * a - i) * 19 +
        drift * Math.min(1, x / 65, (width - x) / 65);
      edge.push([x, y]);
    }
    patch(c, ["#b29db4", "#837da0", "#64698a"][i], [[0, 384], ...edge, [width, 384]]);
    valley(c, rand, edge, i);
  }
}
