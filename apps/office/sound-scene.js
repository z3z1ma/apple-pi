import { trainPosition } from "./skyline.js";
import { noise, sample, tau } from "./sound-sample.js";
import { basins, grove, waterfall } from "./garden-plan.js";
import { glasshouse } from "./sound-glasshouse.js";
import { acoustics } from "./sound-place.js";
import { foley } from "./sound-foley.js";
import { source, wash } from "./sound-spatial.js";
import { highlands, hillside } from "./sound-highlands.js";
import { sailing, onboard } from "./voyage-audio.js";
import { shore } from "./sound-shore.js";
import { canal } from "./sound-canal.js";
const { sin, random } = Math;

// Blend the whole water garden; choosing the nearest pool flips ears
// halfway across a path.
const pools = basins.map(({ x, z }) => [x, z]);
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

// Air trapped under the cascade: a crowd of tiny, rising resonances.
// Wrap the grains across the seam. Two unrelated playback rates put
// the low wash in the basins and the bright spray at the spillway.
function current(ctx) {
  const bed = sample(ctx, 4.7, () => noise() * 0.28);
  const data = bed.getChannelData(0);
  for (let i = 0; i < 760; i++) {
    const start = Math.floor(random() * data.length);
    const hz = 310 + 2230 * random() ** 2;
    let level = 0.17 + 0.35 * random();
    for (let j = 0; j < 360; j++) {
      const t = j / bed.sampleRate;
      data[(start + j) % data.length] += level * sin(tau * hz * t * (1 + 13 * t));
      level *= 0.987;
    }
  }
  return bed;
}
function water(output, flow) {
  const poolsBed = wash(output, flow, 0.74, 2300);
  const falls = wash(output, flow, 1.37, 5400);
  return (now, state, outside) => {
    const pond = field(state, pools, 3.2);
    const lip = source(state, waterfall.x, waterfall.z, 4.7);
    const swell = 1 + 0.09 * sin(now * 2.1) + 0.056 * sin(now * 3.71);
    poolsBed(0.092 * outside * pond.gain, 700 + 1600 * outside, pond.pan);
    falls(0.175 * outside * lip.gain * swell, 900 + 5100 * outside * lip.gain, lip.pan);
  };
}

