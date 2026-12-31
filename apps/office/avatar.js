import { cloth } from "./avatar-cloth.js";
import { torso } from "./avatar-tailor.js";
import * as T from "./graphics.js";
import { Model, tint } from "./avatar-model.js";
import { head } from "./avatar-hair.js";

const { sin, cos, abs, max } = Math;
const { lerp: mix, smoothstep } = T.MathUtils;
const ivory = "#fff0d8";
const ink = "#28273a";
export function appearance(id, style) {
  return style ? `${id}:${style}` : id;
}
export function wardrobe(name) {
  return identity(name, true);
}
function identity(name, colleague) {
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
  const style = {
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
    tempo: 0.83 + random() * 0.34,
    lean: random(),
    stance: choose(1, -1),
  };
  if (!colleague) return style;
  // Additions go last: keep every existing colleague's palette, cut and gait.
  return {
    ...style,
    brooch: choose(0, 1, 2, 3),
    fabric: choose(1, 2, 3, 4),
    features: {
      eyeSpan: 69 + random() * 9,
      eyeWidth: 0.86 + random() * 0.21,
      eyeTilt: -0.14 + random() * 0.27,
      cheek: -0.054 + random() * 0.108,
      brow: choose(0, 1, 2, 3),
      lips: 0.78 + random() * 0.41,
      iris: 0.88 + random() * 0.16,
      lock: random(),
      curl: random(),
      frame: choose(0, 1, 2),
    },
  };
}

function swatch(value) {
  return typeof value === "string" && /^#[a-f0-9]{6}$/i.test(value);
}

// The mirror may change cosmetics, never the rig's motion or the seed of
// any other actor. Only player avatars request a bespoke cut of cloth.
export function dressing(seedString, look = {}) {
  const style = { ...identity(seedString, false), fabric: 0, shoes: ink, brooch: 0 };
  for (const key of ["coat", "accent", "pants", "shoes", "skin", "eye", "hair"]) {
    if (swatch(look[key])) style[key] = look[key];
  }
  for (const [key, count] of Object.entries({ cut: 6, outfit: 4, accessory: 5, fabric: 5, brooch: 5 })) {
    const n = look[key];
    if (Number.isInteger(n) && n >= 0 && n < count) style[key] = n;
  }
  if (Number.isFinite(look.height)) style.height = T.MathUtils.clamp(look.height, 0.94, 1.07);
  if (Number.isFinite(look.width)) style.width = T.MathUtils.clamp(look.width, 0.89, 1.1);
  style.brow = tint(style.hair, 0.51).getStyle();
  return style;
}

