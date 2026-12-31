import * as T from "./graphics.js";
import { manta, rayBounds } from "./dive-manta.js";
import { turtle, turtleBounds } from "./dive-turtle.js";
import { tau } from "./dive-skin.js";

// Closed, shared-period tracks keep the crossings clear of each other, as
// well as the rock arch. The swimmer can follow either animal home again.
function circuit(points) {
  const path = new T.CatmullRomCurve3(
    points.map((p) => new T.Vector3(...p)),
    true,
  );
  const ahead = new T.Vector3();
  return (object, t, bank) => {
    path.getPointAt(t, object.position);
    path.getTangentAt(t, ahead);
    const yaw = Math.atan2(-ahead.x, -ahead.z);
    const pitch = Math.asin(ahead.y);
    object.rotation.set(pitch, yaw, bank, "YXZ");
  };
}
function animal(ctx, id, radius, build, track, bounds) {
  const object = new T.Group();
  object.name = id;
  ctx.scene.add(object);
  ctx.targets.push({ id, object, radius });
  const swim = build(object),
    move = circuit(track),
    point = new T.Vector3();
  const volumes = [];
  let index = 0;
  function ball(x, y, z, r) {
    point.set(x, y, z).applyQuaternion(object.quaternion).add(object.position);
    if (!volumes[index]) {
      const volume = { id };
      volumes.push(volume);
      ctx.moving.push(volume);
    }
    const volume = volumes[index++];
    volume.x = point.x;
    volume.y = point.y;
    volume.z = point.z;
    volume.r = r;
  }
  return (u, bank, phase) => {
    move(object, u, bank);
    swim(phase);
    index = 0;
    bounds(ball, phase);
  };
}
export function giants(ctx) {
  const glide = animal(
    ctx,
    "manta",
    1.3,
    manta,
    [
      [-2.55, -6.15, 6.58],
      [3.8, -4.82, 5.64],
      [10, -3.45, 10],
      [13.8, -3.8, 20],
      [4, -4.2, 26.84],
      [-6, -4.4, 25],
      [-12, -3.7, 14],
      [-10, -4.05, 4.2],
      [-6.4, -4.55, 5.34],
    ],
    rayBounds,
  );
  const breathe = animal(
    ctx,
    "turtle",
    0.65,
    turtle,
    [
      [1.83, -7.53, 11.3],
      [-0.32, -7.85, 12.42],
      [-2.67, -7.05, 15.1],
      [-2.8, -5.45, 19.3],
      [2.3, -4.15, 20.8],
      [7.6, -3.2, 18.9],
      [9.7, -2.65, 14.3],
      [8.8, -2.57, 10.4],
      [5.6, -3.2, 8.3],
      [3.37, -5.25, 9.3],
    ],
    turtleBounds,
  );
  function tick(t) {
    const u = (t % 48) / 48,
      a = tau * u;
    glide(u, -0.24 - 0.365 * Math.cos(3 * a - 0.25) + 0.12 * Math.sin(7 * a), 15 * a + 0.61 * Math.sin(4 * a) + 1.72);
    breathe(u, -0.13 + 0.095 * Math.cos(5 * a), 17 * a + 0.88 * Math.sin(5 * a) + 0.52 * Math.sin(9 * a) + 1.71);
  }
  tick(0);
  return { tick };
}
