import * as T from "./graphics.js";
import { Model, tint } from "./avatar-model.js";
const { sin, cos, abs, PI } = Math;
const smooth = (x) => T.MathUtils.smoothstep(x, 0, 1);

function paint(c, color, path, width = 0) {
  const shape = new Path2D(path);
  if (!width) {
    c.fillStyle = color;
    c.fill(shape);
    return;
  }
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke(shape);
}

function oval(c, color, x, y, w, h) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
  c.fill();
}

function wash(c, color, x, y, w, h) {
  const tint = c.createRadialGradient(x, y, 0, x, y, w);
  tint.addColorStop(0, color);
  tint.addColorStop(1, color.slice(0, 7) + "00");
  oval(c, tint, x, y, w, h);
}

const brows = [
  "M31 218 L94 197 Q115 199 132 214 L98 208 L36 230Z",
  "M31 216 Q83 184 129 216 Q82 199 33 225Z",
  "M35 209 Q42 215 85 203 Q108 196 133 210 Q106 207 84 215 Q44 228 35 209",
  "M30 218 Q74 176 101 193 L134 220 Q97 199 90 201 Q76 199 31 224",
];

function iris(c, style, side, ink) {
  const g = c.createLinearGradient(0, -19, 0, 28);
  g.addColorStop(0, ink);
  g.addColorStop(0.37, style.eye);
  g.addColorStop(0.65, style.eye);
  g.addColorStop(1, "#ffda94");
  c.save();
  if (style.features) c.scale(style.features.iris, 1);
  oval(c, ink, -4, -4, 27, 33);
  oval(c, g, -4, -2, 24, 29);
  if (style.features) {
    // Fine sunburst striations in the penumbra of the pupil.
    c.save();
    c.translate(-4, -4);
    c.scale(1, 1.16);
    for (let i = 0; i < 20; i++) {
      c.rotate(Math.PI / 10);
      paint(c, i % 2 ? "#fffdb055" : "#24144645", "M0 13L-1 18L0 23L1 18Z");
    }
    c.restore();
  }
  oval(c, ink, -4, -6, 13, 20);
  paint(c, "#ffe9acaa", "M-17 14 Q-5 25 10 15", 2.5);
  // Both catchlights face the same window, even on the mirrored eye.
  oval(c, "#fff", -4 + side * 13, -11, 7, 7);
  oval(c, "#fff8dc", -4 - side * 13, 10, 3.5, 3.5);
  if (style.features) {
    oval(c, "#fff", -4 + side * 6, -2, 1.65, 1.65);
    paint(c, "#ffebd1ae", "M-5 16L-3 14L-1 16L-3 18Z");
  }
  c.restore();
}

function cheek(c, style, side, angular) {
  wash(c, "#a34a5f42", 84, 269, 67, 54);
  wash(c, angular ? "#eb67543d" : "#eb62577a", 103, 324, 54, 50);
  if (Math.sin(style.phase) > 0.58) {
    for (const [x, y] of [
      [42, 319],
      [63, 327],
      [85, 318],
      [108, 326],
      [120, 314],
    ]) {
      oval(c, "#833d3b99", x + side * 4, y + side * 2, 2.4, 2.3);
    }
  } else paint(c, "#a343414d", "M91 318l-5 8 M101 318l-5 8 M111 318l-5 8", 2.5);
  if (style.features && style.features.curl > 0.74 && side === style.part) oval(c, "#6c3435b0", 119, 304, 3.3, 3.3);
}

function position(c, style, angular) {
  const f = style.features ?? { eyeSpan: 73, eyeWidth: 1, eyeTilt: 0 };
  c.translate(f.eyeSpan, 273);
  c.rotate(f.eyeTilt);
  c.scale(f.eyeWidth, (0.44 + style.eyeHeight * 0.68) * (angular ? 0.8 : 1));
}

// A second sheet of paint underneath the cut-out eyelids. Offsetting
// this one texture moves both irises together, without stretching the art.
function sight(style) {
  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 256;
  const c = canvas.getContext("2d");
  const white = c.createLinearGradient(0, 72, 0, 154);
  white.addColorStop(0, "#c39092");
  white.addColorStop(1, "#fffbf5");
  c.fillStyle = white;
  c.fillRect(0, 0, 768, 256);
  c.scale(2, 2);
  c.translate(192, 64 - 273);
  for (const side of [-1, 1]) {
    c.save();
    c.scale(side, 1);
    position(c, style, style.cut === 0 || style.cut === 5);
    iris(c, style, side, "#281b2c");
    c.restore();
  }
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return map;
}

