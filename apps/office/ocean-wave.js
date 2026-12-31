import { seaY } from "./shore-plan.js";
import { MathUtils } from "./graphics.js";

// The leading swell drives the breakers, spray, and the rush of water heard
// on the quay. The other two trains cross it on shorter periods.
const waves = [
  [0.14, 0.49, 1.122, 0.16],
  [-0.44, 0.71, 1.54, 0.077],
  [0.89, 1.34, 2.64, 0.048],
];
function phase([kx, kz, rate], x, z, time) {
  return x * kx + z * kz + rate * time;
}
export function crest(x, z, time) {
  return 0.5 + 0.5 * Math.sin(phase(waves[0], x, z, time));
}
export function waveHeight(x, z, time) {
  let y = 0;
  for (const wave of waves) y += wave[3] * Math.sin(phase(wave, x, z, time));
  return seaY + y * (0.49 + 0.51 * MathUtils.smoothstep(z, 111, 138)) * (1 - MathUtils.smoothstep(z, 143, 165));
}
// Embed the same phase in the water and spray programs as in the audio.
const [kx, kz, rate] = waves[0];
export const breaker = `
 const float rate=${rate};
 float phaseAt(vec2 p){ return dot(p, vec2(${kx},${kz}))+time*rate; }
`;
export const swell = waves.map(([x, z, t, a]) => `wave(vec3(${x},${z},${t}),${a});`).join("\n");