function leg(parent, s, { pants, accent, outfit, stance, shoes = ink }) {
  const a = new Model(),
    b = new Model(),
    c = new Model();
  a.loft(pants, [
    [-0.454, 0.026, 0.026],
    [-0.41, 0.064, 0.066],
    [-0.357, 0.069, 0.07],
    [-0.334, 0.066, 0.068],
    [-0.151, 0.082, 0.07],
    [-0.042, 0.085, 0.081],
    [0.016, 0.075, 0.071],
    [0.055, 0.062, 0.052],
    [0.071, 0.015, 0.012],
  ]);
  const cuff = outfit === 0 ? 0.071 : 0.056;
  b.loft(pants, [
    [-0.389, cuff, cuff + 0.006],
    [-0.35, cuff + 0.003, cuff + 0.008],
    [-0.314, cuff - 0.003, cuff + 0.002],
    [-0.276, 0.062, 0.064],
    [-0.132, 0.069, 0.072],
    [-0.06, 0.064, 0.067],
    [0, 0.065, 0.067],
    [0.041, 0.036, 0.034],
  ]);
  b.loft(tint(pants, 1.4), [
    [-0.39, 0.04, 0.04, 0, 0.4],
    [-0.389, cuff + 0.002, cuff + 0.009],
    [-0.362, cuff + 0.006, cuff + 0.011],
  ]);
  c.loft(ivory, [
    [-0.086, 0, 0, -0.046, 0.45],
    [-0.086, 0.059, 0.128, -0.046, 0.7],
    [-0.08, 0.064, 0.136, -0.046],
    [-0.06, 0.064, 0.136, -0.046],
    [-0.057, 0.055, 0.123, -0.046],
  ]);
  c.loft(shoes, [
    [-0.062, 0.062, 0.131, -0.046],
    [-0.041, 0.062, 0.134, -0.046],
    [-0.019, 0.055, 0.111, -0.038],
  ]);
  c.ball(shoes, 0, -0.036, -0.045, 0.06, 0.035, 0.133);
  c.ball(shoes, 0, -0.011, 0, 0.056, 0.065, 0.077);
  c.ball(outfit === 3 ? shoes : accent, 0, -0.025, -0.119, 0.048, 0.023, 0.047);
  c.stroke(
    accent,
    [
      [s * 0.045, -0.013, 0.029],
      [s * 0.061, -0.032, -0.037],
      [s * 0.05, -0.042, -0.117],
    ],
    0.006,
    0.006,
    [0, 1, 0],
  );
  for (let i = 0; i < 3; i++) c.ball(ivory, 0, 0.016 - i * 0.006, -0.065 - i * 0.014, 0.034, 0.005, 0.004);
  const thigh = a.mesh(parent),
    shin = b.mesh(thigh),
    shoe = c.mesh(shin);
  thigh.position.x = 0.084 * s;
  shin.position.y = -0.402;
  shoe.position.y = -0.402;
  return (hip, w, stride, beat, elevation) => {
    // Solve from ankle targets, so even halfway out of the chair feet stay grounded.
    const phase = sin(beat) * s;
    const step = phase * (0.82 + 0.18 * phase * phase);
    const z = mix(-0.39 + s * stance * 0.039, -0.211 * step * stride, w);
    const lift = max(0, cos(beat) * s) * 0.07 * w * abs(stride);
    const dy = hip - 0.086 - lift;
    const bend = Math.acos(Math.min(1, Math.hypot(dy, z) / 0.804));
    thigh.rotation.x = Math.atan2(-z, dy) + bend;
    shin.rotation.x = -2 * bend;
    shoe.rotation.x = bend - Math.atan2(-z, dy) + lift * phase * 1.9;
    shoe.rotation.y = -s * (0.109 - 0.047 * w);
    // A slightly higher cushion shouldn't leave both soles hanging in midair.
    shin.scale.y = 1 + elevation / 0.402;
    shoe.scale.y = 1 / shin.scale.y;
  };
}
function upperSleeve(a, sleeve, outfit, accent, textile, fitted, agent) {
  a.loft(
    sleeve,
    [
      [-0.331, 0.005, 0.005],
      [-0.293, 0.057, 0.057],
      [-0.244, 0.071, 0.072],
      [-0.21, 0.065, 0.064],
      [-0.101, 0.07, 0.07],
      [-0.085, 0.074, 0.074],
      [0, 0.071, 0.072],
      ...(fitted
        ? [
            [0.026, 0.066, 0.066],
            [0.044, 0.054, 0.053],
            [0.06, 0.033, 0.03],
          ]
        : [[0.047, 0.053, 0.051]]),
      agent ? [0.066, 0, 0] : [0.066, 0.006, 0.006],
    ],
    0,
    fitted ? 24 : 12,
    textile.upper,
  );
  if (outfit === 0 || outfit === 1) {
    const band = outfit === 0 ? accent : ivory;
    a.loft(band, [
      [-0.158, 0.07, 0.07],
      [-0.12, 0.074, 0.074],
    ]);
    a.loft(outfit === 0 ? ivory : accent, [
      [-0.184, 0.069, 0.069],
      [-0.17, 0.07, 0.07],
    ]);
  }
}
function wrist(b, s, outfit, accent) {
  if (outfit === 3) {
    b.loft(ivory, [
      [-0.286, 0.026, 0.026],
      [-0.285, 0.043, 0.043],
      [-0.27, 0.045, 0.045],
    ]);
    b.ball("#e2ac6b", s * 0.046, -0.252, 0, 0.007, 0.007, 0.007);
  }
  if (s === 1 && outfit !== 3) {
    b.loft(ink, [
      [-0.293, 0.037, 0.036],
      [-0.27, 0.037, 0.036],
    ]);
    b.ball(accent, 0, -0.281, -0.037, 0.016, 0.016, 0.006);
    b.ball(ink, 0, -0.281, -0.042, 0.012, 0.012, 0.003);
    b.stroke(
      ivory,
      [
        [0, -0.29, -0.045],
        [0, -0.281, -0.045],
        [0.006, -0.279, -0.045],
      ],
      0.001,
    );
  }
}
function makeArm(parent, s, { skin, coat, accent, outfit, cloth, player }) {
  const rolled = outfit === 2;
  const textile = rolled ? {} : (cloth ?? {});
  const a = new Model(),
    b = new Model(),
    c = new Model();
  const trim = tint(coat, 0.7);
  const sleeve = rolled ? ivory : coat;
  upperSleeve(a, sleeve, outfit, accent, textile, !!cloth, !player);
  b.loft(
    sleeve,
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
    0,
    12,
    textile.lower,
  );
  const cuff = rolled ? -0.132 : -0.264;
  const r = rolled ? 0.069 : 0.047;
  b.loft(rolled ? tint(ivory, 0.8) : trim, [
    [cuff - 0.011, 0.027, 0.027, 0, 0.6],
    [cuff - 0.01, r, r],
    [cuff + 0.026, r + 0.004, r + 0.004],
    [cuff + 0.028, r - 0.004, r - 0.004],
  ]);
  b.loft(skin, [
    [-0.301, 0.016, 0.015],
    [-0.288, 0.03, 0.028],
    [-0.251, 0.032, 0.032],
    [-0.13, 0.047, 0.046],
  ]);
  wrist(b, s, outfit, accent);
  c.ball(skin, 0, -0.004, 0, 0.028, 0.028, 0.024, 8);
  c.ball(skin, 0, -0.039, 0, 0.042, 0.057, 0.022);
  c.ball(skin, -s * 0.035, -0.052, 0.008, 0.014, 0.037, 0.013);
  for (let i = 0; i < 4; i++)
    c.ball(
      skin,
      (i - 1.5) * 0.018,
      -0.096 + 0.005 * abs(1.5 - s * 0.5 - i),
      0.005,
      0.0097,
      0.04 - 0.004 * abs(i - 1),
      0.011,
    );
  const upper = a.mesh(parent, textile.map),
    lower = b.mesh(parent, textile.map),
    hand = c.mesh(parent);
  return { upper, lower, hand };
}
function arm(parent, s, style) {
  const { tempo } = style;
  const { upper, lower, hand } = makeArm(parent, s, style);
  const shoulder = new T.Vector3(s * 0.18, 0.398, 0);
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
    // A cluster of keystrokes, a pause to read, sometimes a reach to the mouse.
    const mouse = s === 1 ? reach * smoothstep(sin(t * 0.61 * tempo), 0.59, 0.86) : 0;
    const tap = (reach - mouse) * max(0, sin(t * 1.7 * tempo + s)) * sin(t * 22 * tempo + s * 7);
    const lift = mouse * (1 - mouse);
    shoulderPos.copy(shoulder).multiply(body.scale).applyQuaternion(body.quaternion).add(body.position);
    elbow.set(
      s * (0.223 + mouse * 0.034 + 0.017 * w),
      mix(0.816, hip + 0.124, w) - 0.078 * rest + w * (1 - w) * 0.104,
      mix(-0.071 + 0.09 * rest, 0.005 + s * swing * 0.091, w),
    );
    palm.set(
      s * (mix(0.104 + (reach - mouse) * 0.019 * sin(t * 3 + s), 0.239, w) - 0.031 * rest + 0.036 * arc) +
        0.193 * mouse,
      mix(0.813 + 0.006 * tap, hip - 0.143 + 0.026 * abs(swing), w) -
        0.148 * rest +
        0.182 * w * (1 - w) +
        0.122 * arc +
        0.011 * mouse +
        0.116 * lift,
      mix(-0.327 - 0.011 * tap, -0.083 + s * swing * 0.186, w) + 0.195 * rest + 0.061 * arc - 0.026 * mouse,
    );
    const grip = s === 1 ? pose?.right : pose?.left;
    if (grip) {
      elbow.lerp(grip.elbow, grip.weight);
      palm.lerp(grip.wrist, grip.weight);
      // Arc the fingers clear of the near edge on the way back to the lap.
      palm.y += 0.21 * (1 - w) * grip.weight * (1 - grip.weight);
    }
    link(upper, shoulderPos, elbow);
    link(lower, elbow, palm);
    hand.position.copy(palm);
    hand.rotation.set(
      mix(1.418 + 0.04 * tap, 0.19 - s * swing * 0.29, w),
      s * (mix(0.155, 1.25, w) + 0.074 * rest) - 0.193 * mouse,
      0,
      "YXZ",
    );
    if (grip) hand.quaternion.slerp(grip.rotation, grip.weight);
  };
}

