import { Model, tint } from "./avatar-model.js";

const { sin, cos } = Math;
const ivory = "#fff0d8";
const gold = "#efb960";

// Cut and colour on the same rings: stripes follow the drape, including
// over the shoulder, rather than being a second shell that breaks through it.
function pattern(m, { cloth: textile }, rows, n = 24) {
  textile?.trim(rows);
  m.surface(n, rows.length - 1, (a, t, j) => {
    const [y, w, d, cloth, shade = 1, z = 0] = rows[j];
    const fold = 1 - 0.013 * cos(8 * a + y * 9);
    const ink = tint(textile ? "#ffffff" : cloth, shade * (0.96 + 0.04 * cos(8 * a + y * 9)));
    const point = [w * sin(a) * fold, y, z - d * cos(a) * fold, ink];
    if (textile) point.push(...textile.body(a, y));
    return point;
  });
}

function hoodie(m, style) {
  const { coat, accent } = style;
  const trim = tint(coat, 0.57);
  pattern(m, style, [
    [-0.005, 0.15, 0.104, trim],
    [0, 0.181, 0.125, trim],
    [0.035, 0.18, 0.125, trim],
    [0.036, 0.18, 0.125, accent],
    [0.043, 0.18, 0.125, accent],
    [0.044, 0.18, 0.125, trim],
    [0.055, 0.18, 0.125, trim],
    [0.065, 0.196, 0.139, coat, 0.78],
    [0.108, 0.198, 0.134, coat],
    [0.21, 0.177, 0.116, coat],
    [0.33, 0.191, 0.119, coat, 1, -0.006],
    [0.41, 0.205, 0.109, coat],
    [0.45, 0.164, 0.086, coat],
    [0.475, 0.052, 0.051, trim],
  ]);
  // A collapsed hood with a turned-out lip, and a bound kangaroo pocket.
  m.ball(trim, 0, 0.397, 0.084, 0.158, 0.079, 0.061);
  m.ball(coat, 0, 0.413, 0.093, 0.16, 0.063, 0.057);
  for (const s of [-1, 1]) {
    m.stroke(
      trim,
      [
        [s * 0.12, 0.092, -0.11],
        [s * 0.101, 0.125, -0.12],
        [s * 0.074, 0.179, -0.114],
      ],
      0.009,
      0.006,
    );
    m.stroke(
      coat,
      [
        [s * 0.114, 0.092, -0.115],
        [s * 0.096, 0.125, -0.124],
        [s * 0.069, 0.179, -0.117],
      ],
      0.007,
      0.005,
    );
    m.stroke(
      tint(coat, 1.24),
      [
        [s * 0.124, 0.423, 0.107],
        [s * 0.117, 0.461, 0.012],
        [s * 0.083, 0.463, -0.06],
        [0, 0.432, -0.095],
        ...(style.player ? [] : [[-s * 0.026, 0.42, -0.086]]),
      ],
      0.032,
      0.023,
      [0, 1, 0],
    );
    m.ball(gold, s * 0.043, 0.447, -0.11, 0.009, 0.009, 0.004);
    const y = 0.294 + s * 0.027;
    m.stroke(
      ivory,
      [
        [s * 0.043, 0.447, -0.111],
        [s * 0.039, 0.397, -0.12],
        [s * 0.046, y, -0.131],
      ],
      0.0035,
    );
    m.ball(gold, s * 0.046, y, -0.131, 0.005, 0.012, 0.005);
  }
}
function pullover(m, style) {
  const { coat, accent } = style;
  const rib = tint(coat, 0.7);
  pattern(
    m,
    style,
    [
      [0, 0.15, 0.104, rib],
      [0.003, 0.177, 0.121, rib],
      [0.055, 0.169, 0.12, rib],
      [0.061, 0.179, 0.127, coat, 0.76],
      [0.101, 0.183, 0.121, coat],
      [0.18, 0.16, 0.099, coat],
      [0.238, 0.165, 0.106, coat],
      [0.239, 0.165, 0.106, ivory],
      [0.254, 0.169, 0.108, ivory],
      [0.255, 0.169, 0.108, coat],
      [0.267, 0.172, 0.11, coat],
      [0.268, 0.172, 0.11, accent],
      [0.304, 0.181, 0.115, accent],
      [0.305, 0.181, 0.115, coat],
      [0.317, 0.184, 0.116, coat],
      [0.318, 0.184, 0.116, ivory],
      [0.333, 0.187, 0.117, ivory],
      [0.334, 0.187, 0.117, coat],
      [0.413, 0.199, 0.106, coat],
      [0.451, 0.138, 0.083, coat],
      [0.466, 0.087, 0.075, rib],
      [0.468, 0.094, 0.081, rib],
      [0.475, 0.096, 0.082, coat],
      [0.501, 0.09, 0.079, coat],
      [0.507, 0.085, 0.073, rib],
      [0.507, 0.047, 0.043, rib],
    ],
    32,
  );
  for (let i = 0; i < 20; i++) {
    const a = (i * Math.PI) / 10;
    m.stroke(
      ivory,
      [
        [0.175 * sin(a - 0.042), 0.286, -0.113 * cos(a - 0.042)],
        [0.179 * sin(a), 0.297, -0.116 * cos(a)],
        [0.175 * sin(a + 0.042), 0.286, -0.113 * cos(a + 0.042)],
      ],
      0.0035,
      0.0035,
      [sin(a), 0, -cos(a)],
      4,
    );
  }
}
function jacket(m, style) {
  const { coat, accent, outfit } = style;
  const trim = tint(coat, 0.56),
    formal = outfit === 3;
  const panel = formal ? coat : trim;
  pattern(m, style, [
    [-0.002, 0.148, 0.104, trim],
    [0, 0.187, 0.128, trim],
    [0.014, 0.184, 0.127, coat],
    [0.024, 0.184, 0.127, coat],
    [0.105, 0.17, 0.116, coat],
    [0.2, formal ? 0.147 : 0.156, 0.103, coat],
    [0.332, 0.18, 0.114, coat, 1, -0.006],
    [0.405, 0.201, 0.105, coat],
    [0.442, 0.184, 0.088, coat],
    [0.472, 0.064, 0.067, trim],
  ]);
  lapels(m, style, panel, trim);
  for (let i = 0; i < 3; i++) m.ball(gold, 0, 0.108 + i * 0.052, -0.117 + 0.005 * i, 0.009, 0.009, 0.006);
  if (formal) {
    m.stroke(
      accent,
      [
        [0, 0.444, -0.112],
        [0, 0.368, -0.13],
        [0, 0.279, -0.123],
        [0, 0.253, -0.117],
      ],
      (t) => (0.012 + 0.015 * t) * (1 - t ** 10),
      0.006,
    );
    m.ball(accent, 0, 0.44, -0.118, 0.019, 0.02, 0.012);
    m.stroke(
      gold,
      [
        [-0.019, 0.337, -0.137],
        [0.016, 0.341, -0.137],
      ],
      0.003,
    );
  } else {
    // A folded silk neckerchief, with one longer tail.
    for (const s of [-1, 1])
      m.stroke(
        accent,
        [
          [s * 0.062, 0.473, -0.044],
          [s * 0.048, 0.439, -0.119],
          [-0.009, 0.425, -0.134],
          [s * 0.037, 0.365 + s * 0.018, -0.136],
        ],
        (t) => 0.018 * (1 - t ** 8),
        0.008,
      );
    m.ball(tint(accent, 0.8), -0.009, 0.425, -0.139, 0.02, 0.019, 0.013);
  }
}
function lapels(m, style, panel, trim) {
  m.loft(ivory, [
    [0.214, 0.004, 0.005, -0.106],
    [0.33, 0.052, 0.026, -0.099],
    [0.365, 0.074, 0.026, -0.098],
    [0.447, 0.084, 0.032, -0.079],
    [0.484, 0.063, 0.062, -0.012],
    ...(style.player
      ? []
      : [
          [0.488, 0.06, 0.056, -0.01],
          [0.488, 0.05, 0.042, -0.006],
        ]),
  ]);
  for (const s of [-1, 1]) {
    m.stroke(
      panel,
      [
        ...(style.player ? [] : [[s * 0.049, 0.464, -0.011]]),
        [s * 0.06, 0.48, -0.044],
        [s * (style.player ? 0.087 : 0.077), 0.413, -0.095],
        [s * 0.048, 0.328, -0.119],
        [0, 0.21, -0.107],
      ],
      (t) => 0.026 * (1 - t ** 3),
      0.012,
    );
    m.stroke(
      trim,
      [
        [s * 0.068, 0.14, -0.1],
        [s * 0.107, 0.137, -0.085],
        [s * 0.144, 0.133, -0.055],
      ],
      0.009,
      0.005,
    );
    m.stroke(
      ivory,
      [
        ...(style.player ? [] : [[s * 0.043, 0.48, -0.024]]),
        [s * 0.048, style.player ? 0.486 : 0.481, -0.052],
        [s * 0.043, 0.455, -0.103],
        [s * 0.028, 0.407, -0.124],
      ],
      (t) => 0.022 * (1 - t ** 3),
      0.007,
    );
  }
}
export function torso(parent, style) {
  const { skin, pants, accent, outfit } = style;
  const m = new Model(style.closeup);
  m.loft(pants, [
    [-0.079, 0, 0],
    [-0.066, 0.093, 0.06],
    [-0.024, 0.154, 0.094],
    [0.035, 0.17, 0.117],
    [0.088, 0.128, 0.095],
  ]);
  m.loft(skin, [
    [0.455, 0.061, 0.056, 0, 0.68],
    [0.552, 0.049, 0.049, -0.007, 0.83],
    [0.599, 0.062, 0.054, -0.016, 0.62],
  ]);
  [hoodie, pullover, jacket, jacket][outfit](m, style);
  if (style.brooch === 4) return m.mesh(parent, style.cloth.map);
  // Pin the usual enamel badge to the outer layer, including a pack strap.
  const strap = style.pack ? 0.036 : 0;
  m.ball(gold, 0.119, 0.389, style.closeup ? -0.097 : -0.089 - strap, 0.02, 0.02, 0.008);
  if (style.cloth) {
    style.cloth.pin(m);
    return m.mesh(parent, style.cloth.map);
  }
  m.ball("#20283d", 0.119, 0.389, -0.093 - strap, 0.017, 0.017, 0.007);
  m.ball([ivory, accent, "#65b8e7", "#ed8372"][style.brooch], 0.119, 0.389, -0.099 - strap, 0.011, 0.011, 0.003);
  return m.mesh(parent);
}
