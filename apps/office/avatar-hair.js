import { Model, tint } from "./avatar-model.js";
import { portrait } from "./avatar-face.js";

const { sin, cos, abs, PI } = Math;
const gold = "#ffbc57";
function crown(m, { hair, cut, part }) {
  // Close cap, then separate ink-shadowed blades, curling off the cap.
  m.surface(40, 10, (a, t) => {
    const phi = (1 - t) * (1.07 + 1.19 * Math.min(1, a * a * 0.65));
    return [0.133 * sin(phi) * sin(a), 0.013 + 0.159 * cos(phi), 0.012 - 0.143 * sin(phi) * cos(a), tint(hair, 0.65)];
  });
  const count = cut === 0 ? 28 : 22;
  const length = [0.084, 0.185, 0.115, 0.265, 0.125, 0.088][cut];
  if (cut === 1 || cut === 3) {
    m.surface(24, 5, (a, t) => {
      const theta = a * 0.64 + PI;
      const r = 0.11 + 0.017 * t;
      return [r * sin(theta), 0.03 * t - length * 0.94 * (1 - t), 0.019 - r * cos(theta), tint(hair, 0.52)];
    });
  }
  for (let k = 0; k < count; k++) {
    const angle = ((k - count / 2) * 2 * PI) / count;
    const side = Math.min(1, abs(angle) / 1.18);

    const wave = sin(k * 32.1);
    const end = 0.061 - side ** 4 * (length + 0.06) + wave * 0.013;
    const highlight = 1 + 0.13 * wave;
    m.surface(6, 14, (a, t) => {
      const down = 1 - t;
      const theta =
        angle + 0.211 * sin(a) * Math.min(1, t * 8) + part * (0.19 * sin(down * PI * 1.8) + 0.07 * wave * t);
      const y = 0.176 - (0.176 - end) * down ** 1.78;
      const r = Math.sqrt(Math.max(0, 1 - (Math.max(0, y - 0.014) / 0.162) ** 2));
      const volume = 0.009 * cos(a) * Math.min(1, t * 5);
      const radius = r * (0.14 + volume + 0.003 * wave) - Math.max(0, -y) * (0.025 + 0.056 * wave);
      const glint = Math.exp(-(((y - 0.092 + wave * 0.006) * 65) ** 2));
      const shade = highlight * (0.69 + 0.28 * cos(a) + 0.26 * t + glint * 0.92);
      return [sin(theta) * radius, y, 0.012 - cos(theta) * (radius + 0.011 * r), tint(hair, shade)];
    });
  }
}

function fringe(m, { hair, part, cut }) {
  if (cut === 0 || cut === 5) {
    for (let i = -4; i <= 4; i++) {
      const x = i * 0.023 * part;
      const z = -0.129 + x * x * 3.4;
      const y = cut === 0 ? 0.083 + 0.02 * cos(i * 1.87) : 0.033 + 0.038 * sin(i * 1.6);
      m.stroke(
        tint(hair, 1 + 0.21 * cos(i * 2.94)),
        [
          [x * 0.74, 0.123, -0.05],
          [x * 0.93, 0.137, z + 0.026],
          [x + part * 0.021, 0.104, z],
          [x + part * 0.041, y, z - 0.011],
        ],
        (t) => 0.026 * (1 - t ** 3),
        (t) => 0.028 * (1 - t ** 2),
      );
    }
    return;
  }
  for (let i = -3; i <= 3; i++) {
    const a = i * 0.031;
    const x = a * part;
    const end = 0.036 - 0.027 * cos(i * 1.7 + cut * 1.5) - abs(a) * 0.16;
    const front = -0.141 + (0.52 * a * a) / 0.13;
    m.stroke(
      tint(hair, 1 + sin(i * 5) * 0.16),
      [
        [x * 0.62 - part * 0.019, 0.137, -0.047],
        [x * 0.91 - part * 0.015, 0.099, front + 0.028],
        [x, 0.062, front],
        [x + part * 0.023, end, front + 0.001],
      ],
      (t) => 0.026 * (1 - t ** 3),
      (t) => 0.01 * (1 - t ** 4),
    );
  }
  for (const s of [-1, 1]) {
    const length = cut === 1 || cut === 3 ? 0.17 : 0.085;
    m.stroke(
      hair,
      [
        [s * 0.082, 0.118, -0.078],
        [s * 0.113, 0.052, -0.083],
        [s * 0.112, -0.034, -0.081],
        [s * 0.102, -length, -0.062],
      ],
      (t) => 0.021 * (1 - t ** 4),
      (t) => 0.015 * (1 - t ** 3),
    );
  }
}

