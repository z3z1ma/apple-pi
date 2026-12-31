import { oval, paint, patch, profile, skin, spindle, tau } from "./dive-skin.js";

// Dorsal and ventral maps share an atlas. Both use projected x,z rather
// than the stretching wing coordinates, so the shoulder marks stay crisp.
function markings(c, random) {
  const sea = c.createLinearGradient(0, 0, 0, 512);
  sea.addColorStop(0, "#11233a");
  sea.addColorStop(0.37, "#295176");
  sea.addColorStop(0.7, "#19364e");
  sea.addColorStop(1, "#080f21");
  c.fillStyle = sea;
  c.fillRect(0, 0, 1024, 512);
  c.fillStyle = "#fffdee";
  c.fillRect(0, 512, 1024, 512);
  c.translate(512, 0);
  for (const side of [-1, 1]) {
    c.save();
    c.scale(side, 1);
    c.fillStyle = "#10233c";
    c.fill(new Path2D("M24 28 Q57 133 246 161 Q112 153 75 266 Q84 136 18 131Z"));
    c.fillStyle = "#c4e0da";
    c.fill(
      new Path2D("M52 79 Q107 118 174 136 Q116 132 94 173 Q86 133 52 79 M97 174 Q118 142 190 144 Q117 146 102 189Z"),
    );
    c.fillStyle = "#88b9c9";
    c.fill(new Path2D("M131 110 Q273 157 523 312 L518 266 Q222 92 131 110"));
    c.fillStyle = "#43688c";
    c.fill(new Path2D("M62 406 Q218 288 513 347 L511 385 Q244 306 62 406"));
    c.lineCap = "round";
    for (let j = 0; j < 15; j++) {
      const x = 80 + j * 20;
      c.lineWidth = 3;
      c.strokeStyle = "#83cfe119";
      c.stroke(new Path2D(`M${x} ${143 + j * 8}q-45 90 -13 189`));
    }
    c.translate(0, 512);
    c.fillStyle = "#314664";
    c.fill(
      new Path2D("M36 399 Q106 297 330 314 Q436 324 483 295 L510 400 L6 458Z M108 90 Q291 179 490 293 L512 0 L108 0Z"),
    );
    for (let j = 0; j < 5; j++) {
      const x = 32 + j * 3,
        y = 93 + j * 23;
      c.lineWidth = 15;
      c.strokeStyle = "#a4b7ba";
      c.stroke(new Path2D(`M${x} ${y} q35 4 60 -14`));
      c.lineWidth = 7;
      c.strokeStyle = "#203443";
      c.stroke(new Path2D(`M${x} ${y - 3} q35 4 60 -14`));
    }
    c.restore();
  }
  for (let i = 0; i < 2000; i++) {
    const a = tau * random(),
      r = Math.sqrt(random()),
      large = i < 42;
    const x = large ? 98 * r * Math.cos(a) : random() * 970 - 485,
      y = large ? 770 + 64 * r * Math.sin(a) : random() * 425;
    c.fillStyle = large ? "#1c3045" : "#f2f9e71e";
    c.beginPath();
    c.arc(x, y, 0.4 + random() * (large ? 8 : 2.2), 0, tau);
    c.fill();
  }
}
// Sweep the leading and trailing edges separately. The delayed upstroke at
// the very tips and the softer wake along the rear edge travel outwards.
const ribs = [
  [-1, 1.06, 0.23],
  [-0.98, 0.88, 0.21],
  [-0.87, 0.55, 0.14],
  [-0.65, 0.39, 0.102],
  [-0.5, 0.32, 0.077],
  [-0.33, 0.29, 0.058],
  [-0.13, 0.29, 0.04],
  [0.1, 0.33, 0.026],
  [0.38, 0.38, 0],
];
function beat(span, q, phase) {
  const f = Math.max(0, (span - 0.16) / 0.84),
    angle = phase - f * 1.16 - (0.5 + (q - 0.5) * (1 - f ** 4)) * 0.77;
  return (0.9 * Math.sin(angle) + 0.12) * f ** 1.42 - 0.045 * Math.sin(phase + 1.1) * f;
}
function wing(top) {
  return patch(56, 16, (u, v, phase) => {
    const span = Math.abs(2 * u - 1),
      angle = Math.PI * (top ? v : -v),
      q = (1 - Math.cos(angle)) / 2;
    const [fore, aft, h] = profile(ribs, span),
      z = fore + q * (aft - fore),
      x = (u - 0.5) * 4.65;
    const y = h * Math.sin(angle) * (1.25 - 0.68 * q) + beat(span, q, phase);
    const sweep = x * (1 - 0.12 * y * y);
    return [sweep, y, z, 0xffffff, 0.5 + x / 5, (z + 1.2) / 4.8 + (top ? 0 : 0.5)];
  });
}
function lobe(s) {
  const tube = spindle(
    [
      [-0.77, 0.31 * s, -0.03, 0.127, 0.11],
      [-0.92, 0.34 * s, -0.06, 0.125, 0.116],
      [-1.07, 0.37 * s, -0.09, 0.103, 0.11],
      [-1.24, 0.34 * s, -0.1, 0.078, 0.095],
      [-1.36, 0.3 * s, -0.08, 0.055, 0.07],
      [-1.42, 0.29 * s, -0.04, 0, 0],
    ],
    0x254361,
    14,
  );
  return patch(tube.cols, tube.rows, (u, v) => {
    const [x, y, z] = tube.point(u, v);
    return [x, y, z, x * s < 0.31 || y < -0.14 ? 0xe6ebe0 : 0x233e59];
  });
}
function head() {
  const parts = [
    oval(0, -0.012, -0.942, 0.35, 0.09, 0.086, 0xe7ecdb),
    oval(0, -0.015, -0.973, 0.31, 0.067, 0.071, 0x0a1525),
  ];
  for (const s of [-1, 1])
    parts.push(
      lobe(s),
      oval(0.435 * s, 0.036, -0.788, 0.11, 0.082, 0.119, 0x132742),
      oval(0.5 * s, 0.044, -0.824, 0.062, 0.058, 0.069, 0x84b7be),
      oval(0.519 * s, 0.045, -0.84, 0.051, 0.051, 0.06, 0x07162a),
      oval(0.555 * s, 0.068, -0.857, 0.014, 0.014, 0.014, 0xfffddb),
      oval(0.413 * s, 0.119, -0.642, 0.043, 0.011, 0.073, 0x132334),
    );
  return parts;
}
function tail() {
  return patch(10, 28, (u, v, phase) => {
    const r = 0.015 * Math.min(1, 12 * (1 - v)) + 0.06 * (1 - v) ** 5;
    return [
      v * v * 0.27 * Math.sin(phase - v * 3) + Math.sin(tau * u) * r,
      0.04 - v * 0.19 + v * v * 0.17 * Math.cos(phase - v * 3) - Math.cos(tau * u) * r,
      0.83 + v * 1.79,
      0x142744,
    ];
  });
}
export function manta(root) {
  const fin = spindle(
    [
      [0.4, 0, 0.08, 0, 0],
      [0.63, 0, 0.149, 0.061, 0.097],
      [0.81, 0, 0.191, 0.052, 0.13],
      [0.99, 0, 0.265, 0.021, 0.1],
      [1.05, 0, 0.362, 0, 0],
    ],
    0x1e344f,
    14,
  );
  skin(root, [...head(), fin]);
  const flap = skin(root, [wing(true), wing(false)], paint(1024, 1024, markings), 8);
  const trail = skin(root, [tail()], null, 8);
  return (phase) => {
    flap(phase);
    trail(phase * 0.6);
  };
}

export function rayBounds(ball, phase) {
  ball(0, 0, -0.67, 0.85);
  ball(0, 0, 0.37, 0.81);
  for (const s of [-1, 1])
    for (let i = 0; i < 4; i++) {
      const a = 0.36 + 0.185 * i,
        y = beat(a, 0.5, phase);
      ball(s * a * 2.325 * (1 - 0.12 * y * y), y, -0.12 + i * 0.13, 0.76 - 0.084 * i);
    }
  for (let i = 0; i <= 4; i++) {
    const v = i / 4,
      a = phase * 0.6 - v * 3;
    ball(v * v * 0.27 * Math.sin(a), 0.04 - v * 0.19 + v * v * 0.17 * Math.cos(a), 0.83 + v * 1.79, 0.29);
  }
}
