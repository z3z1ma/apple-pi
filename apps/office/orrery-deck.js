// Front elevation, 200 units high. The reel flanges turn under a fixed studio light.
const turn = 2 * Math.PI;
const blue = "#0b1a29",
  black = "#040d17",
  ivory = "#fff1cc",
  red = "#e44829";
const steel = [
  "#959e9b",
  "#d3d6c9",
  "#fffbe7",
  "#dbd8be",
  "#829597",
  "#ede3c9",
  "#fffae8",
  "#a7b3a8",
  "#fff9e2",
  "#dedfc9",
  "#959e9b",
];
const gold = ["#a76031", "#ffde86", "#f3b44b", "#81411d", "#dd9d41", "#fff1ab", "#a76031"];

function tint(gradient, colors) {
  colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
  return gradient;
}
function wash(c, y, h, ...colors) {
  return tint(c.createLinearGradient(0, y, 0, y + h), colors);
}
function metal(c, colors, angle = 0) {
  return tint(c.createConicGradient(-angle - 0.2, 0, 0), colors);
}
function disk(c, x, y, r, fill) {
  c.beginPath();
  c.arc(x, y, r, 0, turn);
  c.fillStyle = fill;
  c.fill();
}
function rect(c, x, y, w, h, fill, r = 0) {
  c.fillStyle = fill;
  if (!r) return c.fillRect(x, y, w, h);
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fill();
}
function stroke(c, color, width) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke();
}
function screw(c, x, y, angle) {
  disk(c, x, y + 1, 5, "#ffffff32");
  disk(c, x, y, 5, black);
  disk(c, x, y, 3.8, wash(c, y - 4, 8, ivory, "#738282"));
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  rect(c, -3, -0.8, 6, 1.6, blue);
  c.restore();
}
function chassis(c, w, pitch) {
  rect(c, -w / 2, 0, w, 200, wash(c, 0, 200, black, "#29475a", "#20394c", "#152d40", blue));
  const edge = w / 2 - 13,
    vent = edge - pitch - 81;
  for (const side of [-1, 1]) {
    screw(c, side * edge, 13, side * 0.63);
    screw(c, side * edge, 187, -side * 0.31);
    if (vent > 7) {
      for (let i = 0; i < 7; i++) {
        const x = side * (edge - vent / 2) - vent / 2,
          y = 56 + i * 9;
        rect(c, x, y + 1.5, vent, 5, "#ffffff2b", 2.5);
        rect(c, x, y, vent, 5, blue, 2.5);
      }
    }
  }
}

// Cut three broad, rounded windows and the smaller tooling holes out of one stamping.
function flange(c) {
  c.beginPath();
  c.arc(0, 0, 75, 0, turn);
  for (let i = 0; i < 3; i++) {
    c.moveTo(28, -10);
    c.bezierCurveTo(27, -14, 40, -31, 46, -34);
    c.quadraticCurveTo(52, -37, 55, -30);
    c.arc(0, 0, 63, -0.5, 0.5);
    c.quadraticCurveTo(52, 37, 46, 34);
    c.bezierCurveTo(40, 31, 27, 14, 28, 10);
    c.quadraticCurveTo(31, 0, 28, -10);
    c.closePath();
    c.moveTo(31, 44);
    c.arc(25.5, 44, 5.5, 0, turn);
    c.rotate(turn / 3);
  }
}
function turntable(c, x) {
  c.save();
  c.translate(x, 84);
  disk(c, 0, 4, 78, "#02091594");
  disk(c, 0, 1, 76, black);
  disk(c, 0, 0, 71, wash(c, -71, 142, "#050d14", "#435564"));
  c.restore();
}
function reel(c, x, radius, angle) {
  c.save();
  c.translate(x, 84);
  disk(c, 0, 0, radius + 1, "#feae5e");
  disk(c, 0, 0, radius, wash(c, -65, 130, "#230f0d", "#733d26", "#2a1616"));
  c.beginPath();
  for (let r = radius - 3; r > 27; r -= 3) {
    c.moveTo(r, 0);
    c.arc(0, 0, r, 0, turn);
  }
  stroke(c, "#1a0c0ca6", 1.2);
  c.save();
  c.translate(0, 2);
  c.rotate(angle);
  flange(c);
  c.fillStyle = "#626660";
  c.fill("evenodd");
  c.restore();
  c.rotate(angle);
  flange(c);
  c.fillStyle = metal(c, steel, angle);
  c.fill("evenodd");
  stroke(c, ivory, 1.1);
  c.beginPath();
  c.arc(0, 0, 71, 0, turn);
  stroke(c, "#48524f99", 1);
  c.beginPath();
  for (let i = 0; i < 60; i++) {
    c.moveTo(70, 0);
    c.lineTo(i % 5 ? 68 : 66, 0);
    c.rotate(turn / 60);
  }
  stroke(c, "#41525da6", 0.9);
  for (let i = 0; i < 3; i++) {
    c.rotate(turn / 3);
    c.beginPath();
    c.arc(0, 0, 68, 0.78, 1.31);
    stroke(c, i === 0 ? red : "#677370", 4);
    disk(c, 18, 31, 2.4, "#404f55");
    disk(c, 18, 30.5, 1.6, ivory);
  }
  disk(c, 0, 0, 24, ivory);
  disk(c, 0, 0, 22, blue);
  disk(c, 0, 0, 18, metal(c, gold, angle));
  disk(c, 0, 0, 13, black);
  for (let i = 0; i < 3; i++) {
    rect(c, -2, -16, 4, 7, black, 1);
    c.rotate(turn / 3);
  }
  disk(c, 0, 0, 8, metal(c, steel, angle));
  rect(c, -4, -1.3, 8, 2.6, blue, 1);
  c.restore();
}

