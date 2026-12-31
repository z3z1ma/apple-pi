import * as T from "./graphics.js";
import { Model, tint } from "./avatar-model.js";
import { head } from "./avatar-hair.js";

const { sin, cos, abs, max } = Math;
const mix = T.MathUtils.lerp;
const ivory = "#fff0d8";
const ink = "#28273a";
const gold = "#e9ad62";
export function wardrobe(name) {
  let seed = 1213;
  for (const char of name) seed = Math.imul(seed ^ char.codePointAt(0), 16777619);
  const random = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  const choose = (...items) => items[Math.floor(random() * items.length)];
  const [coat, accent, pants] = choose(
    ["#246264", "#ffab5d", "#434252"],
    ["#ab4536", "#ffbf67", ink],
    ["#ecba62", "#774443", "#52546c"],
    ["#374160", "#e27858", "#986556"],
    ["#e8c8ac", "#437a72", "#344355"],
    ["#875572", "#ef9b80", ink],
    ["#87aa9e", "#f9d888", "#5c4350"],
    ["#6882a9", "#faa383", "#393653"],
    ["#e99678", "#2b5962", "#524762"],
  );
  const hair = choose(
    "#34283d",
    "#242237",
    "#453043",
    "#883e36",
    "#33485d",
    "#b26342",
    "#53578a",
    "#894159",
    "#c48e5b",
    "#35313e",
    "#4d3434",
    "#534462",
  );
  return {
    coat,
    accent,
    pants,
    hair,
    brow: tint(hair, 0.51).getStyle(),
    skin: choose("#efaa81", "#ffd2ab", "#fac099", "#b77051", "#e19872", "#ffcfb2"),
    eye: choose("#38807b", "#417090", "#925633", "#a04b54", "#74578d"),
    eyeHeight: 0.68 + random() * 0.44,
    smile: 379 + random() * 16,
    part: choose(1, -1),
    cut: choose(0, 1, 2, 3, 4, 5),
    accessory: choose(0, 1, 2, 3, 4),
    outfit: choose(0, 1, 2, 3),
    phase: random() * 100,
    width: 0.89 + random() * 0.21,
    height: 0.94 + random() * 0.13,
  };
}

function jacket(m, { coat, accent, outfit }) {
  const trim = tint(coat, 0.62);
  if (outfit === 0) {
    m.ball(trim, 0, 0.398, 0.089, 0.169, 0.101, 0.071);
    m.ball(coat, 0, 0.423, 0.098, 0.174, 0.092, 0.07);
    for (const s of [-1, 1]) {
      m.stroke(
        ivory,
        [
          [s * 0.04, 0.456, -0.083],
          [s * 0.044, 0.405, -0.105],
          [s * 0.046, 0.325 + s * 0.027, -0.126],
        ],
        0.003,
      );
      m.ball(gold, s * 0.046, 0.325 + s * 0.027, -0.126, 0.005, 0.011, 0.005);
    }
    return;
  }
  if (outfit === 1) {
    m.loft(trim, [
      [0.451, 0.082, 0.073],
      [0.485, 0.077, 0.072],
      [0.508, 0.077, 0.072],
      [0.508, 0.045, 0.045],
    ]);
    for (let i = 0; i < 3; i++) {
      const y = 0.183 + i * 0.032;
      m.loft([ivory, accent, ivory][i], [
        [y, 0.16, 0.105],
        [y + 0.018, 0.163, 0.109],
      ]);
    }
    return;
  }
  m.loft(ivory, [
    [0.23, 0.005, 0.008, -0.106],
    [0.367, 0.072, 0.025, -0.097],
    [0.447, 0.084, 0.032, -0.078],
    [0.49, 0.065, 0.066, -0.015],
  ]);
  for (const s of [-1, 1]) {
    m.stroke(
      trim,
      [
        [s * 0.071, 0.478, -0.044],
        [s * 0.091, 0.412, -0.09],
        [s * 0.044, 0.326, -0.12],
        [0, 0.213, -0.103],
      ],
      (t) => 0.024 * (1 - t ** 3),
      0.011,
    );
  }
  for (let i = 0; i < 4; i++) m.ball(gold, 0, 0.066 + i * 0.048, -0.112, 0.007, 0.007, 0.005);
  if (outfit === 3) {
    m.stroke(
      accent,
      [
        [0, 0.449, -0.104],
        [0, 0.366, -0.128],
        [0, 0.259, -0.117],
      ],
      (t) => 0.012 + 0.01 * t,
      0.005,
    );
    m.ball(accent, 0, 0.44, -0.108, 0.018, 0.019, 0.012);
  }
}
function torso(parent, style) {
  const { coat, skin, pants, accent } = style;
  const m = new Model();
  m.ball(pants, 0, 0.007, 0, 0.173, 0.095, 0.117);
  m.loft(coat, [
    [-0.02, 0.149, 0.103, 0, 0.5],
    [-0.018, 0.18, 0.124, 0, 0.65],
    [0.01, 0.187, 0.125],
    [0.046, 0.177, 0.116],
    [0.07, 0.183, 0.119],
    [0.156, 0.155, 0.1],
    [0.242, 0.16, 0.104],
    [0.332, 0.183, 0.114, -0.006],
    [0.398, 0.201, 0.105],
    [0.438, 0.193, 0.089],
    [0.473, 0.083, 0.077],
    [0.477, 0.047, 0.05],
  ]);
  m.loft(skin, [
    [0.455, 0.061, 0.056, 0, 0.68],
    [0.552, 0.049, 0.049, -0.007, 0.83],
    [0.599, 0.062, 0.054, -0.016, 0.62],
  ]);
  jacket(m, style);
  // Small enamel sunrise lapel pin.
  m.ball(accent, 0.116, 0.387, -0.092, 0.018, 0.018, 0.007);
  m.ball(ivory, 0.116, 0.39, -0.097, 0.009, 0.009, 0.004);
  return m.mesh(parent);
}

