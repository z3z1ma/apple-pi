import { seaY } from "./shore-plan.js";

export const bounds = { minX: -240, maxX: 240, minZ: 99, maxZ: 510 };
export const berth = { x: 42, z: 99, yaw: Math.PI };

// Circular pilotage limits include the low rocks at the tide line.
// The crown of each isle carries a level clearing of radius .42 r.
// Both h (clearing) and peak (silhouette for framing) are above sea level.
function isle(id, name, x, z, r, h, peak) {
  return { id, name, x, z, r, h, peak, y: seaY + h };
}
export const islands = [
  isle("bell", "Bellflower Cay", -14, 184, 23, 7, 26.8),
  isle("cedar", "Cedar Spire", 143, 217, 34, 28, 56.4),
  isle("ember", "Ember Gate", -152, 239, 35, 14, 31),
  isle("glass", "Sea Glass Atoll", 66, 312, 27, 4, 22.3),
  isle("twin", "Twin Sisters", -67, 355, 30, 19, 54.5),
  isle("mist", "Veil of Mist", -175, 449, 39, 32, 43.6),
  isle("moon", "Moonrise Head", 152, 440, 41, 17, 37.6),
  isle("star", "Starwatch", -4, 463, 22, 10, 29.2),
];

export const banks = [
  { x: 52, z: 190 },
  { x: -89, z: 265 },
  { x: -153, z: 350 },
  { x: 2, z: 382 },
  { x: 149, z: 330 },
];