function weather(output, flow, air) {
  const ctx = output.context;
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
  const garden = water(output, flow);
  const fan = wash(output, air, 0.91, 860);
  return (now, state, { outside, canopy, glass }) => {
    const breeze = (1 + 0.21 * sin(now * 0.53) + 0.14 * sin(now * 1.21)) * (1 - 0.28 * state.night);
    leaves(state.voyage ? 0 : 0.019 + 0.04 * breeze * outside, 250 + 240 * breeze * outside);
    // The glass canopy takes the sting out of the rain but leaves the
    // garden clear. Inside, hear the weather through the roof instead.
    const open = state.indoors || glass ? 0.26 * outside ** 2 : canopy ? 0.43 * outside ** 2 : 1;
    rain(state.rain * (0.026 + 0.076 * open), 920 + 6300 * open);
    const ceiling = state.zone === "library" ? 0.034 : 0.064;
    roof(state.rain * (canopy ? 0.051 : ceiling * (1 - outside)), canopy ? 2300 : 890);
    garden(now, state, outside);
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
  return (state, space) => {
    const indoors = state.indoors || space.glass;
    const pos = trainPosition(state.time ?? 0);
    const express = source(state, pos.x, pos.z, 38);
    const daylight = Math.max(0, Math.min(1, (86 - pos.z) / 29));
    train(daylight * express.gain * (indoors ? 0.048 : 0.175), indoors ? 290 : 710, express.pan);
  };
}

// A distinct first return off the glass canopy, then off the much
// higher vault. Crossfade the paths instead of bending pitch by moving
// a delay tap while walking under the roof.
function returnPath(input, output, seconds) {
  const ctx = input.context;
  const delay = ctx.createDelay(0.1);
  delay.delayTime.value = seconds;
  const gain = ctx.createGain();
  gain.gain.value = 0;
  input.connect(delay).connect(gain).connect(output);
  return (level) => gain.gain.setTargetAtTime(level, ctx.currentTime, 0.09);
}

function reflections(output) {
  const ctx = output.context;
  const dry = ctx.createGain();
  const wet = ctx.createGain();
  const room = ctx.createConvolver();
  const tone = ctx.createBiquadFilter();
  // Unit-energy diffuse tail, independent of device sample rate:
  // mean square of the noise is 1/3, envelope squared decays at 20/s.
  const scale = Math.sqrt(60 / ctx.sampleRate);
  room.normalize = false;
  room.buffer = sample(
    ctx,
    0.64,
    (t) => (t < 0.019 ? 0 : scale * noise() * Math.exp(-10 * (t - 0.019))),
    2,
    ctx.sampleRate,
  );
  wet.gain.value = 0;
  dry.connect(output);
  dry.connect(room).connect(wet).connect(tone).connect(output);
  const porch = returnPath(dry, tone, 0.012);
  const dome = returnPath(dry, tone, 0.047);
  const levels = new Map([
    ["library", 0.065],
    ["atelier", 0.11],
    ["cafe", 0.13],
    ["forum", 0.19],
    ["gallery", 0.26],
    ["ops", 0.15],
    ["tea", 0.084],
    ["press", 0.142],
    ["glass", 0.19],
  ]);
  // The glass crown is another 12.7 m above the listener. Keep the
  // earlier steel-frame reflections as the dome comes into earshot.
  let crown;
  function set(zone, { vault, canopy, glass }) {
    if (glass) crown ??= returnPath(dry, tone, 0.074);
    crown?.(glass ? 0.12 * vault : 0);
    porch(canopy ? 0.16 : 0);
    dome(vault * 0.15);
    const cutoff = zone === "tea" ? 1550 : zone === "library" ? 1250 + 2350 * vault : 4100;
    tone.frequency.setTargetAtTime(cutoff, ctx.currentTime, 0.14);
    const base = levels.get(zone) ?? 0.015;
    wet.gain.setTargetAtTime(base + 0.2 * vault, ctx.currentTime, 0.14);
  }
  return { dry, set };
}

function wildlife(at, state) {
  if (state.z > 38 && !state.ferry) return 1;
  if (state.z < -38) return hillside(at, state);
  const [x, z] = grove[Math.floor(random() * grove.length)];
  const tree = source(state, x, z, 14);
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

function patter(at, state, { canopy, outside, tea }) {
  const drop = at(noise() * 0.77, state.rain);
  if (canopy && state.ferry) {
    drop("wood", 0, 0.019, noise() * 7 + 5);
    drop("glass", 0.04 + random() * 0.06, 0.012, noise() * 6 - 6);
  } else if (canopy && (tea || state.z > 38 || state.x < -43)) {
    // Tile and wood: a low rattle, not the glass walk's ping.
    drop("wood", 0, 0.025, noise() * 6 + 7);
    drop("splash", 0.05, 0.037, noise() * 4 - 5);
  } else if (canopy) {
    drop("glass", 0, 0.036, noise() * 6);
    drop("glass", 0.03 + random() * 0.13, 0.017, noise() * 8 - 3);
  } else if (state.indoors) drop("glass", 0, 0.007 + 0.014 * outside, noise() * 6 - 11);
  else drop("splash", 0, 0.044, noise() * 7 + 5);
  return (0.16 + random() ** 2) * (canopy ? 0.52 : 2 - outside);
}

function roomName(state, space) {
  if (space.tea) return "tea";
  if (space.glass) return "glass";
  return space.press ? "press" : state.zone;
}

export function campus(output) {
  const flow = current(output.context);
  const air = sample(output.context, 2.6, noise, 2);
  // Focus on what is in the hands: clear a little room for the ratchet
  // even in a downpour. Keep the music and direct contacts independent.
  const background = output.context.createGain();
  background.connect(output);
  const ambience = weather(background, flow, air);
  const train = rail(background);
  const room = reflections(output);
  const fx = foley(room.dry);
  const river = canal(background, fx.at, flow);
  const mountain = highlands(background, fx.at, air, flow);
  const coast = shore(background, fx.at, air, flow);
  const yacht = sailing(background, fx.at, air, flow);
  const greenhouse = glasshouse(fx.at);
  let space,
    call = 0,
    eaves = 0,
    cafe = 0;
  return {
    play: (id, state) => fx.play(id, state),
    mute() {
      mountain.stop();
      coast.stop();
      yacht.stop();
    },
    ambience(now, state) {
      const focus = state.activity === "fishing" ? 0.3 : state.activity === "press" ? 0.62 : 1;
      background.gain.setTargetAtTime(focus, now, 0.13);
      const previous = space;
      space = acoustics(state);
      // Even a short dash under the eaves catches a run of drops.
      if (space.canopy && !previous?.canopy) eaves = now;
      room.set(roomName(state, space), space);
      train(state, space);
      river(now, state, space);
      mountain.mix(now, state, space);
      const listener = state.voyage ? onboard(state) : state;
      coast.mix(now, listener, space);
      yacht.mix(now, listener);
      ambience(now, state, space);
    },
    tick(now, state) {
      fx.tick(now, state);
      greenhouse(now, state, space);
      if (!space.glass && now >= call && state.rain < 0.96) call = now + wildlife(fx.at, state);
      if (now >= eaves && state.rain > 0.1) {
        eaves = now + patter(fx.at, state, space);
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
