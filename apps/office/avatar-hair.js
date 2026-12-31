import { Model, tint } from "./avatar-model.js";
import { face } from "./avatar-face.js";

const { sin, cos, abs, PI } = Math;
const gold = "#ffbc57";
function smooth(x) {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}

// Indexed by wardrobe cut: quiff, bob, chignon, waves, ponytail, tousled crop.
// Model all six on the same sweep from a turned-under hem to a parting.
const cuts = [
  { locks: 18, volume: 0.001, length: 0.074, sweep: 0.53, bangs: 0.073, tip: 0.009, fringe: 7 },
  { locks: 20, volume: 0.008, length: 0.115, sweep: -0.09, bangs: 0.039, tip: 0.008, fringe: 3 },
  { locks: 16, volume: -0.007, length: 0.084, sweep: 0.23, bangs: 0.083, tip: 0.004, fringe: 2 },
  { locks: 16, volume: 0.006, length: 0.15, sweep: 0.29, bangs: 0.051, tip: 0.018, fringe: 4 },
  { locks: 18, volume: -0.005, length: 0.073, sweep: -0.28, bangs: 0.078, tip: 0.005, fringe: 3 },
  { locks: 20, volume: 0.006, length: 0.082, sweep: -0.39, bangs: 0.052, tip: 0.028, fringe: 8 },
];
function crown(m, { hair, cut, part, accessory }) {
  const { locks, volume, length, sweep, bangs, tip } = cuts[cut];
  const tucked = cut === 2 || cut === 4 || cut === 0;
  const nape = cut === 3 ? 0.031 : cut === 1 ? 0.013 : 0;
  const brow = accessory === 2 ? 0.041 : 0.02;
  m.surface(locks * 6, 20, (a, t, j) => {
    if (!j) return [0, -0.04, 0, tint(hair, 0.35)];
    const angle = a * part;
    const front = 1 - smooth((abs(angle) - 0.72) / 0.61);
    const side = sin(angle) ** 4;
    const ridge = (1 + cos(angle * locks)) / 2;
    const wave = sin(angle * 7 + 2) * cos(angle * 4);
    const fall = cut === 3 ? 0.032 * sin(angle * 4) : cut === 5 ? wave * 0.029 : wave * 0.007;
    const hairline = Math.max(bangs + fall, brow);
    const ear = tucked ? side * 0.076 : 0;
    const scallop = tip * (1 - ridge ** 3);
    const hem = -length + ear + wave * 0.007 + nape * smooth((abs(angle) - 1.01) / 0.93);
    const end = front * hairline + (1 - front) * hem + scallop;
    const up = Math.max(0, (j - 3) / 17);
    const roll = Math.max(0, (3 - j) / 2);
    const down = 1 - up;
    const y = 0.177 - (0.177 - end) * down ** 1.83;
    const dome = Math.sqrt(Math.max(0, 1 - (Math.max(0, y - 0.012) / 0.165) ** 2));
    const low = smooth(-y / length);
    const curl = cut === 1 ? -0.022 * low ** 3 : cut === 3 ? 0.018 * Math.sqrt(low) * sin(4 * angle + 6 * low) : 0;
    const band = accessory === 1 ? smooth(abs(cos(a)) * 5) : 1;
    const r =
      dome *
      (0.137 + volume + (0.004 * wave + 0.007 * ridge) * band + curl - 0.039 * roll - (tucked ? 0.032 * low : 0));
    const theta = a + part * (sweep * sin(up * PI) + (cut === 3 ? 0.16 * sin(5 * low) : 0));
    const glint = Math.exp(-(((y - 0.093 - wave * 0.005) * 67) ** 2));
    const shade = (0.7 + 0.28 * ridge + 0.14 * wave + glint * (0.19 + 0.66 * ridge) + 0.22 * up) * (1 - 0.58 * roll);
    return [
      sin(theta) * r + part * up ** 2 * 0.023,
      y + roll * (0.014 + nape),
      0.012 - cos(theta) * (r + 0.012 * dome),
      tint(hair, shade),
    ];
  });
}

function filament(m, hair, points, bend) {
  // A split end curls away from the parent lock. Its narrower companion
  // catches a ribbon of light at the point where the lock turns over.
  const split = points.map(([x, y, z], i) => [
    x - bend * (0.34 - 0.26 * sin((i * PI) / 4)),
    y - (i === 4 ? 0.004 : 0),
    z - 0.014 * sin(i * 0.65),
  ]);
  m.stroke(
    tint(hair, 1.32),
    split,
    (t) => 0.0037 * sin(PI * t) ** 0.6,
    (t) => 0.004 * sin(PI * t),
  );
  const glint = points.map(([x, y, z], i) => [x + bend * 0.18, y, z - 0.018 * sin((i * PI) / 4)]);
  m.stroke(tint(hair, 2.3), glint, (t) => 0.0014 * sin(PI * t), 0.0008);
}

