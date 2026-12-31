import { labels } from "./vinyl-art.js";
const steel = "#c9c9b1",
  black = "#17191c",
  tau = 2 * Math.PI;
const W = 680,
  H = 500,
  cx = 250,
  cy = 249,
  px = 521,
  py = 104,
  arm = 280;
const radius = (progress) => 203 - 113 * progress;
function angle(progress) {
  const d = Math.hypot(px - cx, cy - py);
  return Math.atan2(px - cx, cy - py) - Math.acos((d * d + arm * arm - radius(progress) ** 2) / (2 * arm * d));
}
function layer() {
  const canvas = document.createElement("canvas");
  canvas.width = W * 2;
  canvas.height = H * 2;
  const c = canvas.getContext("2d");
  c.scale(2, 2);
  return c;
}
function strip(c, x, y, w, h, color, r = 0) {
  c.fillStyle = color;
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fill();
}
function metal(c, x, y, w, h) {
  const m = c.createLinearGradient(x, y, x + w, y + h);
  ["#51504c", steel, "#fff7d9", "#828580", "#414744", steel].forEach((color, i) => m.addColorStop(i / 5, color));
  return m;
}
function circle(c, x, y, r, fill, stroke = 0) {
  c.beginPath();
  c.arc(x, y, r, 0, tau);
  if (stroke) {
    c.lineWidth = stroke;
    c.strokeStyle = fill;
    c.stroke();
  } else {
    c.fillStyle = fill;
    c.fill();
  }
}
function stamp(c, x, y, text, size = 12, color = steel) {
  c.fillStyle = color;
  c.font = `bold ${size}px monospace`;
  c.textAlign = "center";
  c.fillText(text, x, y);
}
function platter(c) {
  c.save();
  c.translate(cx, cy);
  c.shadowColor = "#110d0a88";
  c.shadowBlur = 20;
  c.shadowOffsetY = 12;
  circle(c, 0, 0, 236, black);
  c.shadowColor = "transparent";
  circle(c, 0, 0, 234, metal(c, -170, -170, 340, 340));
  circle(c, 0, 0, 227, black);
  for (let i = 0; i < 240; i++) {
    c.rotate(tau / 240);
    strip(c, -1, 221, 3, 5, steel);
  }
  circle(c, 0, 0, 218, "#343d3c");
  circle(c, 0, 0, 216, "#101016");
  for (let i = 0; i < 72; i++)
    circle(c, 0, 0, 88 + i * 1.65, i % 11 === 0 ? "#07070a" : "#2b2b2f", i % 11 === 0 ? 1.5 : 0.63);
  const polish = c.createConicGradient(0.58, 0, 0);
  for (let i = 0; i < 2; i++)
    for (const [t, a] of [
      [0, 0],
      [0.16, 0],
      [0.26, 0.14],
      [0.34, 0.05],
      [0.46, 0],
      [0.72, 0.02],
      [0.84, 0.08],
      [0.92, 0],
    ])
      polish.addColorStop((t + i) / 2, `rgba(242,235,210,${a})`);
  circle(c, 0, 0, 215, polish);
  circle(c, 0, 0, 79, "#38353a", 1);
  c.restore();
}
function meter(c, y, name) {
  c.save();
  c.translate(597, y);
  strip(c, -65, -40, 130, 81, black, 7);
  strip(c, -61, -36, 122, 72, "#ffd397", 5);
  for (let i = -6; i <= 6; i++) {
    c.save();
    c.translate(0, 32);
    c.rotate(i * 0.138);
    strip(c, -1, -60, 2, i % 3 ? 5 : 10, i > 3 ? "#d13623" : black);
    c.restore();
  }
  stamp(c, 0, 14, `${name}   VU`, 11, black);
  circle(c, 0, 30, 7, black);
  c.restore();
}
function body() {
  const c = layer();
  const glaze = c.createLinearGradient(0, 0, 450, 650);
  glaze.addColorStop(0, "#476664");
  glaze.addColorStop(0.48, "#264b48");
  glaze.addColorStop(1, "#123634");
  strip(c, 0, 0, W, H, glaze, 14);
  platter(c);
  for (const x of [16, 664])
    for (const y of [16, 484]) {
      circle(c, x, y, 6, metal(c, x - 6, y - 6, 12, 12));
      strip(c, x - 3.5, y - 1, 7, 2, black);
    }
  meter(c, 278, "L");
  meter(c, 369, "R");
  const trim = metal(c, 465, 48, 110, 110);
  circle(c, px, py, 54, black);
  circle(c, px, py, 50, trim);
  circle(c, px, py, 43, "#222523");
  strip(c, 494, 169, 46, 14, black, 4);
  circle(c, 501, 176, 7, trim);
  stamp(c, 581, 452, "K O H A R U", 18, "#deb779");
  stamp(c, 580, 473, "33⅓   •   STEREO", 11);
  stamp(c, 619, 123, "KH–33", 16);
  return c.canvas;
}
function stylus(c, theta) {
  c.save();
  c.translate(px, py);
  c.rotate(theta);
  c.shadowColor = "#0008";
  c.shadowBlur = 10;
  c.shadowOffsetX = 8;
  c.shadowOffsetY = 8;
  strip(c, -15, -67, 30, 43, black, 4);
  const steelRod = metal(c, -7, 0, 14, 0);
  strip(c, -7, -57, 14, arm + 55, steelRod, 4);
  c.shadowColor = "transparent";
  for (let i = 0; i < 6; i++) strip(c, -16, -63 + 5 * i, 32, 3, metal(c, -16, 0, 32, 0));
  circle(c, 0, 0, 31, black);
  circle(c, 0, 0, 24, metal(c, -20, -20, 40, 40));
  circle(c, 0, 0, 17, "#363632");
  strip(c, -13, arm - 39, 26, 44, black, 4);
  strip(c, -21, arm - 25, 46, 4, steelRod);
  strip(c, -12, arm - 12, 24, 18, "#ed814d", 3);
  circle(c, 0, arm - 31, 3, steel);
  c.restore();
}
function needle(c, y, level) {
  c.save();
  c.translate(597, y + 30);
  c.rotate((level - 0.5) * 1.65);
  strip(c, -1, -59, 2, 55, "#be3c1d");
  c.restore();
}
function center(c, track, turn) {
  c.save();
  c.translate(cx, cy);
  c.rotate(turn);
  circle(c, 0, 0, 71, labels[track.id]);
  circle(c, 0, 0, 66, black, 1);
  stamp(c, 0, -38, "K O H A R U", 12, black);
  stamp(c, 0, 31, track.title, 13, black);
  stamp(c, 0, 48, `${track.bpm} BPM`, 10, black);
  stamp(c, -43, 4, "A", 16, black);
  circle(c, 0, 0, 11, black, 0.9);
  circle(c, 0, 0, 6, steel);
  c.restore();
}
// The listening surface doubles as a radial seek control. Preview silently;
// drop only on release so a sweep never starts a cascade of audio sources.
export function deck(container, seek) {
  const c = layer(),
    canvas = c.canvas,
    plate = body();
  container.append(canvas);
  canvas.setAttribute("aria-hidden", "true");
  let parked,
    drag,
    preview,
    playing = false;
  function cue(event) {
    const b = canvas.getBoundingClientRect();
    const x = ((event.clientX - b.left) * W) / b.width,
      y = ((event.clientY - b.top) * H) / b.height;
    const r = Math.hypot(x - cx, y - cy);
    return { progress: Math.min(0.999, Math.max(0, (203 - r) / 113)), inside: r >= 77 && r <= 220 };
  }
  canvas.onpointerdown = (e) => {
    if (!playing || e.button !== 0 || !e.isPrimary) return;
    const { progress, inside } = cue(e);
    if (!inside) return;
    canvas.setPointerCapture(e.pointerId);
    drag = e.pointerId;
    preview = progress;
  };
  canvas.onpointermove = (e) => {
    if (drag === e.pointerId) preview = cue(e).progress;
  };
  canvas.onpointerup = (e) => {
    if (drag !== e.pointerId) return;
    if (playing && canvas.getBoundingClientRect().width) seek(cue(e).progress);
    drag = preview = undefined;
  };
  canvas.onlostpointercapture = (e) => {
    if (drag === e.pointerId) drag = preview = undefined;
  };
  function meters(levels, active) {
    needle(c, 278, levels[0]);
    needle(c, 369, levels[1]);
    circle(c, 622, 79, 7, active ? "#ffb452" : "#142a2a");
  }
  return (track, state, reduced) => {
    playing = state.playing;
    if (!playing && parked === state.id) return state.progress;
    parked = playing ? null : state.id;
    if (!playing) preview = undefined;
    c.drawImage(plate, 0, 0, W, H);
    center(c, track, reduced ? 0 : (state.elapsed * tau) / 1.8);
    const pos = preview ?? state.progress;
    stylus(c, playing ? angle(pos) : 0.086);
    if (preview !== undefined) circle(c, cx, cy, radius(pos), "#ffd196", 2);
    meters(reduced ? [0, 0] : state.levels, playing);
    return pos;
  };
}
