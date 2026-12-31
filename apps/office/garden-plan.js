import { ground as shore } from "./shore-plan.js";
import { harborGate } from "./littoral.js";
import { altitude, mountainBounds } from "./highland.js";
import { foot, ridge } from "./garden-ridge.js";
import { deckY, onDeck } from "./promenade-plan.js";
import * as T from "./graphics.js";
// In metres, shared with the printed map. The collar of each front walk
// tucks under the threshold. The two long alleys pass through the chimes.
const west = [
  [0, -7.8],
  [-2.3, -7.3],
  [-5.8, -6.95],
  [-9.2, -5.7],
  [-12, -4.1],
  [-14.1, -3.7],
  [-18, -4.45],
  [-21.7, -5.85],
  [-24, -8],
];
export const trails = [
  { points: west, width: 2.38, cedar: true },
  {
    points: [
      [0, -10],
      [0, -6.8],
      [0, 0],
      [0, 7.6],
      [0, 10],
    ],
    width: 3.8,
  },
  {
    points: [
      [-43, 0],
      [-36, -1.4],
      [-29, -1],
      [-24, 0.5],
      [-18, 0.32],
      [-13, -0.1],
      [-7, 0.38],
      [0, 0],
      [7, -0.25],
      [14, 0.6],
      [20, -0.25],
      [26, 0.48],
      [35, 0.05],
      [43, 0],
    ],
    width: 3.1,
  },
  {
    points: [
      [-24, -10],
      [-24, -7.65],
      [-23.1, -4.6],
      [-24, 0.5],
      [-25, 5],
      [-24, 8],
      [-24, 10],
    ],
    width: 3.12,
  },
  {
    points: [
      [24, -10],
      [24, -7.7],
      [25, -3.9],
      [24, 0.3],
      [22.9, 4.2],
      [24, 8],
      [24, 10],
    ],
    width: 3.12,
  },
  {
    points: [
      [0, -8],
      [4, -7.6],
      [8, -7.2],
      [15, -3.2],
      [19, -4],
      [24, -7.7],
    ],
    width: 2.14,
  },
  {
    points: [
      [0, 8],
      [-5, 7.68],
      [-10, 6.7],
      [-15, 4.4],
      [-20, 6.15],
      [-24, 8],
    ],
    width: 2.35,
  },
  {
    points: [
      [0, 8],
      [6, 7.3],
      [11, 5],
      [16, 6],
      [19, 6.5],
      [24, 8],
    ],
    width: 1.95,
  },
];
for (const s of [-1, 1]) {
  trails.push({
    points: [
      [-37, 24 * s],
      [-35, 28 * s],
      [-28, 30 * s],
      [-20, 28 * s],
      [-11, 28 * s],
      [0, 31 * s],
      [12, 28 * s],
      [25, 29 * s],
      [35, 27 * s],
      [37, 23 * s],
    ],
    width: 2.4,
  });
  for (const side of [-1, 1]) {
    const path = (points, width) => trails.push({ points: points.map(([x, z]) => [side * x, s * z]), width });
    path(
      [
        [13, 0],
        [12, 4],
        [11.7, 10],
        [12, 17],
        [12.5, 23],
        [11.5, 28],
      ],
      2.5,
    );
    path(
      [
        [9, 17],
        [15, 17],
      ],
      2.68,
    );
    path(
      [
        [33, 17],
        [36.5, 17],
      ],
      2.56,
    );
    path(
      [
        [24, 7.7],
        [29, 5.7],
        [34, 6.4],
        [37, 10],
      ],
      2.1,
    );
    path(
      [
        [35, 0],
        [37, 9],
        [36.3, 17],
        [37, 24],
      ],
      2.44,
    );
  }
}

// Both wings have doors. Branch out of the side alleys, up the
// embankment, and around the trees to the east overlook.
for (const s of [-1, 1]) {
  const walk = (points, width) => trails.push({ points: points.map(([x, z]) => [x, z * s]), width, edged: true });
  walk(
    [
      [36, 17],
      [41, 17.6],
      [46, 18.6],
      [51, 18.4],
      [55, 17.7],
      [60, 18.5],
      [64.8, 17.8],
      [65.55, 13],
      [65.55, 0],
    ],
    2.12,
  );
  walk(
    [
      [55, 15],
      [55, 18],
      [55, 22],
      [57, 26],
      [61.7, 28],
      [65.5, 27],
    ],
    2.48,
  );
  walk(
    [
      [35, 27],
      [41, 27],
      [47, 25],
      [52, 22.5],
      [55, 22],
    ],
    2.4,
  );
}

export function curve(points, closed = false) {
  return new T.CatmullRomCurve3(
    points.map(([x, z]) => new T.Vector3(x, 0, z)),
    closed,
  );
}
export const bridge = curve(trails[0].points);
export const centres = bridge.getSpacedPoints(104);
export const landing = { half: 2, start: 2, end: 8.54 };
// Leave the entire footprint clear, not just the roots: at water level
// even a few leaves or the shoulder of a stone can poke through a plank.
export function nearDeck(x, z, margin) {
  if (onRamp(x, z, margin)) return true;
  const { half, start, end } = landing;
  return (
    (Math.abs(x) < half + margin && Math.abs(z) > start - margin && Math.abs(z) < end + margin) ||
    nearWalk(x, z, margin + 0.06)
  );
}
export function nearWalk(x, z, margin = 0) {
  if (z > 0) return false;
  return centres.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 <= (trails[0].width / 2 + margin + 1e-7) ** 2);
}
export const rampCentres = [-24, 0, 24];
export const rampRun = 5,
  rampFoot = -39,
  rampHalf = 2;
