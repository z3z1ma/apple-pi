import * as T from "./graphics.js";
import { origin } from "./bell-plan.js";
import { flowerbeds } from "./bell-gardens.js";
const { sin, cos, PI, hypot } = Math;
const { damp, smoothstep } = T.MathUtils;

// A pair of stained-glass fans sharing a hinge. The white cells take
// their colour from the individual butterfly, the veins stay dark.
function lace() {
  const positions = [],
    colors = [],
    color = new T.Color();
  function triangle(a, b, c, tone) {
    color.set(tone);
    for (const [x, y] of [a, b, c]) {
      positions.push(x, y, 0);
      color.toArray(colors, colors.length);
    }
  }
  function fan(root, outline) {
    for (let i = 1; i < outline.length; i++) {
      const a = outline[i - 1],
        b = outline[i];
      const at = (r, s) => [0, 1].map((k) => root[k] + r * (a[k] - root[k]) + s * (b[k] - root[k]));
      const u = at(0.73, 0.025),
        v = at(0.025, 0.73),
        dot = at(0.51, 0.45);
      triangle(root, u, v, 0xffffff);
      triangle(root, a, u, 0x30264c);
      triangle(root, v, b, 0x30264c);
      triangle(u, a, dot, 0x30264c);
      triangle(v, dot, b, 0x30264c);
      triangle(a, b, dot, 0x30264c);
      triangle(u, dot, v, 0xceefff);
    }
  }
  fan(
    [0, 0.3],
    [
      [0.1, 0.6],
      [2.7, 3.85],
      [5.4, 5.38],
      [7.56, 5.7],
      [8.27, 5.22],
      [8, 3.36],
      [7.02, 1.6],
      [5.43, -0.04],
      [0, -0.2],
    ],
  );
  fan(
    [0, -0.2],
    [
      [0, -1.1],
      [1.41, -4.34],
      [3.1, -4.81],
      [4.51, -6.54],
      [4.86, -3.91],
      [6.3, -3.35],
      [6.61, -1.65],
      [5.43, -0.04],
    ],
  );
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  return geo;
}
function insect({ stand, dot }, wing, index, [x, z, w, d]) {
  const insect = stand(x, 1.2, z, 0, 0.95 + 0.19 * sin(index * 3.7));
  const hue = [0xffb729, 0xff7573, 0x52fbea, 0xffef9b, 0x78baff][index % 5];
  const left = wing(insect, hue, 0, 0, 0, 1),
    right = wing(insect, hue, 0, 0, 0, 1);
  dot(insect, 0x321f41, 0, 0, 0, 0.44, 3, 0.42);
  for (const s of [-1, 1]) dot(insect, 0x321f41, s * 0.65, 3.51, 0, 0.12, 1.8, 0.12).rotation.z = -s * 0.38;
  let lift = 0;
  return (frame, time) => {
    const t = time + 2.39 * index,
      turn = t * 0.87;
    const distance = hypot(x + origin.x - frame.eye.x, z + origin.z - frame.eye.z);
    const flee = 1 - smoothstep(distance, 0.53, 1.24);
    const bell = frame.music?.bell ?? 0;
    const target = Math.max(flee, bell * (0.76 + 0.28 * sin(turn)));
    lift = frame.reduced ? 0 : damp(lift, target, lift < target ? 6 : 1.8, frame.dt);
    insect.position.set(
      x + 0.38 * w * sin(turn),
      1.32 + 0.21 * sin(2.34 * t) + 0.088 * sin(4.41 * t) + 1.41 * lift,
      z + 0.37 * d * cos(1.3 * turn),
    );
    insect.rotation.set(0.64 + 0.36 * sin(2.2 * t), turn, 0.56 * cos(t * 2.7), "YXZ");
    const fold = 0.73 + 0.57 * sin(t * 17 + 2 * sin(t * 2));
    left.rotation.y = PI - fold;
    right.rotation.y = fold;
  };
}
export function butterflies(art) {
  const wing = art.shape(lace(), new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide }));
  const beds = flowerbeds.flatMap(([x, z, w, d]) => [
    [-x, z, w, d],
    [x, z, w, d],
  ]);
  const flight = beds.map((bed, index) => insect(art, wing, index, bed));
  return (frame, t) => {
    for (const dance of flight) dance(frame, t);
  };
}