function tie(m, { cut, hair, accent }) {
  if (cut === 2) {
    for (let i = 0; i < 7; i++) {
      const a = (i * PI * 2) / 7;
      m.ball(tint(hair, 1 + 0.16 * sin(a)), 0.039 * sin(a), 0.13 + 0.031 * cos(a), 0.124, 0.046, 0.055, 0.067);
    }
    m.stroke(
      gold,
      [
        [-0.091, 0.141, 0.13],
        [0.093, 0.105, 0.154],
      ],
      0.004,
    );
    m.ball(accent, 0.093, 0.105, 0.154, 0.012, 0.012, 0.012);
  }
  if (cut === 4) {
    for (let i = -3; i <= 3; i++) {
      const x = i * 0.016;
      m.stroke(
        tint(hair, 1 + 0.1 * i),
        [
          [0, 0.087, 0.11],
          [x, 0.111, 0.189],
          [x * 1.2, -0.059, 0.239],
          [x * 0.7, -0.206, 0.197],
          [x * 2, -0.281 + 0.035 * sin(i), 0.225],
        ],
        (t) => 0.026 * (1 - t ** 6),
        (t) => 0.034 * (1 - t ** 5),
      );
    }
    m.ball(accent, 0, 0.104, 0.151, 0.068, 0.06, 0.026);
  }
}

function details(m, { accessory, accent, skin }) {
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
    m.ball(gold, s * 0.129, -0.059, -0.024, 0.006, 0.008, 0.006);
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
      m.stroke(
        s > 0 ? gold : accent,
        [
          [0.104, 0.047 + s * 0.007, -0.12],
          [0.138, 0.055 + s * 0.007, -0.079],
        ],
        0.004,
      );
    }
  }
}

export function head(parent, style) {
  const hair = new Model();
  crown(hair, style);
  fringe(hair, style);
  tie(hair, style);
  details(hair, style);
  const scalp = hair.mesh(parent);
  const face = new Model();
  const jaw = [
    [-0.146, 0, 0, -0.064],
    [-0.137, 0.032, 0.048, -0.044],
    [-0.115, 0.064, 0.08, -0.027],
    [-0.084, 0.096, 0.101, -0.015],
    [-0.05, 0.11, 0.112, -0.006],
    [-0.022, 0.115, 0.119, 0],
    [0.014, 0.116, 0.12, 0.001],
    [0.058, 0.114, 0.116, 0.007],
    [0.101, 0.088, 0.093, 0.014],
    [0.136, 0.006, 0.01, 0.016],
  ];
  face.surface(36, jaw.length - 1, (a, t, j) => {
    const [y, w, d, z] = jaw[j];
    const nose = Math.exp(-((a * 5) ** 2) - ((y + 0.05) * 48) ** 2) * 0.012;
    return [w * sin(a), y, z - d * cos(a) - nose, tint("#ffffff", y > 0.03 ? 0.85 : 1), 0.5 + a / 3.6, 0.5 + y / 0.3];
  });
  const open = portrait(style, false);
  const closed = portrait(style, true);
  const skin = face.mesh(scalp, open);
  skin.material.addEventListener("dispose", () => {
    if (skin.material.map !== open) open.dispose();
    if (skin.material.map !== closed) closed.dispose();
  });
  return {
    scalp,
    blink: (value) => {
      skin.material.map = value ? closed : open;
    },
  };
}
