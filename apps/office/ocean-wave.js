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
  return seaY + y * (0.49 + 0.51 * MathUtils.smoothstep(z, 111, 138));
}
// Embed the same phase in the water and spray programs as in the audio.
const [kx, kz, rate] = waves[0];
export const breaker = `
 const float rate=${rate};
 float phaseAt(vec2 p){ return dot(p, vec2(${kx},${kz}))+time*rate; }
`;
// The wake and the underlying sea share a displacement and its first
// derivatives. Fade only where the grid can no longer resolve a wave.
export const swell = `
vec3 wave(vec2 p,vec3 k,float amplitude){
 float phase=dot(k,vec3(p,time));
 return amplitude*vec3(sin(phase),k.xy*cos(phase));
}
vec3 seaLevel(vec2 p){
 vec3 h=${waves.map(([x, z, t, a]) => `wave(p,vec3(${x},${z},${t}),${a})`).join("+\n")};
 float gain=(.49+.51*smoothstep(111.,138.,p.y))*(1.-smoothstep(22.,49.,distance(cameraPosition.xz,p)));
 return vec3(${seaY},0.,0.)+gain*h;
}`;