function eye(c, style, closed, side) {
  const ink = "#281b2c";
  const angular = style.cut === 0 || style.cut === 5;
  const arched = style.eyeHeight > 0.87;
  const brow = style.features ? style.features.brow : Number(!angular);
  paint(c, style.brow, brows[brow]);
  cheek(c, style, side, angular);
  position(c, style, angular);
  if (closed) {
    paint(c, ink, "M-40 5 Q5 27 49 -2 L41 6 L48 5 Q7 36 -40 5");
    return;
  }
  paint(c, "#99485499", "M-29 -29 Q4 -49 34 -32", 2);
  const lid = arched
    ? "M-43 6 Q-22 -41 41 -20 Q42 30 -12 27 Q-35 25 -43 6"
    : "M-43 6 Q-19 -31 41 -22 Q38 29 -15 24 Q-32 21 -43 6";
  c.save();
  if (style.closeup) {
    c.globalCompositeOperation = "destination-out";
    paint(c, ink, lid);
  } else {
    const white = c.createLinearGradient(0, -20, 0, 12);
    white.addColorStop(0, "#d7b6b3");
    white.addColorStop(1, "#fffaf0");
    paint(c, white, lid);
    c.clip(new Path2D(lid));
    iris(c, style, side, ink);
  }
  c.restore();
  paint(c, ink, "M-44 7 Q-26 -36 27 -31 Q39 -30 50 -39 L43 -26 L54 -30 L41 -12 Q-12 -39 -44 7");
  paint(c, ink, "M9 24 Q25 22 30 14", 2.5);
  oval(c, "#fff5dc", 45, 32, 4, 2.4);
}

function portrait(style, closed) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = style.closeup ? 1024 : 512;
  const c = canvas.getContext("2d");
  if (style.closeup) c.scale(2, 2);
  c.fillStyle = style.skin;
  c.fillRect(0, 0, 512, 512);
  c.translate(256, 0);
  c.lineCap = "round";
  wash(c, "#fff0c728", 0, 290, 175, 180);
  for (const s of [-1, 1]) {
    c.save();
    c.scale(s, 1);
    eye(c, style, closed, s);
    c.restore();
  }
  wash(c, "#cf5a4f4a", 0, 332, 23, 22);
  paint(c, "#954f4899", "M-5 334l6 4 5 -3", 3);
  oval(c, "#fff2d1c2", 0, 323, 5, 3);
  if (style.features) {
    c.scale(style.features.lips, 1);
    c.translate(0, (style.features.lips - 1) * 12);
  }
  wash(c, "#c7515a42", 0, 382, 31, 15);
  if (style.smile > 391) {
    paint(c, "#732e38", "M-33 369 Q0 377 33 369 Q4 406 -33 369");
    paint(c, "#fff1dd", "M-27 372 Q0 378 27 372 Q0 388 -27 372");
  } else {
    const smile = `M-30 374 Q0 ${style.smile + 3} 28 371`;
    // A rose lower lip under the ink keeps the smile legible across complexions.
    paint(c, "#f0888070", `M-27 376 Q0 ${style.smile + 11} 26 373`, 7);
    paint(c, "#381524", smile, 5.5);
  }
  paint(c, "#fff0c9aa", "M-7 390q6 2 13 -1", 3);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return map;
}

// Cache the smile's UVs the first time a character emotes; no canvas
// uploads as the corners, cheeks and brows lift together in a close-up.
function expression(uv, grin, features) {
  const eyes = [];
  const lips = [];
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i),
      v = uv.getY(i);
    const x = u - 0.5;
    const distance = Math.abs(x);
    if (features) {
      const sx = distance * 512 - features.eyeSpan,
        sy = 512 * (1 - v) - 273;
      const lift = smooth((65 - abs(sx)) / 26) * smooth((36 - abs(sy + 65)) / 20);
      const squint = smooth((64 - abs(sx)) / 24) * smooth((45 - abs(sy)) / 17) * sy;
      if (lift || squint) eyes.push({ i, v, dy: (lift * 5 + squint * 0.12) / 512 });
    }
    const falloff = smooth((0.137 - distance) / 0.07) * smooth((0.104 - Math.abs(v - 0.26)) / 0.069);
    if (!falloff) continue;
    const lift = (grin ? 0.011 : 0.022) * Math.min(1, (distance / 0.073) ** 2);
    lips.push({ i, u, v, dx: x * 0.22 * falloff, dy: (lift - 0.002) * falloff });
  }
  return (weight) => {
    for (const { i, u, v, dx, dy } of lips) uv.setXY(i, u - weight * dx, v - weight * dy);
    for (const { i, v, dy } of eyes) uv.setY(i, v - weight * dy);
    uv.needsUpdate = true;
  };
}

