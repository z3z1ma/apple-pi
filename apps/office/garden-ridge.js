// The east lawn rises as a single inclined plane: visitors can step off
// the mosaic anywhere and explore the orchards on either side.
export const ridgeY = 1.2,
  foot = 37,
  crest = 44,
  east = 67;
export const incline = ridgeY / (crest - foot);
export function ridge(x) {
  return Math.min(ridgeY, Math.max(0, (x - foot) * incline));
}

// Above the foot of the hill are two planes. Clip the camera's boom
// against each only on its own side of the crease. The level ground
// beneath the foot is already clipped by traffic.
export const clearance = 0.175;
function descending(drop, at, end) {
  return drop < 0 && at >= 0 && at < end;
}
export function ridgeClip(p, d, t) {
  if (Math.max(p.x, p.x + d.x * t) < foot) return t;
  const drop = d.y - incline * d.x;
  const atSlope = (clearance + (p.x - foot) * incline - p.y) / drop;
  if (descending(drop, atSlope, t)) {
    const x = p.x + d.x * atSlope;
    if (x >= foot && x <= crest) return atSlope;
  }
  const atTop = (ridgeY + clearance - p.y) / d.y;
  if (descending(d.y, atTop, t) && p.x + d.x * atTop >= crest) return atTop;
  return t;
}

export const orchardTrees = [
  [44, 34, 1.34, "green"],
  [50, 35, 1.42, "pink"],
  [56, 33.7, 0.94, "green"],
  [62, 36, 1.5, "green"],
  [65, 33.8, 0.89, "red"],
  [45, 21.8, 0.85, "pink"],
  [50, 28, 1.1, "green"],
  [53.8, 30.6, 0.81, "red"],
  [59, 22.28, 0.93, "pink"],
  [64, 23.55, 0.63, "green"],
];

export const terraceBuds = [
  [37.74, 2.42, 1.2],
  [40.9, 2.42, 0.84],
  [44.2, 2.42, 1.18],
  [42, 15.97, 0.88],
  [52.57, 16.12, 0.88],
  [57.43, 16.12, 0.88],
  [63.8, 19.8, 0.84],
  [42, 28.59, 0.87],
  [53.53, 23.72, 0.88],
];