// The same sitter as on the floor. Only the portrait gets fine weave,
// denser facial contours for gaze and individual wisps of hair.
export function closeup(seedString) {
  return rig({ ...wardrobe(seedString), closeup: true });
}

export function traveler(seedString) {
  const style = wardrobe(seedString);
  return { ...rig({ ...style, pack: true }), style };
}

export function avatar(seedString, look) {
  return rig(look ? { ...dressing(seedString, look), player: true } : wardrobe(seedString));
}

function rig(style) {
  if (style.player || style.closeup) style.cloth = cloth(style);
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
  function expression(t, pose, pitch, w) {
    const { attention = 0, twist = 0, look = 0, nod = 0, tilt = 0, smile = 0, eyesOpen = false } = pose;
    const idle = 1 - attention;
    const glance = sin(t * 0.58) * max(0, sin(t * 0.31)) ** 3;
    scalp.rotation.set(
      -pitch + idle * (-0.045 + 0.034 * sin(t * 1.19) - 0.146 * work * smoothstep(cos(t * 1.27), 0.64, 1)),
      idle * (-0.046 * sin(t * 1.42) + (0.53 - 0.39 * work) * glance),
      0.037 * sin(t * 0.87) + (1 - w) * style.stance * 0.041 * (1 - work),
    );
    body.rotation.y += twist;
    scalp.rotation.y += look;
    scalp.rotation.x += nod;
    scalp.rotation.z += tilt;
    blink(!eyesOpen && (t % 4.37 < 0.13 || t % 11.13 < 0.1), smile, pose, t);
  }
  function update(seconds, working, walking = 0, stride = 0, pose = {}) {
    const t = seconds + style.phase;
    const w = walking;
    const target = Number(!!working);
    const elapsed = seconds - (previous ?? seconds);
    work = elapsed > 0 ? mix(work, target, Math.min(1, elapsed * 6)) : target;
    previous = seconds;
    const { beat = t * 6, elevation = 0 } = pose;
    const swing = sin(beat) * stride;
    const hip = mix(0.556, 0.879 - 0.028 * swing * swing, w);
    const breathing = sin(t * 1.69 * style.tempo);
    const shift = style.stance * sin(0.54 * t * style.tempo);
    const lean = 0.038 + 0.045 * style.lean + work * (0.061 + style.lean * 0.027) + 0.01 * breathing;
    const pitch = mix(-lean, -0.018 - 0.056 * stride, w) - 0.092 * w * (1 - w);
    hips.position.y = hip;
    body.position.set(0.011 * cos(beat) * w * stride, hip + 0.002 * breathing, 0);
    body.rotation.set(pitch, mix(shift * 0.063, -0.102 * swing, w), 0.011 * sin(t) + 0.027 * shift * (1 - work));
    expression(t, pose, pitch, w);
    for (const move of legs) move(hip, w, stride, beat, (1 - w) * elevation);
    for (const move of arms) move(hip, body, t, work, w, swing, pose);
  }
  update(0);
  previous = undefined;
  function dispose() {
    group.removeFromParent();
    const maps = new Set();
    group.traverse((part) => {
      if (!part.isMesh) return;
      part.geometry.dispose();
      if (part.material.map) maps.add(part.material.map);
      part.material.dispose();
    });
    for (const map of maps) map.dispose();
  }
  return { group, body, update, dispose };
}