function fringe(m, { hair, part, cut, accessory, features, closeup }) {
  const count = cuts[cut].fringe;
  const { curl: turn, lock } = features ?? { curl: 0.5, lock: 0.5 };
  const curl = turn - 0.5,
    sweep = lock - 0.5;
  for (let i = 0; i < count; i++) {
    const f = i / (count - 1);
    const x = part * (f - 0.5) * (cut === 0 || cut === 5 ? 0.17 : 0.133);
    const z = -0.146 + 3.6 * x * x;
    const lift = (cut === 0 ? 0.036 * sin(PI * f) : -0.012) + 0.018 * curl;
    const height = [0.061 + 0.019 * cos(f * 5), 0.028, 0.048, 0.016, 0.04, 0.027][cut];
    const end = Math.max(accessory === 2 ? 0.036 : 0.004, height + 0.023 * sin(i * 3.7 + sweep * 2));
    const bend = [part, part, Math.sign(x), Math.sign(x), part, -part][cut] * (0.032 + 0.027 * sweep);
    const points = [
      [x * 0.48 - bend, 0.116, -0.033],
      [x * 0.69 - bend, 0.137 + lift, z + 0.078],
      [x * 0.88 - bend * 0.48, 0.111 + lift, z + 0.032],
      [x + curl * 0.014, 0.079 + lift * 0.4, z + 0.007],
      [x + bend, end, z + 0.011],
    ];
    if (closeup && i % 2 === 0) filament(m, hair, points, bend);
    m.stroke(
      tint(hair, 1 + 0.17 * sin(i * 5)),
      points,
      (t) => 0.028 * Math.sin(PI * t) ** 0.62,
      (t) => 0.017 * Math.sin(PI * t) ** 0.64,
    );
  }
}

function temple(m, { hair, cut, features, closeup }) {
  if (cut === 0 || cut === 5) return;
  for (const s of [-1, 1]) {
    const wave = features ? (features.curl - 0.5) * 0.023 : 0;
    const length = [0, 0.116, 0.084, 0.139, 0.105][cut] + wave;
    if (closeup && cut === 3) {
      m.stroke(
        tint(hair, 1.36),
        [
          [s * 0.114, 0.072, -0.074],
          [s * 0.124, 0.016, -0.087],
          [s * 0.108, -0.052, -0.09],
          [s * (0.108 + wave), -length * 0.83, -0.085],
          [s * (0.116 + wave * 1.6), -length * 1.09, -0.078],
        ],
        (t) => 0.005 * sin(t * PI) ** 0.8,
        (t) => 0.005 * sin(t * PI),
      );
    }
    m.stroke(
      hair,
      [
        [s * 0.065, 0.118, -0.068],
        [s * 0.114, 0.058, -0.085],
        [s * 0.116, -0.019, -0.08],
        [s * (cut === 3 ? 0.105 : 0.118), -length * 0.74, -0.068],
        [s * ((cut === 3 ? 0.144 : 0.101) + wave), -length, -0.08],
      ],
      (t) => (cut === 2 || cut === 4 ? 0.011 : 0.023) * (1 - t ** 4),
      (t) => 0.014 * (1 - t ** 3),
    );
  }
}

function tie(m, { cut, hair, accent, part }) {
  if (cut === 2) {
    for (let i = 0; i < 7; i++) {
      const a = (i * PI * 2) / 7;
      m.ball(
        tint(hair, 1 + 0.16 * sin(a)),
        0.039 * sin(a) + 0.019 * part,
        0.146 + 0.031 * cos(a),
        0.117,
        0.046,
        0.055,
        0.067,
      );
    }
    m.stroke(
      gold,
      [
        [-0.093 + 0.019 * part, 0.166, 0.13],
        [0.093 + 0.019 * part, 0.124, 0.154],
      ],
      0.004,
    );
    m.ball(accent, 0.093 + 0.019 * part, 0.124, 0.154, 0.012, 0.012, 0.012);
  }
  if (cut === 4) {
    // Keep the tail high and off the collar even when the head turns.
    for (let i = -3; i <= 3; i++) {
      const x = i * 0.016;
      m.stroke(
        tint(hair, 1 + 0.13 * sin(5 * i)),
        [
          [0, 0.086, 0.106],
          [x * 0.58, 0.158, 0.156],
          [x + part * 0.038, 0.154, 0.203],
          [x * 1.2 + part * 0.065, 0.064, 0.229],
          [x * 0.74 + part * 0.066, -0.052, 0.219],
          [x * 1.22 + part * 0.116, -0.095 + 0.02 * sin(i), 0.247],
        ],
        (t) => 0.033 * (1 - t ** 5),
        (t) => 0.026 * (1 - t ** 6),
        [1, 0, 0],
      );
    }
    m.ball(accent, 0, 0.138, 0.14, 0.06, 0.051, 0.042);
    for (const s of [-1, 1]) {
      m.stroke(
        accent,
        [
          [0, 0.145, 0.14],
          [s * 0.048, 0.181, 0.13],
          [s * 0.078, 0.196, 0.118],
          [s * 0.059, 0.154, 0.126],
          [0, 0.145, 0.14],
        ],
        0.013,
        0.011,
      );
    }
    m.ball(gold, 0, 0.18, 0.121, 0.015, 0.017, 0.018);
  }
}

