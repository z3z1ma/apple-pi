import { sections } from "./promenade-plan.js";
import { boatPosition, scullPhase } from "./sky-boats.js";
import { noise, play, sample, tau } from "./sound-sample.js";
import { aboard, passage } from "./sound-ferry.js";
import { stalls } from "./sound-place.js";
import { source, wash } from "./sound-spatial.js";
const { sin, random, min, max } = Math;

// A little unevenness in the firing order carries much further than
// the propeller hiss. Keep the latter close to the hull.
function diesel(ctx) {
  // All partials close at one second; no fade through silence at
  // the loop seam. At this bandwidth 12 kHz leaves headroom to spare.
  const motor = ctx.createBuffer(1, 12000, 12000);
  const data = motor.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    const phase = (tau * i) / data.length;
    const turn = 13 * phase + 0.054 * sin(2 * phase);
    const stroke = sin(4 * turn);
    const pulse = (0.72 + 0.28 * sin(turn)) * (0.5 + 0.5 * stroke) ** 3;
    data[i] = 0.24 * stroke + 0.15 * sin(8 * turn) + pulse * (0.43 * sin(13 * turn) + noise()) + 0.14 * noise();
  }
  return motor;
}

// The oar changes direction at each extremum of the animated sweep.
// Listen for the pivot, then the swish as the blade gathers speed.
function sculler(at) {
  let previous;
  return (time, hull, open) => {
    const stroke = Math.floor(scullPhase(time) / Math.PI + 0.5);
    const turned = stroke === previous + 1;
    previous = stroke;
    if (!turned || open * hull.gain < 0.22) return;
    const note = at(hull.pan, open * hull.gain);
    note("wood", 0, 0.033, noise() * 2 - 5);
    note("cloth", 0.064, 0.088, -8);
    note("splash", 0.25, 0.037, noise() * 3 - 13);
    note("bubble", 0.34, 0.014, noise() * 5 - 6);
  };
}

function fleet(output, at, flow) {
  const ride = passage(output, at, flow);
  const row = sculler(at);
  const engine = diesel(output.context);
  const pitches = [1, 1.32, 0, 1.53];
  const motors = pitches.map((rate) => rate && wash(output, engine, rate, 830));
  return (now, state, open, outside) => {
    const time = state.time ?? 0;
    let wake = 0;
    for (const [i, motor] of motors.entries()) {
      const boat = boatPosition(time, i);
      const { x, z, speed } = boat;
      if (!i) ride(now, state, boat, outside);
      const hull = source(state, x, z, i ? 7 : 10);
      const power = speed / 2.8;
      if (!i && state.ferry) {
        const aft = aboard(state, boat, 0, -2.48, 3.9);
        // Low firing pulses travel up through the floorboards as well
        // as through the air. Keep some in both ears at the window.
        motor(0.103 * power * aft.gain, 290 + 1330 * outside * aft.gain, 0.64 * aft.pan, 0.76 + 0.24 * power);
      } else if (motor) {
        const volume = (i ? 0.07 : 0.14) * power * hull.gain * open;
        motor(volume, 260 + 1740 * hull.gain, hull.pan, (0.76 + 0.24 * power) * pitches[i]);
      } else row(time, hull, open);
      // Wake reaches the piles *after* the boat passes. The return
      // lane is farther away; its waves arrive later and weaker.
      const past = boatPosition(time - 1.6 - (-52 - x) / 2.2, i);
      wake += source(state, past.x, past.z, 7).gain * power * (i === 2 ? 0.35 : 1);
    }
    return wake;
  };
}

// One slap against a pile, then the foam draining back. Larger air
// pockets ring low and long, the tiny ones hiss as the wave collapses.
export function lap(ctx) {
  let low = 0;
  const crest = (t) => min(1, t * 12) * Math.exp(-3.7 * t);
  const wave = sample(
    ctx,
    1.12,
    (t) => {
      low += 0.24 * (noise() - low);
      return (low + 0.11 * noise()) * crest(t);
    },
    1,
    12000,
  );
  const data = wave.getChannelData(0);
  for (let i = 0; i < 238; i++) {
    const start = 0.03 + random() ** 1.7 * 0.96;
    const hz = 180 + 2480 * random() ** 3;
    let level = crest(start) * (0.09 + 0.26 * random());
    const decay = Math.exp(-(82 + hz * 0.12) / wave.sampleRate);
    const offset = Math.floor(start * wave.sampleRate);
    for (let j = 0; level > 0.0005; j++) {
      const t = j / wave.sampleRate;
      data[offset + j] += level * sin(tau * hz * t * (1 + 7.3 * t));
      level *= decay;
    }
  }
  return wave;
}

function pilings(output) {
  const waves = [];
  let next = 0,
    side = 0;
  return (now, state, open, wake) => {
    if (now < next || !open) return;
    const offset = (side ? 1 : -1) * (0.45 + random() * 4.3);
    const target = state.z + offset;
    const [z, x] = sections.reduce((a, b) => (Math.abs(target - a[0]) < Math.abs(target - b[0]) ? a : b));
    const edge = source(state, x - 0.18, z, 4);
    waves[side] ??= lap(output.context);
    const strength = open * edge.gain * (0.078 + random() * 0.064 + 0.145 * wake);
    play(output, waves[side], now, strength, noise() * 5 - 4, edge.pan);
    side = 1 - side;
    next = now + (0.44 + random() ** 2 * 1.54) / (1 + wake);
  };
}

function papers(note) {
  note("page", 0, 0.09, noise() * 4 - 5);
  note("page", 0.23, 0.066, noise() * 3 + 1);
  note("cloth", 0.31, 0.13, -1);
  if (random() < 0.53) note("wood", 0.46, 0.041, -8);
}
function tea(note) {
  const pitch = noise() * 4;
  note("steam", 0, 0.046, pitch - 7);
  note("china", 0.52, 0.023, pitch - 2);
  note("china", 0.61 + random() * 0.18, 0.016, pitch);
  note("wood", 0.63, 0.034, -5);
}
function skewers(note) {
  note("wood", 0, 0.053, 6);
  note("wood", 0.09, 0.038, 10);
  note("page", 0.14, 0.075, -6);
  for (let i = 0; i < 4; i++) note("crack", 0.23 + random() ** 2 * 0.26, 0.028 + random() * 0.023, noise() * 5 + 7);
}
function counter({ x, z }, gesture) {
  let next;
  return (now, state, at) => {
    const point = source(state, x - 0.83, z, 3.3);
    if (point.gain < 0.29) {
      next = undefined;
      return;
    }
    next ??= now + 0.3 + random() * 2;
    if (now < next) return;
    gesture(at(point.pan, point.gain));
    next = now + 4 + random() * 9;
  };
}

export function canal(output, at, flow) {
  const market = [counter(stalls.gazette, papers), counter(stalls.tea, tea), counter(stalls.dango, skewers)];
  let boats,
    shore,
    active = false;
  return (now, state, { outside }) => {
    const open =
      state.voyage || state.indoors || state.z < -38 ? 0 : min(1, max(0, (-state.x - 32) / 12)) * Math.sqrt(outside);
    if (!open && !active) return;
    active = !!open;
    boats ??= fleet(output, at, flow);
    shore ??= pilings(output);
    const wake = boats(now, state, open, outside);
    shore(now, state, open, wake);
    if (open) for (const stall of market) stall(now, state, at);
  };
}
