import { islands } from "./voyage-plan.js";
import { coast, seaY, stallRows } from "./shore-plan.js";
import { crest, waveHeight } from "./ocean-wave.js";
import { gullPosition, shipPosition } from "./sky-sea.js";
import { noise, play, sample, tau } from "./sound-sample.js";
import { source, wash } from "./sound-spatial.js";
const { sin, exp, abs, min, max, random } = Math;

// Irregularly spaced contact points along the quay, the stones of the
// breakwater and the piles. Project the instantaneous centre of acoustic
// power onto the listener's right, separately for the rush and the return.
const wall = [-43, -36, -29, -22, -14, -7, 0, 8, 16, 25, 32, 41, 49, 56, 60].map((x) => [x, coast(x) + 0.4]);
const contacts = [
  ...wall,
  [-36, 91],
  [-30, 96],
  [-39, 104],
  [-27, 104],
  [-33, 112],
  [18, 89],
  [24, 95],
  [18, 101],
  [27, 109],
  [15, 109],
  [21, 113],
];
// The same surf wraps the archipelago. Keep roughly one emission point
// per ten metres of rock, as at the quay; no nearest-island switching.
const littoral = contacts.concat(
  islands.flatMap(({ x, z, r }) => {
    const n = Math.round(tau * r * 0.088);
    return Array.from({ length: n }, (_, i) => [
      x + 0.88 * r * sin((tau * i) / n),
      z + 0.88 * r * Math.cos((tau * i) / n),
    ]);
  }),
);
function breakers(state, time) {
  let energy = 0,
    bias = 0;
  for (const [x, z] of state.voyage ? littoral : contacts) {
    const point = source(state, x, z, 8, seaY);
    const swell = crest(x, z, time);
    const wave = waveHeight(x, z, time) - seaY;
    const power = (point.gain * (0.11 + swell ** 3 * (0.59 + 2.1 * wave))) ** 2;
    energy += power;
    bias += power * point.pan;
  }
  return { gain: Math.sqrt(energy), pan: bias / energy };
}
function surf(output, air, flow) {
  const roll = wash(output, air, 0.31, 280);
  const splash = wash(output, air, 0.88, 3400);
  const drain = wash(output, flow, 0.72, 2400);
  return {
    mix(state, time, open) {
      const edge = state.voyage ? state.z : coast(state.x);
      const near = 1 / (1 + (max(0, edge - state.z) / 23) ** 2);
      const sea = source(state, state.x, max(state.z + 4, edge), 30);
      const wave = breakers(state, time);
      const wake = breakers(state, time - 1.31);
      const storm = 1 + 0.34 * state.rain;
      const force = open * storm;
      const swell = (0.41 + 0.31 * crest(state.x, edge, time) + 0.13 * sin(0.72 * time)) * near;
      const foam = force * wave.gain;
      const returnFlow = force * wake.gain;
      // Leave room for the loaded sheet and bow spray at the helm.
      roll(
        (state.voyage ? 0.157 : 0.236) * force * (swell + 0.26 * wave.gain),
        170 + 310 * near * open,
        state.voyage ? 0 : 0.44 * sea.pan,
      );
      splash(0.057 * foam, 580 + 5200 * foam, wave.pan);
      drain(0.115 * returnFlow, 780 + 3100 * returnFlow, wake.pan, 0.65 + 0.18 * returnFlow);
    },
    stop() {
      for (const bed of [roll, splash, drain]) bed.stop();
    },
  };
}

