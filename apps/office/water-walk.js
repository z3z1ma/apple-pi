import { trails } from "./garden-plan.js";

// A walk, not a fly-through. Use the same floor, collision sweeps and stride
// counter as the player. Anticipate turns with the eyes, not with the feet.
const { atan2, hypot, min, max, sqrt } = Math;
const distance = (a, b) => hypot(a.x - b.x, a.z - b.z);
const ahead = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
export const waterStops = [
  [0, -10.75],
  ...trails.find((t) => t.cedar).points,
  [-24, -9.75],
  [-24, -11.2],
  [-28.75, -11.12],
];
function itinerary(roads) {
  const [[x0, z0], ...stops] = waterStops;
  const route = [{ x: x0, z: z0, s: 0 }];
  for (const [x, z] of stops) {
    const leg = roads.path(route.at(-1), { x, z });
    if (!leg.length) return;
    for (const p of leg) {
      const prev = route.at(-1);
      const length = distance(prev, p);
      if (length > 0.001) route.push({ ...p, s: prev.s + length });
    }
  }
  return route;
}
function at(route, s) {
  const i = route.findIndex((p) => p.s >= s);
  if (i < 0) return route.at(-1);
  if (i === 0) return route[0];
  const a = route[i - 1],
    b = route[i];
  return ahead(a, b, (s - a.s) / (b.s - a.s));
}
const smooth = (t) => {
  const k = min(1, max(0, t));
  return k * k * (3 - 2 * k);
};
function look(route, s, book) {
  const eye = at(route, s);
  const left = route.at(-1).s - s;
  // Follow the far bank on the bridge; look up to the fanlight on the
  // approach, then turn toward the open book rather than the back wall.
  const line = at(route, s + 3.25);
  const reveal = smooth((-eye.x - 11) / 7) * smooth((left - 7) / 6);
  const target = ahead(line, { x: -24, z: -10 }, 0.35 * reveal);
  const desk = smooth((3.7 - left) / 3.45);
  const aim = ahead(target, book, desk);
  const yaw = atan2(eye.x - aim.x, eye.z - aim.z);
  const pitch = -0.085 + 0.22 * reveal - 0.07 * smooth((eye.x + 13) / 4) - 0.38 * desk;
  return { yaw, pitch };
}
export function waterWalk(roads, book) {
  const route = itinerary(roads);
  if (!route) return;
  const total = route.at(-1).s;
  let speed = 0,
    s = 0;
  return {
    start: { ...route[0], ...look(route, 0, book) },
    advance(dt) {
      const remaining = total - s;
      const pace = 1.72 + 0.56 * smooth((remaining - 3) / 6);
      speed = min(speed + 3.4 * dt, pace, sqrt(remaining * 5.6));
      s = min(total, s + max(0.01, speed) * dt);
      return { ...at(route, s), ...look(route, s, book), progress: s / total, done: s >= total };
    },
  };
}
