import { Model, tint } from "./avatar-model.js";

const { sin, cos, sign, abs, PI } = Math;
const pine = "#23554e",
  russet = "#9d492e",
  saddle = "#643322",
  brass = "#efb657",
  paper = "#ffedcb",
  scarlet = "#ed6033";

// A soft rectangular section with rolled corners. Each row specifies
// height, half width, half depth and offset behind the spine.
function casework(m, color, rows) {
  const corner = (x) => sign(x) * abs(x) ** 0.46;
  m.surface(20, rows.length - 1, (a, t, i) => {
    const [y, w, d, z, shade = 1] = rows[i];
    return [w * corner(sin(a)), y, z - d * corner(cos(a)), tint(color, shade)];
  });
}
function straps(m, side, style) {
  const hood = style.outfit === 0;
  const path = [
    [0.11, 0.34, 0.146],
    [0.114, hood ? 0.477 : 0.439, 0.077],
    [0.12, hood ? 0.492 : 0.473, 0.005],
    [0.116, 0.438, hood ? -0.104 : -0.081],
    [0.12, 0.386, -0.11],
    [0.13, 0.33, -0.098],
    [0.14, 0.249, -0.073],
    [0.166, 0.126, -0.047],
    [0.168, 0.104, 0.043],
    [0.117, 0.098, 0.156],
  ].map(([x, y, z]) => [x * side, y, z]);
  m.stroke(saddle, path, 0.013, 0.021, [1, 0, 0], 8);
  m.stroke(russet, path.slice(0, 7), 0.016, 0.017, [1, 0, 0], 8);
  m.ball(brass, 0.13 * side, 0.337, -0.111, 0.022, 0.018, 0.009);
  m.ball(saddle, 0.13 * side, 0.337, -0.118, 0.014, 0.008, 0.005);
  const x = side * 0.098;
  m.stroke(
    russet,
    [
      [x, 0.092, 0.249],
      [x, 0.106, 0.272],
      [x, 0.242, 0.275],
      [x, 0.341, 0.268],
      [x, 0.369, 0.23],
      [x, 0.366, 0.152],
    ],
    0.008,
    0.018,
    [1, 0, 0],
  );
  m.ball(brass, x, 0.2, 0.284, 0.022, 0.019, 0.007);
  m.ball(saddle, x, 0.2, 0.29, 0.014, 0.012, 0.005);
  m.ball(brass, x, 0.201, 0.293, 0.003, 0.013, 0.003, 6);
  m.ball(brass, x, 0.155, 0.282, 0.006, 0.006, 0.004, 6);
}
function roll(m) {
  const x = -0.154,
    z = 0.185;
  m.loft(
    paper,
    [
      [0.097, 0, 0, z],
      [0.098, 0.033, 0.033, z],
      [0.406, 0.033, 0.033, z],
      [0.409, 0.018, 0.018, z, 0.75],
      [0.413, 0.016, 0.016, z],
      [0.415, 0.01, 0.01, z],
      [0.381, 0.009, 0.009, z, 0.17],
    ],
    x,
  );
  for (const y of [0.106, 0.334]) {
    m.loft(
      russet,
      [
        [y, 0.032, 0.032, z],
        [y + 0.004, 0.037, 0.037, z],
        [y + 0.035, 0.037, 0.037, z],
        [y + 0.036, 0.031, 0.031, z],
      ],
      x,
    );
    m.ball(brass, x, y + 0.018, z + 0.037, 0.008, 0.008, 0.004, 6);
  }
  m.loft(
    pine,
    [
      [0.234, 0.034, 0.034, z],
      [0.25, 0.034, 0.034, z],
    ],
    x,
  );
}
function bag(parent, style) {
  const m = new Model();
  casework(m, pine, [
    [0.044, 0, 0, 0.174],
    [0.046, 0.125, 0.071, 0.174, 0.78],
    [0.069, 0.15, 0.086, 0.174],
    [0.285, 0.146, 0.086, 0.174],
    [0.351, 0.127, 0.056, 0.174],
    [0.359, 0, 0, 0.174],
  ]);
  casework(m, saddle, [
    [0.043, 0.107, 0.057, 0.174],
    [0.05, 0.132, 0.077, 0.174],
    [0.072, 0.152, 0.088, 0.174],
    [0.083, 0.152, 0.088, 0.174],
    [0.084, 0.147, 0.082, 0.174],
  ]);
  casework(m, russet, [
    [0.212, 0.12, 0.026, 0.238, 0.42],
    [0.223, 0.144, 0.035, 0.24],
    [0.314, 0.151, 0.052, 0.222],
    [0.358, 0.141, 0.075, 0.177],
    [0.373, 0.12, 0.054, 0.167],
    [0.375, 0, 0, 0.167],
  ]);
  m.stroke(
    saddle,
    [
      [-0.064, 0.361, 0.183],
      [-0.04, 0.414, 0.174],
      [0.04, 0.414, 0.174],
      [0.064, 0.361, 0.183],
    ],
    0.012,
    0.01,
  );
  roll(m);
  for (const side of [-1, 1]) straps(m, side, style);
  return m.mesh(parent);
}
function compass(parent) {
  const m = new Model();
  m.ball(brass, 0, 0.001, 0, 0.019, 0.019, 0.012);
  m.ball(saddle, 0, -0.036, 0, 0.013, 0.047, 0.006);
  m.ball(brass, 0, -0.089, 0, 0.058, 0.058, 0.016, 20);
  m.ball("#163134", 0, -0.089, 0.006, 0.051, 0.051, 0.016, 20);
  for (let i = 0; i < 8; i++) {
    const a = (i * PI) / 4,
      r = i % 2 ? 0.036 : 0.049;
    m.stroke(
      i === 0 ? scarlet : i % 2 ? brass : paper,
      [
        [0, -0.089, 0.024],
        [sin(a) * r, -0.089 + cos(a) * r, 0.018],
      ],
      (t) => 0.011 * (1 - t),
      0.003,
    );
  }
  m.ball(brass, 0, -0.089, 0.028, 0.011, 0.011, 0.005);
  const fob = m.mesh(parent);
  fob.position.set(0, 0.316, 0.284);
  return fob;
}
function kerchief(parent) {
  const m = new Model();
  m.ball(scarlet, 0, 0, 0, 0.036, 0.029, 0.032);
  const tail = [
    [0, 0, 0],
    [0.047, -0.047, 0.013],
    [0.078, -0.126, 0.024],
    [0.116, -0.158, 0.053],
  ];
  m.stroke(scarlet, tail, (t) => 0.032 * (1 - t ** 9), 0.005);
  m.stroke(
    paper,
    tail.map(([x, y, z]) => [x - 0.014, y, z + 0.005]),
    (t) => 0.004 * (1 - t ** 4),
    0.002,
  );
  m.stroke(
    "#c03d24",
    [
      [0, 0, 0],
      [0, -0.057, 0.011],
      [0.016, -0.106, 0.018],
      [0.005, -0.148, 0.033],
    ],
    (t) => 0.022 * (1 - t ** 7),
    0.006,
  );
  const silk = m.mesh(parent);
  silk.position.set(0.147, 0.333, 0.224);
  return silk;
}
export function fieldPack(parent, style) {
  const pack = bag(parent, style);
  const silk = kerchief(pack),
    fob = compass(pack);
  return (time, stride, beat) => {
    const bounce = stride * sin(beat);
    silk.rotation.x = -0.21 - 0.18 * stride + 0.12 * sin(time * 3) - 0.09 * bounce;
    silk.rotation.z = 0.09 * sin(time * 2.42) + 0.21 * bounce;
    fob.rotation.z = 0.06 * sin(time * 2.13) - 0.29 * bounce;
    fob.rotation.x = -0.11 - 0.16 * abs(bounce);
  };
}
