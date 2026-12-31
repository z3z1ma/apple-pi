import { noise } from "./sound-sample.js";
import { source } from "./sound-spatial.js";
const { abs, min, max, hypot, random } = Math;

// Part of the garden on the map, but a room to the ear. The west
// arch has its own awning; the north and south arches open to sky.
export const inside = ({ x, z }) => abs(x - 55) <= 9 && abs(z) <= 15;
export function glassSpace({ x, z }) {
  const door = min(hypot(x - 46, max(0, abs(z) - 2.5)), hypot(15 - abs(z), max(0, abs(x - 55) - 2.1)));
  return {
    glass: true,
    canopy: true,
    outside: max(0, 1 - door / 4),
    vault: max(0, 1 - (hypot(x - 55, z) / 8.5) ** 2),
  };
}

function lotus(at, state) {
  const pool = source(state, 60.1 + noise(), noise() * 1.6, 4.6);
  const drop = at(pool.pan, pool.gain);
  drop("splash", 0, 0.049, -7);
  drop("bubble", 0.009, 0.048, noise() * 4 - 3);
  if (random() < 0.56) drop("bubble", 0.14 + random() * 0.22, 0.028, noise() * 6 + 5);
  return (0.8 + random() * 2.5) / (1 + state.rain);
}

function insects(at, state) {
  // Calls trade between the planted wings. In daylight hear just
  // the dry rustling of wings; dusk brings a pitched answer.
  const side = random() < 0.5 ? 1 : -1;
  const plant = source(state, 55 + noise() * 6.4, side * (6 + random() * 7), 8);
  const note = at(plant.pan, 0.25 + 0.75 * plant.gain);
  const pitch = noise() * 3;
  note("trill", 0, 0.029, pitch);
  note("trill", 0.32, 0.018, pitch + 1);
  if (random() < state.night) {
    const far = source(state, 55, -side * 7, 11);
    const answer = at(far.pan, far.gain);
    for (let i = 0; i < 3; i++) answer("cricket", 0.72 + 0.29 * i, 0.014, pitch - 5);
  }
  return 2.4 + random() * (6.7 - 3 * state.night);
}

export function glasshouse(at) {
  let drip, call;
  return (now, state, space) => {
    if (!space.glass) {
      drip = call = undefined;
      return;
    }
    drip ??= now + 0.28;
    call ??= now + 0.98;
    if (now >= drip) drip = now + lotus(at, state);
    if (now >= call) call = now + insects(at, state);
  };
}
