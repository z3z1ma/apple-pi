import { Model, tint } from "./avatar-model.js";
import { portrait } from "./avatar-face.js";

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

function fringe(m, { hair, part, cut, accessory }) {
  const count = cuts[cut].fringe;
  for (let i = 0; i < count; i++) {
    const f = i / (count - 1);
    const x = part * (f - 0.5) * (cut === 0 || cut === 5 ? 0.17 : 0.133);
    const z = -0.146 + 3.6 * x * x;
    const lift = cut === 0 ? 0.036 * sin(PI * f) : -0.012;
    const height = [0.061 + 0.019 * cos(f * 5), 0.028, 0.048, 0.016, 0.04, 0.027][cut];
    const end = Math.max(accessory === 2 ? 0.036 : 0.004, height + 0.023 * sin(i * 3.7));
    const bend = (cut === 3 || cut === 2 ? Math.sign(x) : cut === 5 ? -part : part) * 0.032;
    m.stroke(
      tint(hair, 1 + 0.17 * sin(i * 5)),
      [
        [x * 0.48 - bend, 0.116, -0.033],
        [x * 0.69 - bend, 0.137 + lift, z + 0.078],
        [x * 0.88 - bend * 0.48, 0.111 + lift, z + 0.032],
        [x, 0.079 + lift * 0.4, z + 0.007],
        [x + bend, end, z + 0.011],
      ],
      (t) => 0.028 * Math.sin(PI * t) ** 0.62,
      (t) => 0.017 * Math.sin(PI * t) ** 0.64,
    );
  }
}

function temple(m, { hair, cut }) {
  if (cut === 0 || cut === 5) return;
  for (const s of [-1, 1]) {
    const length = [0, 0.116, 0.084, 0.139, 0.105][cut];
    m.stroke(
      hair,
      [
        [s * 0.065, 0.118, -0.068],
        [s * 0.114, 0.058, -0.085],
        [s * 0.116, -0.019, -0.08],
        [s * (cut === 3 ? 0.105 : 0.118), -length * 0.74, -0.068],
        [s * (cut === 3 ? 0.144 : 0.101), -length, -0.08],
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

function details(m, style) {
  const { accessory, accent, skin, cut } = style;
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
    if (accessory === 1) {
      m.ball("#302d43", s * 0.147, -0.019, 0.009, 0.037, 0.063, 0.058);
      m.ball(accent, s * 0.167, -0.018, 0.009, 0.026, 0.051, 0.048);
      m.ball(gold, s * 0.192, -0.018, 0.009, 0.004, 0.014, 0.014);
    } else if (accessory === 2) {
      m.stroke(
        "#6d3f36",
        Array.from({ length: 23 }, (_, i) => {
          const a = (i * PI) / 11;
          return [s * (0.063 + 0.052 * sin(a)), -0.011 + 0.041 * cos(a), -0.132 + 0.013 * sin(a)];
        }),
        0.0026,
      );
      m.stroke(
        "#6d3f36",
        [
          [s * 0.115, -0.006, -0.119],
          [s * 0.134, -0.002, -0.051],
          [s * 0.135, -0.017, 0],
        ],
        0.002,
      );
    } else if (accessory === 3) {
      if (style.player) continue;
      // Pins bridge a temple lock; bow them over the crown and tuck both ends under.
      const r = 0.138 + cuts[cut].volume;
      const y = 0.064 + s * 0.007;
      m.stroke(
        s > 0 ? gold : accent,
        [
          [0.71 * r, y - 0.011, -0.066],
          [0.85 * r, y - 0.008, -0.081],
          [0.96 * r, y - 0.002, -0.06],
          [r, y, -0.04],
          [0.83 * r, y, -0.032],
        ],
        0.004,
        0.004,
        [0, 1, 0],
      );
    }
  }
}

// Stretch only the painted smile. Cache the handful of affected UVs the
// first time a character emotes; no canvas uploads on expression changes.
function expression(uv, grin) {
  const lips = [];
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i),
      v = uv.getY(i);
    const x = u - 0.5;
    const distance = Math.abs(x);
    const falloff = smooth((0.137 - distance) / 0.07) * smooth((0.104 - Math.abs(v - 0.26)) / 0.069);
    if (!falloff) continue;
    const lift = (grin ? 0.011 : 0.022) * Math.min(1, (distance / 0.073) ** 2);
    lips.push({ i, u, v, dx: x * 0.22 * falloff, dy: (lift - 0.002) * falloff });
  }
  return (weight) => {
    for (const { i, u, v, dx, dy } of lips) uv.setXY(i, u - weight * dx, v - weight * dy);
    uv.needsUpdate = true;
  };
}

export function head(parent, style) {
  const hair = new Model();
  crown(hair, style);
  fringe(hair, style);
  temple(hair, style);
  if (style.player) highlights(hair);
  tie(hair, style);
  details(hair, style);
  if (style.player && style.accessory === 3) pins(hair, style);
  if (style.player && style.accessory === 4) camellia(hair, style);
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
  const chin = (style.eyeHeight - 0.9) * 0.44;
  face.surface(48, jaw.length - 1, (a, t, j) => {
    const [y, w, d, z] = jaw[j];
    const nose = Math.exp(-((a * 5.7) ** 2) - ((y + 0.05) * 48) ** 2) * 0.01;
    return [
      w * sin(a) * (1 + chin * smooth((-y - 0.045) / 0.08)),
      y,
      z - d * cos(a) - nose,
      tint("#ffffff", y > 0.03 ? 0.85 : 1),
      0.5 + a / 3.6,
      0.5 + y / 0.3,
    ];
  });
  const open = portrait(style, false);
  const closed = portrait(style, true);
  const skin = face.mesh(scalp, open);
  // A little reflected light keeps the painted features legible at dusk.
  skin.material.emissive.setRGB(0.13, 0.11, 0.1);
  skin.material.emissiveMap = open;
  skin.material.addEventListener("dispose", () => {
    if (skin.material.map !== open) open.dispose();
    if (skin.material.map !== closed) closed.dispose();
  });
  let smile,
    previous = 0;
  return {
    scalp,
    blink: (value, weight = 0) => {
      // Attention eases asymptotically. Ignore sub-pixel movement once settled.
      weight = Math.round(weight * 64) / 64;
      if (previous !== weight) {
        smile ??= expression(skin.geometry.attributes.uv, style.smile > 391);
        smile(weight);
        previous = weight;
      }
      skin.material.map = skin.material.emissiveMap = value ? closed : open;
    },
  };
}