// A folded silk camellia set on the temple, facing out at 45 degrees.
function camellia(m, { accent, cut }) {
  const radius = 0.145 + cuts[cut].volume;
  const p = (x, y, d) => [(radius + x + d) * Math.SQRT1_2, 0.067 + y, (-radius + x - d) * Math.SQRT1_2];
  m.ball(gold, ...p(0, 0, -0.014), 0.038, 0.042, 0.035);
  for (const side of [-1, 1]) {
    m.stroke(
      "#46927a",
      [p(0, 0, 0), p(0.024, side * 0.038, -0.003), p(0.025, side * 0.067, -0.01)],
      (t) => 0.015 * sin(t * PI),
      0.005,
      [1, 0, -1],
    );
    m.stroke(gold, [p(0, 0, 0), p(0.024, side * 0.038, 0.003), p(0.025, side * 0.067, -0.006)], 0.0015);
  }
  for (let i = 0; i < 8; i++) {
    const a = (PI * i) / 4;
    m.stroke(
      tint(accent, 1 + 0.22 * sin(a)),
      [
        p(0, 0, 0.013),
        p(0.034 * cos(a), 0.034 * sin(a), 0.011),
        p(0.042 * cos(a + 0.34), 0.042 * sin(a + 0.34), 0.024),
        p(0.022 * cos(a + 0.5), 0.022 * sin(a + 0.5), 0.025),
      ],
      (t) => 0.017 * sin(t * PI),
      0.007,
      [1, 0, -1],
    );
  }
  for (let i = 0; i < 5; i++) {
    const a = PI * i * 0.4;
    m.ball("#fff1cd", ...p(0.014 * cos(a), 0.014 * sin(a), 0.031), 0.011, 0.011, 0.011);
  }
  m.ball(gold, ...p(0, 0, 0.037), 0.012, 0.012, 0.012);
}

// A pendant pearl inside a small crescent comb, inset at the temple.
function crescent(m, { cut, accent, part }) {
  const r = 0.149 + cuts[cut].volume;
  const p = (x, y, z) => [part * (r + x + z) * Math.SQRT1_2, 0.067 + y, (-r + x - z) * Math.SQRT1_2];
  const arch = Array.from({ length: 10 }, (_, i) => {
    const a = i * 0.49 - 0.55;
    return p(0.024 * cos(a), 0.027 * sin(a), 0.012);
  });
  m.stroke(gold, arch, (t) => 0.007 * sin(PI * t), 0.003, [part, 0, -1]);
  m.ball(accent, ...p(0.01, 0.018, -0.001), 0.015, 0.016, 0.014);
  m.ball(gold, ...p(-0.003, -0.003, 0.01), 0.011, 0.011, 0.009);
  m.ball("#fff6cc", ...p(-0.003, -0.003, 0.015), 0.009, 0.009, 0.009);
}

function pins(m, { cut, accent }) {
  // Follow the sweep of the temple so a front view shows both barrettes.
  const r = 0.15 + cuts[cut].volume;
  const point = (a, y, d) => [(r + d) * sin(a), y, 0.012 - (r + d + 0.011) * cos(a)];
  for (const sign of [-1, 1]) {
    const points = [0.56, 0.64, 0.77, 0.91, 1.05, 1.15].map((a, i) =>
      point(a, 0.065 + sign * (0.85 - a) * 0.051, i === 0 || i === 5 ? -0.023 : 0.004),
    );
    m.stroke(sign < 0 ? accent : gold, points, 0.0045, 0.005);
    m.ball(gold, ...points[1], 0.008, 0.008, 0.008);
  }
  m.ball(gold, ...point(0.85, 0.065, 0.009), 0.015, 0.015, 0.015);
  m.ball("#fff3d7", ...point(0.85, 0.065, 0.016), 0.011, 0.011, 0.011);
}