function leg(parent, s, { pants, accent }) {
  const a = new Model(),
    b = new Model(),
    c = new Model();
  a.loft(pants, [
    [-0.454, 0.026, 0.026],
    [-0.41, 0.064, 0.066],
    [-0.357, 0.069, 0.07],
    [-0.334, 0.066, 0.068],
    [-0.151, 0.087, 0.085],
    [-0.02, 0.094, 0.096],
    [0.042, 0.072, 0.071],
  ]);
  b.loft(pants, [
    [-0.389, 0.056, 0.063],
    [-0.35, 0.059, 0.064],
    [-0.314, 0.053, 0.057],
    [-0.276, 0.062, 0.064],
    [-0.132, 0.069, 0.072],
    [-0.06, 0.064, 0.067],
    [0, 0.065, 0.067],
    [0.041, 0.036, 0.034],
  ]);
  b.loft(tint(pants, 1.4), [
    [-0.383, 0.059, 0.067],
    [-0.352, 0.062, 0.068],
  ]);
  c.ball(ivory, 0, -0.059, -0.047, 0.063, 0.027, 0.137);
  c.ball(ink, 0, -0.036, -0.045, 0.06, 0.035, 0.133);
  c.ball(ink, 0, -0.011, 0, 0.056, 0.065, 0.077);
  c.ball(accent, 0, -0.018, -0.119, 0.056, 0.017, 0.047);
  for (let i = 0; i < 3; i++) c.ball(ivory, 0, 0.016 - i * 0.006, -0.065 - i * 0.014, 0.034, 0.005, 0.004);
  const thigh = a.mesh(parent),
    shin = b.mesh(thigh),
    shoe = c.mesh(shin);
  thigh.position.x = 0.084 * s;
  shin.position.y = -0.402;
  shoe.position.y = -0.402;
  return (hip, w, stride, beat) => {
    // Solve from ankle targets, so even halfway out of the chair feet stay grounded.
    const z = mix(-0.335 + s * 0.036, -0.202 * sin(beat) * stride * s, w);
    const lift = max(0, cos(beat) * s) * 0.07 * w * abs(stride);
    const dy = hip - 0.085 - lift;
    const bend = Math.acos(Math.min(1, Math.hypot(dy, z) / 0.804));
    thigh.rotation.x = Math.atan2(-z, dy) + bend;
    shin.rotation.x = -2 * bend;
    shoe.rotation.x = bend - Math.atan2(-z, dy);
  };
}
function arm(parent, s, { skin, coat, accent, outfit }) {
  const a = new Model(),
    b = new Model(),
    c = new Model();
  const trim = tint(coat, 0.7);
  a.loft(coat, [
    [-0.331, 0.018, 0.018],
    [-0.293, 0.062, 0.062],
    [-0.244, 0.071, 0.072],
    [-0.21, 0.065, 0.064],
    [-0.085, 0.074, 0.074],
    [0, 0.071, 0.072],
    [0.047, 0.053, 0.051],
    [0.066, 0.006, 0.006],
  ]);
  const rolled = outfit >= 2;
  b.loft(
    coat,
    [
      [-0.28, 0.042, 0.044],
      [-0.23, 0.059, 0.059],
      [-0.214, 0.064, 0.066],
      [-0.18, 0.059, 0.057],
      [-0.134, 0.066, 0.068],
      [-0.034, 0.071, 0.071],
      [0.016, 0.058, 0.057],
      [0.051, 0.02, 0.02],
    ].filter(([y]) => !rolled || y >= -0.134),
  );
  const cuff = rolled ? -0.132 : -0.275;
  const r = rolled ? 0.069 : 0.047;
  b.loft(rolled ? ivory : trim, [
    [cuff - 0.011, r * 0.58, r * 0.58, 0, 0.6],
    [cuff - 0.01, r, r],
    [cuff + 0.026, r + 0.002, r + 0.002],
  ]);
  b.loft(skin, [
    [-0.291, 0.03, 0.028],
    [-0.251, 0.032, 0.032],
    [-0.13, 0.047, 0.046],
  ]);
  if (s === 1) {
    b.loft(ink, [
      [-0.293, 0.037, 0.036],
      [-0.27, 0.037, 0.036],
    ]);
    b.ball(accent, 0, -0.281, -0.034, 0.016, 0.016, 0.005);
  }
  c.ball(skin, 0, -0.039, 0, 0.043, 0.057, 0.024);
  c.ball(skin, -s * 0.034, -0.052, 0.009, 0.016, 0.037, 0.013);
  for (let i = 0; i < 4; i++)
    c.ball(skin, (i - 1.5) * 0.019, -0.097 + 0.005 * abs(1 - i), 0.004, 0.01, 0.042 - 0.004 * abs(i - 1), 0.012);
  const upper = a.mesh(parent),
    lower = b.mesh(parent),
    hand = c.mesh(parent);
  const shoulder = new T.Vector3(s * 0.186, 0.398, 0);
  const shoulderPos = new T.Vector3(),
    delta = new T.Vector3();
  const elbow = new T.Vector3(),
    palm = new T.Vector3(),
    down = new T.Vector3(0, -1, 0);
  function link(bone, start, end) {
    bone.position.copy(start);
    delta.subVectors(end, start);
    bone.scale.y = delta.length() / 0.287;
    bone.quaternion.setFromUnitVectors(down, delta.normalize());
  }
  return (hip, body, t, work, w, swing, pose) => {
    // Lift over the edge of the desk before drawing the hands back to rest.
    const reach = work * (1 - w);
    const arc = 4 * reach * (1 - reach);
    const rest = (1 - work) * (1 - w);
    const tap = work * max(0, sin(t * 1.7 + s) * 1.5) * sin(t * 18 + s * 7);
    shoulderPos.copy(shoulder).multiply(body.scale).applyQuaternion(body.quaternion).add(body.position);
    elbow.set(
      s * 0.219,
      mix(0.755, hip + 0.121, w) - 0.021 * rest,
      mix(-0.067 + 0.097 * rest, -0.031 + s * swing * 0.085, w),
    );
    palm.set(
      s * (mix(0.113 + work * 0.015 * sin(t * 3 + s), 0.225, w) - 0.046 * rest + 0.036 * arc),
      mix(0.808 + 0.009 * tap, hip - 0.143 + 0.019 * abs(swing), w) - 0.145 * rest + 0.122 * arc,
      mix(-0.331 - 0.016 * tap, -0.088 + s * swing * 0.176, w) + 0.219 * rest + 0.031 * arc,
    );
    const grip = s === 1 ? pose?.right : pose?.left;
    if (grip) {
      elbow.lerp(grip.elbow, grip.weight);
      palm.lerp(grip.wrist, grip.weight);
    }
    link(upper, shoulderPos, elbow);
    link(lower, elbow, palm);
    hand.position.copy(palm);
    hand.rotation.set(
      mix(1.422 + 0.088 * tap, 0.19 - s * swing * 0.29, w),
      s * (mix(0.179, 1.25, w) + 0.074 * rest),
      0,
    );
    if (grip) hand.quaternion.slerp(grip.rotation, grip.weight);
  };
}