function tape(c, pitch, side, radius, distance) {
  c.save();
  c.scale(side, 1);
  c.translate(pitch + 55, 172);
  // External tangent between a changing tape pack and the guide roller.
  const a = Math.asin((radius - 10) / Math.hypot(55, 88)) - Math.atan2(55, 88);
  c.beginPath();
  c.moveTo(-55 + radius * Math.cos(a), -88 + radius * Math.sin(a));
  c.arc(0, 0, 10, a, Math.PI / 2);
  c.lineTo(-pitch - 55, 10);
  stroke(c, black, 7);
  stroke(c, "#a55027", 4);
  stroke(c, "#ffbd69", 1.5);
  c.setLineDash([5, 43]);
  // Register splice marks to the centre head, even as the tangent moves.
  const tangent = Math.sqrt(55 ** 2 + 88 ** 2 - (radius - 10) ** 2);
  const toHead = tangent + 10 * (Math.PI / 2 - a) + pitch + 55;
  c.lineDashOffset = 2.5 + side * distance - toHead;
  stroke(c, ivory, 3);
  disk(c, 0, 0, 10, blue);
  disk(c, 0, 0, 8, metal(c, steel));
  screw(c, 0, 0, (-side * distance) / 10);
  c.restore();
}

function gear(c, x, y, teeth, angle) {
  const r = teeth * 1.2,
    step = turn / teeth;
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  c.beginPath();
  const tooth = [
    [-0.36, -2],
    [-0.14, 2],
    [0.14, 2],
    [0.36, -2],
  ];
  for (let i = 0; i < teeth; i++) {
    for (const [t, d] of tooth) {
      const a = (i + t) * step;
      c.lineTo((r + d) * Math.cos(a), (r + d) * Math.sin(a));
    }
  }
  c.closePath();
  stroke(c, black, 2);
  c.fillStyle = metal(c, gold, angle);
  c.fill();
  disk(c, 0, 0, r - 4, "#693311");
  disk(c, 0, 0, r - 5, metal(c, gold, angle + 1));
  for (let i = 0; i < 6; i++) {
    disk(c, 0, r * 0.56, r * 0.14, blue);
    c.rotate(turn / 6);
  }
  screw(c, 0, 0, 0);
  c.restore();
}