// Reflected light across the bangs. Keep dark hair readable even against
// the mirror's dark frame; vary the highlight across neighbouring locks.
function highlights({ vertices, colors }) {
  for (let i = 0; i < vertices.length; i += 3) {
    const angle = Math.atan2(vertices[i], -vertices[i + 2]);
    const band = vertices[i + 1] - 0.097 + 0.008 * cos(angle * 7);
    const light = (0.54 + 0.44 * cos(angle * 17)) * Math.exp(-((band * 60) ** 2));
    colors[i] += 0.058 * light;
    colors[i + 1] += 0.042 * light;
    colors[i + 2] += 0.069 * light;
  }
}

function spectacles(m, style, s) {
  const frame = style.features?.frame ?? 0;
  const material = ["#6d3f36", "#302743", "#ba7a36"][frame];
  const rounded = (x) => (frame === 1 ? Math.sign(x) * abs(x) ** 0.66 : x);
  const point = (a) => {
    const x = rounded(sin(a)),
      y = rounded(cos(a));
    return [s * (0.063 + 0.052 * x), -0.011 + [0.041, 0.034, 0.045][frame] * y, -0.132 + 0.013 * x];
  };
  m.stroke(
    material,
    Array.from({ length: 23 }, (_, i) => point((i * PI) / 11)),
    frame === 1 ? 0.0037 : 0.0026,
  );
  m.stroke(
    material,
    [
      [s * 0.115, -0.006, -0.119],
      [s * 0.134, -0.002, -0.051],
      [s * 0.135, -0.017, 0],
    ],
    0.002,
  );
  if (!style.closeup) return;
  m.ball(gold, ...point(1.43), 0.004, 0.004, 0.004);
  m.stroke(
    "#ffdfa2",
    [point(-0.77), point(-0.54), point(-0.25)].map(([x, y, z]) => [x, y, z - 0.003]),
    0.00095,
  );
}

function headphones(m, style, s) {
  m.ball("#302d43", s * 0.147, -0.019, 0.009, 0.037, 0.063, 0.058);
  m.ball(style.accent, s * 0.167, -0.018, 0.009, 0.026, 0.051, 0.048);
  m.ball(gold, s * 0.192, -0.018, 0.009, 0.004, 0.014, 0.014);
  if (!style.closeup) return;
  const ring = Array.from({ length: 25 }, (_, i) => [
    s * 0.187,
    -0.018 + 0.032 * cos((i * PI) / 12),
    0.009 + 0.029 * sin((i * PI) / 12),
  ]);
  m.stroke(gold, ring, 0.002, 0.002, [1, 0, 0]);
  m.ball("#382b47", s * 0.196, -0.018, 0.009, 0.002, 0.01, 0.01);
}

function details(m, style) {
  const { accessory, skin } = style;
  if (accessory === 1) {
    m.stroke(
      "#332b40",
      Array.from({ length: 13 }, (_, i) => [0.155 * cos((i * PI) / 12), 0.18 * sin((i * PI) / 12), 0.009]),
      0.012,
      0.028,
    );
  }
  if (accessory === 2)
    m.stroke(
      "#6d3f36",
      [
        [-0.016, -0.013, -0.138],
        [0, -0.01, -0.142],
        [0.016, -0.013, -0.138],
      ],
      0.002,
    );
  for (const s of [-1, 1]) {
    m.ball(skin, s * 0.116, -0.033, -0.018, 0.019, 0.031, 0.02);
    m.ball(gold, s * 0.126, -0.054, -0.03, 0.007, 0.008, 0.007);
    if (accessory === 1) headphones(m, style, s);
    if (accessory === 2) spectacles(m, style, s);
  }
}

export function head(parent, style) {
  const hair = new Model(style.closeup);
  crown(hair, style);
  fringe(hair, style);
  temple(hair, style);
  highlights(hair);
  tie(hair, style);
  details(hair, style);
  if (style.accessory === 3) pins(hair, style);
  if (style.accessory === 4) {
    if (style.player) camellia(hair, style);
    else crescent(hair, style);
  }
  // Fit the low locks to the wearer, retaining the length over the cheeks
  // but leaving room to turn and nod above a collar or folded hood.
  const points = hair.vertices;
  for (let i = 1; i < points.length; i += 3) {
    if (points[i] >= -0.078) continue;
    const drop = -points[i] - 0.078;
    const collar = style.outfit === 1 ? smooth((0.184 - Math.hypot(points[i - 1], points[i + 1])) / 0.045) : 0;
    points[i] += drop * (2 * (1 - style.height) + 0.72 * collar);
  }
  const scalp = hair.mesh(parent);
  return { scalp, blink: face(scalp, style) };
}