export function avatar(seedString) {
  const style = wardrobe(seedString);
  const group = new T.Group();
  const hips = new T.Group();
  group.add(hips);
  const body = torso(group, style);
  const { scalp, blink } = head(body, style);
  scalp.position.set(0, 0.657, -0.03);
  body.scale.set(style.width, style.height, 1);
  scalp.scale.set(1 / style.width, 1 / style.height, 1);
  const legs = [-1, 1].map((s) => leg(hips, s, style));
  const arms = [-1, 1].map((s) => arm(group, s, style));
  let previous, work;
  function expression(t, pose) {
    const glance = sin(t * 0.58) * max(0, sin(t * 0.31)) ** 3;
    scalp.rotation.set(
      -0.071 + 0.044 * sin(t * 1.19) + 0.105 * work,
      -0.046 * sin(t * 1.42) + (0.53 - 0.39 * work) * glance,
      0.036 * sin(t * 0.87),
    );
    if (pose) {
      scalp.rotation.y += pose.look ?? 0;
      scalp.rotation.x += pose.nod ?? 0;
    }
    blink(t % 4.37 < 0.13 || t % 11.13 < 0.1);
  }
  function update(seconds, working = false, walking = 0, stride = 1, pose) {
    const t = seconds + style.phase;
    const w = walking;
    const target = Number(working);
    const elapsed = seconds - (previous ?? seconds);
    work = elapsed > 0 ? mix(work, target, Math.min(1, elapsed * 6)) : target;
    previous = seconds;
    const beat = pose?.beat ?? t * 6;
    const swing = sin(beat) * stride;
    const hip = mix(0.546, 0.88 - 0.024 * swing * swing, w);
    const breathing = sin(t * 1.69);
    hips.position.y = hip;
    body.position.set(0.011 * cos(beat) * w * stride, hip + 0.003 * breathing, 0);
    body.rotation.set(mix(0.035 - 0.16 * work, -0.045, w) + 0.009 * breathing, 0.082 * swing * w, 0.01 * sin(t));
    expression(t, pose);
    for (const move of legs) move(hip, w, stride, beat);
    for (const move of arms) move(hip, body, t, work, w, swing, pose);
  }
  update(0);
  previous = undefined;
  return { group, update };
}
