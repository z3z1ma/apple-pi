import * as T from "./graphics.js";
import { ferryMotion } from "./sky-boats.js";
export { ferryPeriod } from "./sky-boats.js";
const pi = Math.PI;
const seats = {
  bow: [0, 2.01, 2.42, pi, -0.118],
  cabin: [0, 1.797, 0.52, pi, -0.062],
  side: [-0.12, 1.742, -0.78, -pi / 2, 0.04],
  stern: [0.112, 1.96, -2.795, 0, -0.15],
};
export function ferryPose(time, seat = "bow") {
  const boat = ferryMotion(time),
    [x, y, z, bearing, pitch] = seats[seat];
  const eye = new T.Vector3(x, y, z)
    .applyEuler(new T.Euler(boat.trim, 0, boat.roll))
    .applyAxisAngle(new T.Vector3(0, 1, 0), boat.yaw);
  return { x: boat.x + eye.x, y: boat.y + eye.y, z: boat.z + eye.z, yaw: boat.yaw + bearing, pitch, speed: boat.speed };
}
export { boarding } from "./ferry-kiosk.js";
