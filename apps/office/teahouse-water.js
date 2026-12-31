import * as T from "./graphics.js";
import { place, mesh } from "./architecture-kit.js";
import { batch } from "./batch.js";

const bamboo = 0xd6b14e,
  node = 0x8c7436,
  dark = 0x50312c,
  water = 0x95ebee;
function pipe(g, r, h, c, x, y, z) {
  return mesh(g, new T.CylinderGeometry(r, r, h, 12), c, x, y, z);
}
function basin(g) {
  const stone = 0x69696a;
  const ring = [
    [0.573, 0.009],
    [0.739, 0.131],
    [0.754, 0.374],
    [0.691, 0.422],
    [0.559, 0.407],
    [0.481, 0.231],
    [0, 0.188],
  ];
  mesh(
    g,
    new T.LatheGeometry(
      ring.map(([r, h]) => new T.Vector2(r, h)),
      16,
    ),
    stone,
    0,
    0,
    0,
  );
  pipe(g, 0.541, 0.023, 0x397d80, 0, 0.348, 0);
  for (let i = 0; i < 28; i++) {
    const a = i * 2.4,
      r = 0.677 + 0.168 * Math.cos(i * 5);
    const pebble = mesh(
      g,
      new T.IcosahedronGeometry(0.146),
      [0x4d5157, 0x636169, 0x918477, 0x54693a][i % 4],
      r * Math.sin(a),
      0.089,
      r * Math.cos(a),
    );
    pebble.scale.set(1.271, 0.82, 1.19);
    pebble.rotation.y = a;
  }
  mesh(g, new T.DodecahedronGeometry(0.181), stone, -0.595, 0.47, 0);
}
function supports(g) {
  for (const z of [-0.142, 0.142]) {
    pipe(g, 0.041, 0.529, bamboo, 0, 0.607, z);
    pipe(g, 0.047, 0.071, dark, 0, 0.769, z);
    pipe(g, 0.045, 0.027, node, 0, 0.558, z);
  }
  pipe(g, 0.019, 0.438, dark, 0, 0.769, 0).rotation.x = Math.PI / 2;
  pipe(g, 0.071, 1.208, bamboo, 0.518, 0.733, -0.409);
  for (let i = 0; i < 4; i++) pipe(g, 0.077, 0.027, node, 0.518, 0.503 + i * 0.252, -0.409);
  pipe(g, 0.056, 0.6, bamboo, 0.518, 1.236, -0.29).rotation.x = Math.PI / 2 + 0.136;
  pipe(g, 0.041, 0.009, dark, 0.518, 1.195, 0.009).rotation.x = Math.PI / 2 + 0.136;
}
function seesaw(g) {
  const tube = place(g, 0, 0.769, 0);
  // Cut a diagonal mouth so the stream actually falls into the hollow internode.
  const wall = new T.LatheGeometry(
    [
      [0, -0.566],
      [0.084, -0.566],
      [0.084, 0.59],
      [0.067, 0.59],
      [0.067, 0.26],
      [0, 0.26],
    ].map(([r, h]) => new T.Vector2(r, h)),
    16,
  );
  const p = wall.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0.58) p.setY(i, 0.59 + 1.49 * p.getX(i));
  wall.computeVertexNormals();
  mesh(tube, wall, bamboo, 0, 0, 0).rotation.z = -Math.PI / 2;
  const hollow = new T.Color(dark);
  for (let i = 0; i < p.count; i++) if (i % 6 >= 3) wall.attributes.color.setXYZ(i, hollow.r, hollow.g, hollow.b);
  for (const x of [-0.536, -0.162, 0.275, 0.427]) pipe(tube, 0.089, 0.023, node, x, 0, 0).rotation.z = Math.PI / 2;
  pipe(tube, 0.066, 0.011, dark, 0.346, 0, 0).rotation.z = Math.PI / 2;
  pipe(tube, 0.088, 0.077, dark, 0, 0, 0).rotation.z = Math.PI / 2;
  return batch(tube);
}
export function fountain(group, k) {
  const x = -4.22,
    z = 4.82;
  const base = place(group, x, 0, z),
    still = place(base, 0, 0, 0);
  basin(still);
  supports(still);
  batch(still);
  const arm = seesaw(base);
  const stream = pipe(base, 0.012, 1, water, 0.518, 0, 0.016);
  const ripple = mesh(base, new T.TorusGeometry(0.107, 0.006, 4, 20), water, 0.425, 0.365, 0.016);
  ripple.rotation.x = -Math.PI / 2;
  k.block(x, z, 1.678, 1.565, 1.33);
  k.shade(x, z, 2.6, 2.51, 0.028);
  const { smoothstep } = T.MathUtils;
  return (time) => {
    const t = time % 8;
    arm.rotation.z = 0.331 - 0.894 * (smoothstep(t, 6.59, 7.63) - smoothstep(t, 7.68, 8));
    const strike = arm.rotation.z < -0.4 ? 0.358 : 0.77 + 0.518 * Math.tan(arm.rotation.z);
    stream.scale.y = 1.198 - strike;
    stream.position.y = (1.198 + strike) * 0.5;
    ripple.visible = t > 7.1;
    ripple.scale.setScalar(0.16 + 1.1 * ((time * 2.96) % 1));
  };
}
