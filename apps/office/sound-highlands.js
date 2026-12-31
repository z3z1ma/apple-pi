import { noise } from "./sound-sample.js";
import { source, wash } from "./sound-spatial.js";
const { abs, max, min, random, sin } = Math;

// The foot of the fall stays low and broad. Higher up the switchbacks
// the bright lip comes level with the listener, above the plunge pool.
function ravine(output, air, flow) {
  const plunge = wash(output, air, 0.39, 370);
  const spray = wash(output, flow, 1.18, 6200);
  const lip = wash(output, flow, 0.83, 3700);
  const wind = wash(output, air, 0.75, 810);
  return {
    mix(now, state, open) {
      const pool = source(state, 0.3, -71.8, 16, 5);
      const crest = source(state, 0, -77, 13, 26);
      const surge = 1 + 0.13 * sin(1.08 * now) + 0.07 * sin(3.37 * now);
      const foam = pool.gain * open * surge;
      plunge(0.23 * foam, 190 + 290 * foam, pool.pan * 0.63);
      spray(0.22 * foam, 830 + 6000 * foam, pool.pan);
      lip(0.135 * crest.gain * open, 690 + 3800 * crest.gain * open, crest.pan);
      // Long gusts move up the ridge. Above the trees, the wash opens
      // out into stereo and the high end comes through in short waves.
      const ridge = min(1, (state.y ?? 0) / 30);
      const phase = now - state.x * 0.14;
      const gust = 0.7 + 0.27 * sin(phase * 0.69) + 0.19 * sin(phase * 1.73);
      const force = (0.14 + ridge * 0.86) * open * gust;
      wind(0.091 * force, 260 + 1250 * force, 0.36 * sin(phase * 0.49), 0.57 + 0.17 * gust);
    },
    stop() {
      for (const bed of [plunge, spray, lip, wind]) bed.stop();
    },
  };
}

// Bamboo tips and spills before the empty tube strikes the stone. Use
// the garden animation's clock, not a second free-running interval.
function bamboo(at, state, previous) {
  const time = state.time ?? 0;
  const strike = Math.ceil(time / 8) * 8;
  if (strike === previous || strike - time > 0.39) return previous;
  const tube = source(state, -28.22, -82.18, 5, 15.6);
  if (tube.gain > 0.09) {
    const note = at(tube.pan, tube.gain);
    const delay = strike - time;
    note("splash", 0, 0.063, -11);
    note("bubble", 0.04, 0.03, -6);
    note("wood", delay, 0.099, 2);
    note("cedar", delay, 0.051, 7);
    note("wood", delay + 0.073, 0.024, 3);
  }
  return strike;
}

export function highlands(output, at, air, flow) {
  let beds, strike;
  function stop() {
    beds?.stop();
    beds = undefined;
  }
  function mix(now, state, { outside }) {
    // Let a little through the north gate before crossing the wall.
    const approach = (-state.z - 28 - max(0, abs(state.x) - 3) * 1.5) / 10;
    const open = state.z < -38 ? 1 : min(1, max(0, approach));
    if (!open) return stop();
    beds ??= ravine(output, air, flow);
    beds.mix(now, state, open * outside);
    strike = bamboo(at, state, strike);
  }
  return { mix, stop };
}

export function hillside(at, state) {
  const side = random() < 0.5 ? -1 : 1;
  const tree = source(state, state.x + side * 9, state.z + noise() * 11, 14);
  const note = at(tree.pan, tree.gain * (1 - state.rain));
  const pitch = noise() * 2;
  if (random() < state.night) {
    for (let i = 0; i < 4; i++) note("trill", i * 0.26, 0.014, pitch - 4);
    return 2.1 + random() * 5;
  }
  note("bird", 0, 0.025, pitch - 8);
  note("bird", 0.26, 0.019, pitch - 1);
  note("bird", 0.41, 0.016, pitch - 6);
  const answer = at(-tree.pan * 0.76, 1 - state.rain);
  answer("bird", 1.19, 0.009, pitch - 6);
  answer("bird", 1.46, 0.007, pitch - 4);
  return 6 + random() * 11;
}
