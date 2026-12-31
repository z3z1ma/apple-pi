import * as T from "./graphics.js";
import { oval, paint, patch, profile, skin, spindle, tau } from "./dive-skin.js";
import { carapace } from "./dive-carapace.js";

// A continuous light seam between the olive scales of the face and paddles.
function scales(c, random) {
  const palette = ["#817633", "#a58b42", "#6c6933", "#898d41", "#b09b4e", "#7f652f"];
  c.fillStyle = "#f4d69a";
  c.fillRect(0, 0, 512, 512);
  c.lineJoin = "round";
  for (let j = 0; j < 13; j++)
    for (let i = -1; i < 10; i++) {
      const x = 60 * i + 30 * (j % 2),
        y = j * 43;
      const scale = new Path2D();
      for (let k = 0; k < 6; k++) {
        const a = ((k + 0.5) * tau) / 6;
        scale.lineTo(x + (29 + random() * 4) * Math.cos(a), y + (23 + random() * 4) * Math.sin(a));
      }
      scale.closePath();
      c.fillStyle = palette[Math.floor(random() * palette.length)];
      c.fill(scale);
      c.lineWidth = 5;
      c.strokeStyle = "#f1d69b";
      c.stroke(scale);
      c.fillStyle = "#472e1d2e";
      c.beginPath();
      c.ellipse(x - 6, y - 7, 8 + random() * 12, 4 + random() * 5, random(), 0, tau);
      c.fill();
    }
  const light = c.createLinearGradient(0, 0, 512, 0);
  for (const [x, color] of [
    [0, "#ffe6ad"],
    [0.14, "#fbe4ad"],
    [0.26, "#f9e2a300"],
    [0.74, "#f9e2a300"],
    [0.86, "#fbe4ad"],
    [1, "#ffe6ad"],
  ])
    light.addColorStop(x, color);
  c.fillStyle = light;
  c.fillRect(0, 0, 512, 512);
}
function face(parent, map) {
  const head = new T.Group();
  head.position.set(0, 0.005, -0.385);
  parent.add(head);
  const dome = spindle(
    [
      [-0.362, 0, 0.035, 0, 0],
      [-0.345, 0, 0.052, 0.058, 0.053],
      [-0.3, 0, 0.063, 0.095, 0.081],
      [-0.236, 0, 0.07, 0.121, 0.097],
      [-0.16, 0, 0.061, 0.127, 0.094],
      [-0.105, 0, 0.043, 0.096, 0.078],
      [0.08, 0, 0, 0.109, 0.081],
    ],
    0xffffff,
  );
  skin(head, [dome], map);
  const jaw = [
    oval(0, 0.012, -0.259, 0.108, 0.058, 0.102, 0xf8e1ad),
    oval(0, 0.03, -0.295, 0.1, 0.042, 0.078, 0x875332),
    oval(0, 0.043, -0.302, 0.1, 0.043, 0.077, 0xd6aa68),
  ];
  for (const s of [-1, 1])
    jaw.push(
      oval(s * 0.041, 0.08, -0.35, 0.008, 0.005, 0.009, 0x362b22),
      oval(s * 0.093, 0.082, -0.265, 0.034, 0.037, 0.044, 0xeac271),
      oval(s * 0.098, 0.082, -0.268, 0.031, 0.033, 0.039, 0x2a221c),
      oval(s * 0.104, 0.082, -0.27, 0.028, 0.027, 0.029, 0x905628),
      oval(s * 0.11, 0.083, -0.275, 0.024, 0.025, 0.023, 0x111923),
      oval(s * 0.125, 0.096, -0.284, 0.007, 0.007, 0.007, 0xfff6db),
    );
  skin(head, jaw);
  return head;
}
const blade = [
  [0.2, 0, -0.253, 0.109, 0.063],
  [0.3, -0.014, -0.283, 0.104, 0.063],
  [0.39, -0.032, -0.333, 0.093, 0.052],
  [0.52, -0.038, -0.34, 0.109, 0.041],
  [0.68, -0.058, -0.296, 0.097, 0.031],
  [0.82, -0.096, -0.195, 0.07, 0.024],
  [0.923, -0.14, -0.05, 0.034, 0.014],
  [0.95, -0.148, 0.004, 0, 0],
];
const rudder = [
  [0.132, 0, 0.244, 0.067, 0.038],
  [0.2, 0, 0.325, 0.083, 0.044],
  [0.28, -0.01, 0.406, 0.095, 0.041],
  [0.329, -0.021, 0.5, 0.079, 0.023],
  [0.315, -0.043, 0.567, 0.038, 0.019],
  [0.301, -0.06, 0.6, 0, 0],
];
function paddle(s, front) {
  return patch(16, 22, (u, v, phase) => {
    const [x, y, z, w, h] = profile(front ? blade : rudder, v),
      a = tau * u;
    const f = phase - v * 0.82 + s * 0.12;
    const swing = front ? 0.88 * Math.sin(f) - 0.16 : 0.34 * Math.cos(f) - 0.08;
    const r = x - 0.2;
    const dy = y - h * Math.cos(a) + r * Math.sin(swing);
    const dz = z + w * Math.sin(a) + v * (front ? 0.16 : 0.031) * Math.cos(f);
    return [s * (0.2 + r * Math.cos(swing)), dy, dz, 0xffffff, u, v];
  });
}
export function turtle(root) {
  const map = paint(512, 512, scales);
  carapace(root);
  const head = face(root, map);
  const paddles = [paddle(-1, true), paddle(1, true), paddle(-1, false), paddle(1, false)];
  const kick = skin(root, paddles, map, 10);
  skin(root, [
    spindle(
      [
        [0.41, 0, -0.029, 0.054, 0.039],
        [0.54, 0, -0.061, 0.031, 0.026],
        [0.64, 0.014, -0.07, 0, 0],
      ],
      0x9c863d,
      8,
    ),
  ]);
  return (phase) => {
    kick(phase);
    head.rotation.set(
      0.13 + 0.11 * Math.sin(phase - 0.9),
      0.25 * Math.sin(phase * (7 / 17)),
      0.065 * Math.cos(phase * (12 / 17)),
    );
  };
}

export function turtleBounds(ball, phase) {
  ball(0, 0, 0, 0.72);
  ball(0, 0.088, -0.58, 0.261);
  for (const s of [-1, 1]) {
    const [x, y, z] = paddle(s, true).point(0, 0.8, phase);
    ball(x, y, z, 0.52);
  }
}
