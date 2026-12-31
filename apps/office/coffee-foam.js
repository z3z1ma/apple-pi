// A cup is a moving sheet of crema. A slow pour displaces it radially;
// a quick pass pulls a thin wake through whatever was already on top.
const size = 448,
  R = size / 2,
  tau = 2 * Math.PI;
const grounds = {
  bright: ["#af5720", "#e69c47", "#913715"],
  house: ["#8d3813", "#da803a", "#71240b"],
  dark: ["#52200f", "#b15820", "#451808"],
};
function crema(c, roast, dairy) {
  const [dark, honey, edge] = grounds[roast];
  c.save();
  c.translate(R, R);
  const base = c.createRadialGradient(-31, -48, 24, 0, 0, R);
  base.addColorStop(0, dark);
  base.addColorStop(0.72, honey);
  base.addColorStop(0.86, dark);
  base.addColorStop(0.97, honey);
  base.addColorStop(1, edge);
  c.fillStyle = base;
  c.fillRect(-R, -R, size, size);
  c.fillStyle = dairy === "black" ? "#39130557" : "#ffc88233";
  c.fillRect(-R, -R, size, size);
  for (let j = 0; j < 98; j++) {
    c.beginPath();
    c.strokeStyle = j % 3 ? "#fff0b713" : "#3b0f0411";
    c.lineWidth = 1 + (j % 5);
    for (let i = 0; i < 85; i++) {
      const a = j * 9 + i * 0.049,
        r = R * (1 - (j / 98) ** 1.68) + 6 * Math.sin(a * 4 + j * 0.1) + 5 * Math.sin(a * 3 + j * 0.32) - i * 0.16;
      c.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    c.stroke();
  }
  for (let i = 1; i < 2400; i++) {
    const a = i * 2.399963,
      r = (1 - (i / 2400) ** 4) * R;
    c.beginPath();
    c.arc(Math.cos(a) * r, Math.sin(a) * r, i % 47 ? 0.4 + (i % 11) * 0.112 : 2.65, 0, tau);
    c.fillStyle = i % 3 ? "#ffedbd67" : "#4612017c";
    c.fill();
  }
  c.restore();
}
function bilinear(out, src, k, x, y) {
  const l = Math.floor(x),
    t = Math.floor(y),
    u = x - l,
    v = y - t;
  const i = (l + t * size) * 4,
    j = i + size * 4;
  for (let n = 0; n < 3; n++) {
    const a = src[i + n] + (src[i + 4 + n] - src[i + n]) * u;
    const b = src[j + n] + (src[j + 4 + n] - src[j + n]) * u;
    out[k + n] = a + (b - a) * v;
  }
}
function deposit(out, src, p, x, y) {
  const dx = x - p.x,
    dy = y - p.y,
    d2 = dx * dx + dy * dy;
  const k = (x + y * size) * 4;
  // The spout traveled a segment, not a row of dots. Fill the wake
  // continuously even when the pointer crosses the cup between frames.
  const t = Math.min(1, Math.max(0, -(dx * p.vx + dy * p.vy) * p.inverse));
  if ((dx + t * p.vx) ** 2 + (dy + t * p.vy) ** 2 <= p.area) {
    out[k] = 255;
    out[k + 1] = p.color;
    out[k + 2] = p.color - 29;
    return;
  }
  const f = 1 - d2 / 19600;
  const scale = Math.sqrt(1 - (p.area * f * f) / d2),
    drag = f * f * f * 0.2;
  const u = p.x + dx * scale - p.vx * drag,
    v = p.y + dy * scale - p.vy * drag;
  bilinear(out, src, k, Math.min(size - 1.01, Math.max(0, u)), Math.min(size - 1.01, Math.max(0, v)));
}
function push(image, src, p) {
  const out = image.data;
  src.set(out);
  const end = Math.min(size, p.y + 140);
  for (let y = Math.max(0, Math.ceil(p.y - 140)); y < end; y++) {
    const w = Math.sqrt(19600 - (y - p.y) ** 2);
    for (let x = Math.max(0, Math.ceil(p.x - w)); x < Math.min(size, p.x + w); x++) deposit(out, src, p, x, y);
  }
}
export function foam(state) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const c = canvas.getContext("2d", { willReadFrequently: true });
  state.surface = canvas;
  let image, previous;
  const src = new Uint8ClampedArray(size * size * 4);
  function reset() {
    crema(c, state.roast, state.dairy);
    image = c.getImageData(0, 0, size, size);
    previous = null;
    state.milk = 0;
  }
  function pour(point, dt, nib = 1) {
    const x = R * (1 + point.x),
      y = R * (1 + point.y);
    const start = previous ?? { x, y };
    const dx = x - start.x,
      dy = y - start.y,
      d = Math.hypot(dx, dy);
    const steps = Math.min(12, 1 + Math.floor(d / 11));
    const area = (dt * 4600 * nib * nib + d * 2.7 * nib) / steps;
    const color = state.dairy === "oat" ? 234 : 247;
    for (let i = 1; i <= steps; i++) {
      push(image, src, {
        x: start.x + (dx * i) / steps,
        y: start.y + (dy * i) / steps,
        vx: dx / steps,
        vy: dy / steps,
        inverse: d ? (steps / d) ** 2 : 0,
        area,
        color,
      });
    }
    state.milk = Math.min(1, state.milk + dt * 0.43);
    c.putImageData(image, 0, 0);
    previous = { x, y };
  }
  // Guided pours use a low spout to lay down unbroken ribbons. Paint into
  // this same surface so the next freehand pass can pull through the motif.
  function ribbon(pattern, step) {
    const color = state.dairy === "oat" ? "#ffedc7" : "#fff7db";
    let p;
    c.save();
    c.translate(R, R);
    for (let j = 0; j <= 16; j++) {
      p = pattern((step - 1 + j / 16) / 90);
      c.beginPath();
      c.arc(p.x, p.y, p.r, 0, tau);
      c.fillStyle = color;
      c.fill();
    }
    c.restore();
    state.milk = step / 90;
    return { x: p.x / R, y: p.y / R };
  }
  return {
    ribbon,
    reset,
    pour,
    lift: () => {
      if (state.milk > 0 && !previous) image = c.getImageData(0, 0, size, size);
      previous = null;
    },
  };
}
// Paired, tapering strokes turn at the outside of each frond.
export function leaf(t) {
  if (t < 0.72) {
    const n = t / 0.12,
      i = Math.floor(n),
      a = (n - i) * Math.PI * 2;
    const w = 155 - 17.4 * i,
      h = 120 - 37 * i;
    const u = Math.sin(a);
    return {
      x: w * u,
      y: h - (157 - i * 19) * (1 - Math.sqrt(Math.max(0, 1 - u * u))),
      r: 5 + (7.8 - i * 0.35) * Math.sin(Math.abs(u) * Math.PI * 0.97),
    };
  }
  if (t < 0.84) {
    const a = ((t - 0.72) / 0.12) * Math.PI * 2;
    return { x: 34 * Math.sin(a) ** 3, y: -126 - 22 * Math.cos(a) + 10 * Math.cos(a * 2), r: 17 };
  }
  const u = (t - 0.84) / 0.16;
  return { x: 4 * Math.sin(2 * Math.PI * u), y: -129 + 300 * u, r: 10 - 8 * u };
}
export function heart(t) {
  if (t >= 0.83) {
    const a = (t - 0.83) / 0.17;
    return { x: 0, y: -63 + 220 * a, r: 12 - 11 * a };
  }
  const n = (t / 0.83) * 4,
    i = Math.floor(n),
    a = (n - i) * tau;
  const w = 145 - i * 32;
  const y = -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 17;
  return { x: w * Math.sin(a) ** 3, y: y * w - 17, r: i === 3 ? 26 : 9 + i * 2 };
}
