import { noise } from "./sound-sample.js";
import { source, wash } from "./sound-spatial.js";
const { sin, cos, random } = Math;

// The cameras move independently of the boat. Keep every emitter in
// hull coordinates (+Z to the bow, +X to port), even in the turns.
export function aboard(state, boat, x, z, radius) {
  const c = cos(boat.yaw),
    s = sin(boat.yaw);
  return source(state, boat.x + x * c + z * s, boat.z + z * c - x * s, radius);
}

// Two bow waves peeling away at the shoulders, a slower boil behind
// the propeller. Reuse the garden's bubble grains at unrelated rates.
function foam(output, flow, x, z, rate) {
  const loop = wash(output, flow, rate, 3600);
  return (state, boat, outside) => {
    if (!state.ferry) return loop(0);
    const point = aboard(state, boat, x, z, 2.7);
    const t = state.time;
    const pressure = 1 + 0.24 * sin(t * 2.28 + x) + 0.16 * sin(t * 3.89 - z);
    const power = boat.speed / 2.8;
    const gain = point.gain * power * pressure * (0.36 + 0.64 * outside);
    loop(gain * (x ? 0.093 : 0.17), 480 + 4700 * outside * point.gain, point.pan, rate * (0.71 + 0.29 * power));
  };
}

function fittings(at, state, boat, outside) {
  if (random() < 0.47) {
    const flag = aboard(state, boat, 0, -3.12, 3.1);
    const note = at(flag.pan, flag.gain * outside);
    note("cloth", 0, 0.19, 1);
    note("page", 0.13, 0.092, -4);
    note("key", 0.27, 0.025, -9);
    note("key", 0.34, 0.015, -8);
  } else {
    // Panel moving against its frame: a tiny series of slips at
    // decreasing intervals, then the frame taking the load again.
    const frame = aboard(state, boat, noise(), noise() * 1.8, 2.7);
    const note = at(frame.pan, frame.gain);
    const pitch = noise() * 3 - 6;
    for (let i = 0; i < 6; i++) note("wood", 0.057 * i - 0.004 * i * i, 0.009 + i * 0.002, pitch + i * 0.58);
    note("cedar", 0.24, 0.035, -3);
  }
}

export function passage(output, at, flow) {
  let waves, next;
  return (now, state, boat, outside) => {
    if (!state.ferry && next === undefined) return;
    waves ??= [
      foam(output, flow, 1.18, 2.33, 1.13),
      foam(output, flow, -1.18, 2.33, 1.27),
      foam(output, flow, 0, -4.71, 0.64),
    ];
    for (const wave of waves) wave(state, boat, outside);
    if (!state.ferry) {
      next = undefined;
      return;
    }
    next ??= now + 2 + random();
    if (now < next) return;
    fittings(at, state, boat, outside);
    next = now + 3 + random() * 6;
  };
}
