import { trainPosition } from "./skyline.js";
import { noise, sample, tau } from "./sound-sample.js";
import { foley } from "./sound-foley.js";
const { sin, cos, random } = Math;

// Camera right projected onto the horizontal plane. Keep sounds in both
// ears, even when standing right beside an emitter.
function source({ x = 0, z = 0, yaw = 0 }, sx, sz, radius) {
  const dx = sx - x,
    dz = sz - z;
  const distance = Math.hypot(dx, dz);
  return { pan: (dx * cos(yaw) - dz * sin(yaw)) / (1 + distance), gain: 1 / (1 + (distance / radius) ** 2) };
}

function wash(output, buffer, rate, hz) {
  const ctx = output.context;
  const loop = ctx.createBufferSource();
  loop.buffer = buffer;
  loop.loop = true;
  loop.playbackRate.value = rate;
  const color = ctx.createBiquadFilter();
  color.frequency.value = hz;
  const level = ctx.createGain();
  level.gain.value = 0;
  const position = ctx.createStereoPanner();
  loop.connect(color).connect(level).connect(position).connect(output);
  loop.start(0, random() * buffer.duration);
  return (volume, cutoff = hz, pan = 0) => {
    const now = ctx.currentTime;
    color.frequency.setTargetAtTime(cutoff, now, 0.21);
    level.gain.setTargetAtTime(volume, now, 0.19);
    position.pan.setTargetAtTime(pan, now, 0.085);
  };
}

// Blend the four pools across the paths. Picking the nearest pool would
// flip the sound from one ear to the other at the middle of the bridge.
const pools = [
  [-5.5, -4.35],
  [-5.5, 4.35],
  [5.5, -4.35],
  [5.5, 4.35],
];
const racks = [
  [18.1, -12.85],
  [29.9, -12.85],
];
function field(state, points, radius) {
  let gain = 0,
    bias = 0;
  for (const [x, z] of points) {
    const point = source(state, x, z, radius);
    const energy = point.gain ** 2;
    gain += energy;
    bias += point.pan * energy;
  }
  return { gain: Math.sqrt(gain), pan: bias / gain };
}

function weather(output) {
  const ctx = output.context;
  const air = sample(ctx, 2.6, noise, 2);
  let wet = 0,
    drip = 0;
  const shower = sample(
    ctx,
    4.3,
    () => {
      wet += 0.23 * (noise() - wet);
      drip = random() < 0.0016 ? random() : drip * 0.993;
      return wet + noise() * (0.13 + drip * 0.88);
    },
    2,
  );
  const leaves = wash(output, air, 0.63, 450);
  const rain = wash(output, shower, 1, 8100);
  const roof = wash(output, shower, 0.69, 1120);
  const stream = wash(output, shower, 1.32, 4400);
  const fan = wash(output, air, 0.91, 860);
  return (now, state) => {
    const inside = state.indoors;
    const breeze = (1 + 0.21 * sin(now * 0.53) + 0.14 * sin(now * 1.21)) * (1 - 0.28 * state.night);
    leaves(inside ? 0.019 : 0.059 * breeze, inside ? 250 : 490 * breeze);
    rain(state.rain * (inside ? 0.059 : 0.119), inside ? 1450 : 8100);
    roof(inside ? state.rain * 0.094 : 0);
    const pond = field(state, pools, 2.9);
    stream(inside ? 0 : pond.gain * 0.093, 4400, pond.pan);
    const rack = field(state, racks, 4);
    fan(state.zone === "ops" ? rack.gain * 0.118 : 0, 890, rack.pan);
  };
}

function rail(output) {
  // Two axles, a short gap, then the next bogie. Fixed to the same
  // path and clock as the train, not an independent ambient event.
  const wheels = sample(output.context, 1.8, (t) => {
    const t0 = t % 0.9;
    const bump = Math.exp(-23 * t0) + Math.exp(-23 * ((t0 + 0.74) % 0.9));
    return noise() * (0.33 + bump) + 0.044 * sin(tau * 130 * t) + bump * 0.21 * sin(tau * 85 * t);
  });
  const train = wash(output, wheels, 1, 710);
  return (state) => {
    const pos = trainPosition(state.time ?? 0);
    const express = source(state, pos.x, pos.z, 38);
    train(express.gain * (state.indoors ? 0.048 : 0.175), state.indoors ? 290 : 710, express.pan);
  };
}

// Short stereo reflections. Shelves absorb much more of a footfall
// than the exhibition hall's hard walls and polished floor.
function reflections(output) {
  const ctx = output.context;
  const dry = ctx.createGain();
  const wet = ctx.createGain();
  const room = ctx.createConvolver();
  room.buffer = sample(ctx, 0.47, (t) => (t < 0.016 ? 0 : noise() * Math.exp(-14 * t)), 2, ctx.sampleRate);
  wet.gain.value = 0;
  dry.connect(output);
  dry.connect(room).connect(wet).connect(output);
  const levels = new Map([
    ["library", 0.075],
    ["atelier", 0.14],
    ["cafe", 0.19],
    ["forum", 0.29],
    ["gallery", 0.38],
    ["ops", 0.24],
  ]);
  return { dry, set: (zone) => wet.gain.setTargetAtTime(levels.get(zone) ?? 0.035, ctx.currentTime, 0.14) };
}

function wildlife(at, state) {
  const tree = source(state, state.x < 0 ? -12 : 12, random() < 0.5 ? -6 : 6, 14);
  const note = at(tree.pan, (0.23 + tree.gain * 0.77) * (1 - state.rain) * (state.indoors ? 0.14 : 1));
  const pitch = noise() * 3;
  if (random() < state.night) {
    for (let i = 0; i < 4; i++) note("cricket", 0.34 * i, 0.015, pitch);
    return 1.8 + random() * 3;
  }
  note("bird", 0, 0.022, pitch);
  note("bird", 0.18, 0.016, pitch + 2);
  if (random() < 0.55) note("bird", 0.59, 0.013, pitch - 4);
  return 4 + random() * 10;
}

export function campus(output) {
  const ambience = weather(output);
  const train = rail(output);
  const room = reflections(output);
  const fx = foley(room.dry);
  let call = 0,
    eaves = 0,
    cafe = 0;
  return {
    play: (id, state) => fx.play(id, state),
    ambience(now, state) {
      room.set(state.zone);
      train(state);
      ambience(now, state);
    },
    tick(now, state) {
      fx.tick(now, state);
      if (now >= call && state.rain < 0.96) call = now + wildlife(fx.at, state);
      if (now >= eaves && state.rain > 0.1) {
        const drop = fx.at(noise() * 0.77, state.rain);
        if (state.indoors) drop("wood", 0, 0.018, noise() * 5 + 5);
        else drop("bubble", 0, 0.022, noise() * 7 + 5);
        eaves = now + 0.14 + random() * 1.18;
      }
      if (now >= cafe && state.zone === "cafe") {
        const machine = source(state, -24.45, 19.7, 5);
        const note = fx.at(machine.pan, machine.gain);
        note("china", 0, 0.033, noise() * 3);
        note("china", 0.14, 0.024, -3);
        if (random() < 0.45) note("steam", 0.41, 0.042, -5);
        cafe = now + 5 + random() * 13;
      }
    },
  };
}