// Corner cutting along the profile softens the jaw and cheekbones under
// raking light without changing the silhouette seen from the floor.
function contours(profile) {
  const rows = [profile[0]];
  for (let i = 1; i < profile.length; i++) {
    for (const t of [0.25, 0.75]) rows.push(profile[i - 1].map((v, k) => v + (profile[i][k] - v) * t));
  }
  rows.push(profile.at(-1));
  return rows;
}

// The eye strip follows the curve of the cheek, just behind the lids.
// Its ink moves independently of the skin, even at a three-quarter angle.
function gaze(skin, style) {
  const foil = new Model();
  const map = sight(style);
  foil.surface(48, 4, (a, t) => {
    a *= 0.36;
    const y = 0.056 * t - 0.037;
    return [
      0.111 * sin(a),
      y,
      0.05 * y - 0.115 * cos(a),
      "#ffffff",
      0.5 + ((a / 3.6) * 512) / 384,
      0.5 + (17 + (y * 512) / 0.3) / 128,
    ];
  });
  const eyes = foil.mesh(skin, map);
  eyes.castShadow = false;
  eyes.material.emissive.setRGB(0.19, 0.19, 0.18);
  eyes.material.emissiveMap = map;
  skin.material.alphaTest = 0.5;
  skin.material.alphaToCoverage = true;
  return (t, { gazeX = 0, gazeY = 0, eyesOpen }, closed) => {
    eyes.visible = !closed;
    // Short fixations rather than continuous drifting; still mode opts out.
    const glance = eyesOpen ? 0 : smooth((sin(t * style.tempo * 1.67) - 0.84) * 10);
    map.offset.set((9 * gazeX + style.part * 3 * glance) / 384, (5.5 * gazeY + glance) / 128);
  };
}

function faceModel(style) {
  const face = new Model();
  const jaw = [
    [-0.14, 0, 0, -0.069],
    [-0.136, 0.029, 0.045, -0.046],
    [-0.127, 0.052, 0.067, -0.034],
    [-0.111, 0.075, 0.087, -0.024],
    [-0.084, 0.096, 0.101, -0.015],
    [-0.062, 0.108, 0.109, -0.009],
    [-0.048, 0.112, 0.113, -0.006],
    [-0.036, 0.114, 0.116, -0.003],
    [-0.022, 0.115, 0.119, 0],
    [0.014, 0.116, 0.12, 0.001],
    [0.058, 0.114, 0.116, 0.007],
    [0.101, 0.088, 0.093, 0.014],
    [0.136, 0.006, 0.01, 0.016],
  ];
  const chin = (style.eyeHeight - 0.9) * 0.44 + (style.features?.cheek ?? 0);
  const rows = style.closeup ? contours(contours(jaw)) : jaw;
  face.surface(style.closeup ? 120 : 48, rows.length - 1, (a, t, j) => {
    if (style.closeup) a *= 0.5 + 0.5 * (a / PI) ** 4;
    const [y, w, d, z] = rows[j];
    const nose = Math.exp(-((a * 5.7) ** 2) - ((y + 0.05) * 48) ** 2) * 0.01;
    return [
      w * sin(a) * (1 + chin * smooth((-y - 0.045) / 0.08)),
      y,
      z - d * cos(a) - nose,
      tint("#ffffff", style.features ? 1 - 0.18 * smooth((y - 0.01) / 0.07) : y > 0.03 ? 0.85 : 1),
      0.5 + a / 3.6,
      0.5 + y / 0.3,
    ];
  });
  return face;
}
export function face(scalp, style) {
  const model = faceModel(style);
  const open = portrait(style, false);
  const closed = portrait(style, true);
  const skin = model.mesh(scalp, open);
  // A little reflected light keeps the painted features legible at dusk.
  skin.material.emissive.setRGB(0.13, 0.11, 0.1);
  skin.material.emissiveMap = open;
  skin.material.addEventListener("dispose", () => {
    if (skin.material.map !== open) open.dispose();
    if (skin.material.map !== closed) closed.dispose();
  });
  const look = style.closeup ? gaze(skin, style) : null;
  let smile,
    previous = 0;
  return (value, weight, pose, t) => {
    // Attention eases asymptotically. Ignore sub-pixel movement once settled.
    weight = Math.round(weight * 64) / 64;
    if (previous !== weight) {
      smile ??= expression(skin.geometry.attributes.uv, style.smile > 391, style.closeup && style.features);
      smile(weight);
      previous = weight;
    }
    look?.(t, pose, value);
    skin.material.map = skin.material.emissiveMap = value ? closed : open;
  };
}