export function onRamp(x, z, margin = 0) {
  return (
    x >= rampFoot - rampRun - margin &&
    x <= rampFoot + margin &&
    rampCentres.some((c) => Math.abs(z - c) <= rampHalf + margin)
  );
}
export function rampHeight(x) {
  return deckY * Math.max(0, Math.min(1, (rampFoot - x) / rampRun));
}
// The arch is a cosine in world X, not distance along the centre line:
// the shoes and every swept timber share the same surface on the bends.
function bridgeHeight(x, z) {
  if (x <= -10 || x >= -2 || z <= -9.65 || z >= -2.45 || !nearWalk(x, z)) return 0;
  return 0.31 * (1 + Math.cos(((x + 6) * Math.PI) / 4));
}

export function ground(x, z) {
  if (z > harborGate.z) return shore(x, z);
  if (z < mountainBounds.south) return altitude(x, z);
  if (x > foot) return ridge(x);
  if (x <= rampFoot - rampRun) return onDeck(x, z) ? deckY : 0;
  if (onRamp(x, z)) return rampHeight(x);
  return bridgeHeight(x, z);
}

export const basins = [
  {
    x: -5.95,
    z: -4.1,
    outline: [
      [-1.82, -4.8],
      [-2.54, -7.55],
      [-4.8, -8.65],
      [-7, -8.7],
      [-9.1, -7.1],
      [-10.2, -5.4],
      [-9.7, -3],
      [-8.3, -1.72],
      [-6.1, -1.98],
      [-3.1, -1.77],
      [-2, -2.95],
    ],
  },
  {
    x: -16.55,
    z: -6.87,
    outline: [
      [-13.38, -6.42],
      [-14.2, -8.43],
      [-17.4, -8.67],
      [-18.95, -8.12],
      [-20.7, -7.92],
      [-19.8, -6.25],
      [-17.85, -5.08],
      [-16, -5.5],
      [-14.5, -4.87],
    ],
  },
  {
    x: 5.6,
    z: -4.55,
    outline: [
      [1.86, -4.8],
      [2.47, -6.47],
      [4.25, -6.38],
      [6.63, -6.53],
      [9.61, -5.16],
      [10, -3.1],
      [8.43, -2],
      [5.84, -2.59],
      [3.46, -2.02],
    ],
  },
  {
    x: -5.66,
    z: 4.28,
    outline: [
      [-1.86, 4.2],
      [-2.55, 2.2],
      [-5.48, 2.46],
      [-8.4, 2.03],
      [-10.13, 3.1],
      [-9.02, 5.45],
      [-6.95, 6.25],
      [-4.17, 6.87],
      [-2.57, 6.16],
    ],
  },
  {
    x: 5.18,
    z: 4.15,
    outline: [
      [1.82, 4],
      [2.58, 2.24],
      [4.48, 2.07],
      [6.1, 1.51],
      [8.47, 2.15],
      [9.7, 3.64],
      [7.4, 5.78],
      [5.36, 5.98],
      [3.68, 6.7],
      [2.3, 6.26],
    ],
  },
];

export const grove = [
  [-9.8, -3.3, 0.91, "pink"],
  [-13.61, -7.85, 0.72, "red"],
  [-19.8, -2.04, 0.87, "green"],
  [-28.59, -4.74, 0.76, "pink"],
  [-31.7, -7.86, 0.49, "green"],
  [-34.35, -3.22, 0.82, "red"],
  [7.38, -2.12, 0.78, "pink"],
  [14.34, -6.08, 0.91, "green"],
  [18.84, -6.55, 0.76, "red"],
  [19.48, -2.37, 0.69, "green"],
  [28.18, -4.35, 0.73, "green"],
  [31.86, -3.12, 1.23, "pink"],
  [35, -8.5, 0.78, "green"],
  [3.91, 6.48, 0.84, "pink"],
  [10.28, 2.67, 0.73, "green"],
  [14.76, 7.34, 0.91, "red"],
  [18.42, 3.27, 0.92, "green"],
  [31.86, 3.61, 0.92, "green"],
  [32.74, 8.16, 0.58, "red"],
  [34.3, 3.13, 1.1, "green"],
  [-6.96, 6.24, 0.97, "pink"],
  [-14.27, 7.23, 0.96, "pink"],
  [-17.91, 2.34, 0.72, "green"],
  [-19.66, 7.88, 0.68, "green"],
  [-28.66, 2.31, 0.91, "red"],
  [-31.27, 7.74, 0.64, "green"],
  [-34.21, 4.51, 0.88, "green"],
];
export const waterfall = { x: -17.8, z: -7.7 };
