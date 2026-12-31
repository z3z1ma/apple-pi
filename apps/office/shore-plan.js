import { ridge } from "./garden-ridge.js";

export const seaY = -0.85;
// The last four metres are a continuous boarded quay. The two level
// spans seat the breakwater and the long casting pier without a seam.
export const shoreline = [
  [-44, 80],
  [-41, 83],
  [-38, 85],
  [-28, 85],
  [-26, 84],
  [-23, 81],
  [-19, 79],
  [-14, 78],
  [-10, 78],
  [-5, 79],
  [1, 82],
  [7, 83],
  [13, 82],
  [27, 82],
  [31, 84],
  [35, 88],
  [39, 90],
  [45, 90],
  [49, 88],
  [53, 84],
  [57, 82],
  [60, 82],
];
export const shoreOutline = [[-44, 38], ...shoreline, [60, 38], [-44, 38]];
export function coast(x) {
  for (let i = 1; i < shoreline.length; i++) {
    const [b, t] = shoreline[i];
    if (x > b) continue;
    const [a, s] = shoreline[i - 1];
    return s + (Math.max(0, x - a) * (t - s)) / (b - a);
  }
  return shoreline.at(-1)[1];
}
export function ground(x, z) {
  return ridge(x) * Math.max(0, Math.min(1, (46 - z) / 8));
}

// Local shopfronts face +Z. Narrow lanes open between each block;
// the eastern end swings back around the headland.
const west = -Math.PI / 2;
export const shops = [
  [10, 49, 7, 6, 6.2, west],
  [10, 56.3, 6.7, 6, 3.7, west],
  [12, 65, 10, 7, 6, 0],
  [18, 50, 9, 6.5, 8.7, 0],
  [26, 50, 6.3, 7.4, 5.8, 0],
  [34.8, 49, 7, 6, 6.6, 0],
  [43.2, 51, 8.4, 8, 3.7, west],
  [26.6, 64, 6.6, 8.2, 6.3, west],
  [34, 64, 7.8, 8.2, 8.4, 0],
  [44, 65, 7, 6, 5.6, Math.PI],
  [51.3, 62, 6.4, 7.3, 3.8, 0],
];
export const stallRows = [49, 54, 62, 67];

export const planters = [
  [-41, 47, 1.2],
  [-41, 55, 1.44],
  [-41, 64, 0.93],
  [-41, 71, 1.29],
  [-34, 40.9, 1.31],
  [-24, 40.6, 0.95],
  [-15, 41, 1.53],
  [-6, 42, 1.13],
  [6, 42, 1.1],
  [14, 41, 0.87],
  [24, 40.6, 1.31],
  [33, 41, 1.17],
  [45, 41, 1.13],
  [53, 41, 1.28],
  [57.3, 48, 1.14],
  [57.3, 56, 1.32],
  [57.3, 65, 0.96],
  [57.3, 71, 1.43],
  [-40, 75, 1.1],
  [-26, 77.4, 0.9],
  [5, 75, 1.15],
  [12, 75.6, 0.9],
  [29, 76.6, 1.23],
  [36, 80.6, 1.48],
  [48, 81, 1.38],
  [54, 76, 0.96],
];
export const benches = [-37.7, -28.3, 7.93, 14.84, 26.18, 36, 48, 51.4];