function transmission(c, pitch, distance) {
  // Brass flight insignia stamped into the shoulders of the gear case.
  const scale = Math.min(1, (pitch - 79) / 35);
  rect(c, -9, 125, 18, 42, black, 4);
  rect(c, -6, 125, 12, 42, wash(c, 125, 36, "#749097", blue, "#b0b2a1"), 3);
  c.save();
  c.translate(0, 108);
  c.scale(scale, scale);
  const wing = Math.min(52, (pitch - 80) / scale - 32);
  if (wing > 8) {
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const w = wing * (1 - i * 0.24);
        rect(c, side * (32 + w / 2) - w / 2, i * 6 - 22, w, 3, "#deb773", 1);
      }
    }
  }

  disk(c, 0, -12, 29, "#506874");
  disk(c, 0, 24, 22, "#506874");
  disk(c, 0, -13, 28, black);
  disk(c, 0, 23, 21, black);
  gear(c, 0, -12, 18, distance / 21.6);
  gear(c, 0, 24, 12, -distance / 14.4);
  c.restore();
}

function instrument(c, width, fraction, playing) {
  const x = width / 2,
    span = x - 10;
  rect(c, -x, 17, width, 42, "#ffffff36", 9);
  rect(c, -x, 15, width, 42, black, 9);
  rect(c, -x + 3, 18, width - 6, 36, wash(c, 18, 36, "#183438", "#0e292b"), 7);
  const ticks = width < 90 ? 10 : 20;
  for (let i = 0; i <= ticks; i++) rect(c, -span + (i * span * 2) / ticks - 0.5, 26, 1, i % 5 === 0 ? 9 : 4, "#7cd6b6");
  rect(c, -span, 39, span * 2, 4, "#44786f");
  rect(c, -span, 39, span * 2 * fraction, 4, "#7af4c7");
  const pos = span * (fraction * 2 - 1);
  rect(c, pos - 2, 31, 4, 17, "#e1fff0", 1);
  if (playing) {
    const glow = c.createRadialGradient(pos, 40, 0, pos, 40, 17);
    disk(c, pos, 40, 17, tint(glow, ["#abffe4b3", "#71ffde00"]));
  }
}
function heads(c, playing) {
  rect(c, -55, 161, 110, 20, black, 5);
  rect(c, -52, 163, 104, 17, wash(c, 163, 17, "#819594", "#374855", blue), 4);
  for (const s of [-1, 1]) {
    screw(c, s * 44, 171, s * 1.2);
    rect(c, s * 26 - 8, 164, 16, 17, wash(c, 164, 17, "#fff9df", "#7b857f", ivory), 3);
    rect(c, s * 26 - 1, 165, 2, 16, blue);
  }
  rect(c, -14, 158, 28, 24, wash(c, 158, 24, "#ffbc79", red, "#aa2414"), 4);
  rect(c, -8, 164, 16, 6, blue, 2);
  rect(c, -6, 165, 12, 3, playing ? "#98ffcd" : "#955d3c", 1);
  rect(c, -2, 174, 4, 8, ivory);
  rect(c, -34, 185, 68, 8, wash(c, 185, 8, "#d8c9ae", "#4c595c"), 3);
}

const core = 26,
  full = 68;
function pack(f) {
  return Math.sqrt(core ** 2 + (full ** 2 - core ** 2) * f);
}
export function paintDeck(canvas, fraction, playing) {
  const { clientWidth: width, clientHeight: height } = canvas;
  if (!width || !height) return;
  const dpr = window.devicePixelRatio || 1;
  const pw = Math.round(width * dpr),
    ph = Math.round(height * dpr);
  if (canvas.width !== pw) canvas.width = pw;
  if (canvas.height !== ph) canvas.height = ph;
  const c = canvas.getContext("2d"),
    w = (200 * pw) / ph,
    pitch = w * 0.22 + 15;
  c.setTransform(ph / 200, 0, 0, ph / 200, pw / 2, 0);
  chassis(c, w, pitch);
  // Constant linear speed: pack area varies linearly, revolutions with radius.
  const f = Math.max(0, Math.min(1, fraction));
  const radians = (turn * 6) / (full - core),
    distance = (f * radians * (full ** 2 - core ** 2)) / 2;
  for (const side of [-1, 1]) {
    const r = pack(side < 0 ? 1 - f : f);
    turntable(c, side * pitch);
    tape(c, pitch, side, r, distance);
    reel(c, side * pitch, r, side * (0.32 - radians * (r - core)));
  }
  instrument(c, Math.min(126, 2 * pitch - 152), f, playing);
  transmission(c, pitch, distance);
  heads(c, playing);
}
