// Positions denote the tabletop centre. The reserved rectangle includes the chair.
export const original = [
  [-3, -1.44, Math.PI],
  [-1.05, -1.44, Math.PI],
  [2.63, -2.1, Math.PI / 2],
  [2.63, -0.14, Math.PI / 2],
  [-3, 0.58, 0.1],
  [-1.045, 0.38, 0.1],
  [0.91, 1.97, -0.12],
  [2.86, 2.21, -0.12],
];
const { cos, sin, abs } = Math;
function footprint([x, z, a]) {
  const u = [cos(a), -sin(a)],
    v = [sin(a), cos(a)];
  return { x: x + 0.34 * v[0], z: z + 0.34 * v[1], u, v };
}
function radius(r, [x, z]) {
  return 0.94 * abs(x * r.u[0] + z * r.u[1]) + 0.77 * abs(x * r.v[0] + z * r.v[1]);
}
function separate(r, s) {
  return [r.u, r.v, s.u, s.v].some(
    (axis) => abs((s.x - r.x) * axis[0] + (s.z - r.z) * axis[1]) >= radius(r, axis) + radius(s, axis) - 0.001,
  );
}
function validPose(pose) {
  return Array.isArray(pose) && pose.length === 3 && pose.every(Number.isFinite);
}
export function fits(poses) {
  if (!Array.isArray(poses) || poses.length !== original.length || !poses.every(validPose)) return false;
  const rects = poses.map(footprint);
  return rects.every((r, i) => {
    const dx = radius(r, [1, 0]),
      dz = radius(r, [0, 1]);
    if (r.x - dx < -4.72 || r.x + dx > 5.72 || r.z - dz < -3.38 || r.z + dz > 3.83) return false;
    if (r.x + dx > 4.45 && r.z - dz < -1.4) return false;
    return rects.slice(0, i).every((s) => separate(s, r));
  });
}