// The first syllable climbs sharply, hangs, then breaks. A second voice
// very slightly out of tune puts a ragged edge on the falling note.
function gull(ctx) {
  return sample(ctx, 0.65, (t) => {
    const phase = tau * (1130 * t - 311 * t * t - 19 * (1 - exp(-28 * t)) + 0.21 * sin(83 * t));
    const cry = sin(phase) + 0.51 * sin(2 * phase) + 0.27 * sin(3 * phase);
    const breakUp = 0.46 * sin(phase * 1.024) + noise() * 0.22;
    return (cry + breakUp) * (1 - exp(-47 * t)) * exp(-3.7 * t) * (1 + 0.17 * sin(155 * t));
  });
}
function flock() {
  let voice,
    next = 0;
  return (output, now, state, time, open) => {
    if (now < next) return;
    next = now + 5 + random() * 10 + state.night * 12;
    const i = Math.floor(random() * 7);
    const pitch = noise() * 2.4;
    const level = 0.022 * open * (1 - 0.78 * state.night) * (1 - 0.67 * state.rain);
    voice ??= gull(output.context);
    for (const delay of [0, 0.56, 0.89]) {
      const { x, y, z } = gullPosition(time + delay, i);
      const bird = source(state, x, z, 33, y);
      play(output, voice, now + delay, level * bird.gain * (1 - 0.59 * delay), pitch + delay * 4, bird.pan);
    }
  };
}
function whistle(ctx) {
  // Distant three-chime steam whistle: stagger the attacks, with a
  // little droop as pressure falls. The high pipes cut out first.
  return sample(
    ctx,
    2.36,
    (t) => {
      const phase = tau * (t + 0.00039 * sin(14 * t) - 0.01 * t ** 3);
      let sum = 0;
      for (const [i, hz] of [124, 149, 185].entries()) {
        const level = max(0, min(1, (t - i * 0.053) * 4, (2.36 - i * 0.12 - t) * 1.85));
        sum += level * (sin(hz * phase) + 0.28 * sin(3 * hz * phase) + 0.1 * noise());
      }
      return sum;
    },
    1,
    12000,
  );
}
function crossing() {
  let previous, voice;
  return (output, now, state, time, open) => {
    const ship = shipPosition(time);
    const crossed = previous > 21 && ship.x <= 21 && previous - ship.x < 5;
    previous = ship.x;
    if (!crossed) return;
    const horn = source(state, ship.x, ship.z, 89);
    voice ??= whistle(output.context);
    const delay = Math.hypot(ship.x - state.x, ship.z - state.z) / 343;
    play(output, voice, now + delay, 0.018 * open * horn.gain, 0, horn.pan);
  };
}
function platen(at, state, time, last) {
  // The in-world flywheel turns once in 2.5 seconds. At the bench the
  // printer takes the lever, so the action itself supplies the stroke.
  const contact = Math.ceil(time / 2.5) * 2.5;
  if (last === contact || contact - time > 0.29) return last;
  if (state.activity === "press") return contact;
  const press = source(state, -21, 60, 5.8);
  if (press.gain > 0.12) {
    const note = at(press.pan, press.gain);
    const t = contact - time;
    note("sole", t, 0.095, -3);
    note("cedar", t + 0.003, 0.048, -2);
    note("key", t + 0.12, 0.022, -7);
    note("scuff", t + 0.46, 0.05, -11);
    note("wood", t + 0.71, 0.031, -4);
  }
  return contact;
}
// A gust catches one of the carp above the market. Wait for its tail
// to turn at full stretch before the fabric snaps against the halyard.
function rigging(at) {
  let next = 0;
  return (now, state, time) => {
    if (now < next || abs(state.x) > 10) return;
    const i = stallRows.findIndex((z) => abs(state.z - z) < 2.5);
    if (i < 0) return;
    const side = i % 2 ? 1 : -1;
    const k = Math.floor(random() * 3);
    const y = 6.47 - k * 0.97;
    const length = 3.41 - 0.58 * k;
    const phase = 3 * time - 3.2 * length + 0.57 * y;
    const delay = (Math.ceil(phase / Math.PI) * Math.PI - phase) / 3;
    if (delay > 0.26) return;
    const flag = source(state, side * (3.78 - length / 2), stallRows[i], 6, y);
    const note = at(flag.pan, flag.gain);
    note("cloth", 0, 0.24, k - 2);
    note("page", delay, 0.093, k - 1);
    note("crack", delay + 0.067, 0.107, -8);
    note("wood", delay + 0.126, 0.048, 2);
    next = now + 1.7 + random() * 3;
  };
}

export function shore(output, at, air, flow) {
  const calls = flock();
  const ferry = crossing();
  const flags = rigging(at);
  let beds, last, airspace;
  function stop() {
    if (!beds) return;
    beds.stop();
    // Retire scheduled gull syllables and a distant horn still en route.
    airspace.gain.setTargetAtTime(0, output.context.currentTime, 0.09);
    beds = undefined;
  }
  function mix(now, state, { outside }) {
    const approach = (state.z - 31 - max(0, abs(state.x) - 3) * 1.5) / 7;
    const gate = state.z > 38 ? 1 : min(1, max(0, approach));
    if (!gate || state.ferry) return stop();
    if (!beds) {
      airspace = output.context.createGain();
      airspace.connect(output);
      beds = surf(airspace, air, flow);
    }
    const time = state.time ?? now;
    const open = outside * gate;
    beds.mix(state, time, open);
    calls(airspace, now, state, time, open);
    ferry(airspace, now, state, time, open);
    flags(now, state, time);
    last = platen(at, state, time, last);
  }
  return { mix, stop };
}
