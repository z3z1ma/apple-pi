import { islands } from "./voyage-plan.js";

// All village builders and walkers use metres relative to the plaza.
// Match the crown already charted by Petrel, not a second map origin.
const { x, y, z } = islands.find((isle) => isle.id === "bell");
export const origin = { x, y, z };
export const radius = 16.8;
export const spawn = { x: 0, z: -14.7, yaw: Math.PI };
export const instrument = { x: 0, z: 1 };
export const blocks = [];
