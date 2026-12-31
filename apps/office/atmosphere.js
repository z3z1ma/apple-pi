import * as T from "./graphics.js";

// One sun path for the shadow camera, the painted town, the sky and its
// reflection. In late afternoon the sun sets just north of the snow peak.
export const moon = new T.Vector3(-0.82, 0.55, 0.43).normalize();
export function sunPath(out, night) {
  return out.set(-0.62 - 0.55 * night, 1.01 - 1.389 * night, -0.79 + 0.78 * night).normalize();
}
export function evening(night) {
  const { smoothstep } = T.MathUtils;
  return smoothstep(night, 0, 0.52) * (1 - smoothstep(night, 0.52, 0.93));
}
export function almanac() {
  return {
    solar: { value: new T.Vector3() },
    lunar: { value: moon },
    dusk: { value: 0 },
    rain: { value: 0 },
    night: { value: 0 },
    time: { value: 0 },
  };
}
