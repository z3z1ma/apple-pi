import { islands } from "./voyage-plan.js";
import { crest } from "./ocean-wave.js";
import { aboard } from "./sound-ferry.js";
import { source, wash } from "./sound-spatial.js";
import { noise, play, sample, tau } from "./sound-sample.js";
import { bell } from "./sound-trades.js";
import { lap } from "./sound-canal.js";
const { abs, sin, cos, exp, min, max, hypot, random } = Math;
const mist = islands.find((i) => i.id === "mist");
const tower = islands.find((i) => i.id === "bell");

// Take the helm, even in the high chase view. Follow the camera's orbit
// but stop the ears at the gunwale, not fifteen metres back in the foam.
export function onboard(state) {
  const boat = state.voyage;
  const dx = state.x - boat.x,
    dz = state.z - boat.z;
  const arm = min(1, 2.4 / max(0.1, hypot(dx, dz)));
  return { ...state, x: boat.x + dx * arm, z: boat.z + dz * arm, y: min(state.y, boat.y + 3.6) };
}

// The leech folds, snaps taut, then shudders. Short noisy attacks over
// much slower pressure pulses; irregular spacing breaks up the roll.
function canvas(ctx) {
  let start = 0,
    next = 0,
    pitch = 0,
    low = 0,
    strength = 0;
  return sample(
    ctx,
    3.47,
    (t) => {
      if (t >= next) {
        start = t;
        next = t + 0.059 + random() ** 2 * 0.19;
        pitch = 84 + random() * 59;
        strength = 0.28 + 0.72 * random();
      }
      const u = t - start;
      low += 0.22 * (noise() - low);
      const fold = sin(tau * pitch * u * (1 - 2.6 * u)) * exp(-74 * u);
      return strength * (1 - exp(-490 * u)) * (fold + 0.24 * noise() * exp(-58 * u) + 2 * low * exp(-25 * u));
    },
    1,
    12000,
  );
}

function rigging(wind, cloth, state) {
  const { wind: from, windSpeed, yaw, speed, sail, trim, optimal, adrift, power } = state.voyage;
  // Apparent wind FROM the same side as the pennant's upstream end.
  // Going downwind the boat catches the air and the rig falls quiet.
  const x = -sin(from) * windSpeed - sin(yaw) * speed;
  const z = -cos(from) * windSpeed - cos(yaw) * speed;
  const velocity = hypot(x, z);
  const pan = (x * cos(state.yaw) - z * sin(state.yaw)) / (1 + velocity);
  const force = min(1, velocity / 14) * (1 + 0.13 * sin(state.time * 2.8));
  wind(0.106 * force, 290 + 1430 * force, 0.67 * pan, 0.54 + 0.33 * force);
  const sheet = aboard(state, state.voyage, 2 * sin(sail), 1.3 * cos(sail), 5);
  const slack = adrift ? 1 : min(1, max(0, 2.6 * (trim - optimal)) + 0.28 * (1 - power) ** 2);
  cloth((0.008 + 0.19 * slack) * (0.33 + force) * sheet.gain, 930 + 3100 * slack, sheet.pan, 0.7 + 0.55 * force);
}

function hull(spray, wake, state) {
  const boat = state.voyage;
  const speed = min(1, boat.speed / 7);
  const lift = crest(boat.x - 3 * sin(boat.yaw), boat.z - 3 * cos(boat.yaw), state.time);
  const load = speed * (0.62 + 0.58 * lift + 0.21 * abs(boat.rudder));
  // When one rail digs in, the high spray follows it. Turbulence left
  // behind the transom is lower and follows the opposite side of a turn.
  const bow = aboard(state, boat, -3.7 * boat.roll, -1.77, 6);
  const aft = aboard(state, boat, -1.5 * boat.rudder, 4.24, 8);
  spray(0.132 * load * bow.gain, 1350 + 5100 * load, bow.pan, 0.8 + 0.53 * speed);
  wake(
    (0.036 + 0.152 * speed) * aft.gain * (1.09 - 0.25 * lift),
    640 + 1690 * load,
    0.83 * aft.pan,
    0.39 + 0.27 * speed,
  );
}

// Read edges, not button presses: a plotted course can tack, make fast
// or find a reef too. Keep snapshots; physics mutates the same object.
function tackle(at) {
  let tack, setting, contact, arrived, adrift;
  return (state) => {
    const boat = state.voyage;
    const clew = aboard(state, boat, 2.5 * sin(boat.sail), 1.4, 5);
    const note = at(clew.pan, clew.gain);
    if (boat.contact && contact === false) {
      note("cedar", 0, 0.125, -6);
      note("sole", 0.026, 0.12, -3);
      note("scuff", 0.048, 0.16, -11);
    }
    if (boat.arrived && arrived === false) {
      note("brass", 0, 0.036, -3);
      note("brass", 0.24, 0.027, 4);
    }
    if (abs(boat.sail) > 0.09) {
      const side = Math.sign(boat.sail);
      if (tack && side !== tack) swing(note);
      tack = side;
    }
    if (adrift && !boat.adrift) note("cloth", 0, 0.18, -9);
    setting = sheet(note, boat, setting);
    contact = !!boat.contact;
    arrived = !!boat.arrived;
    adrift = boat.adrift;
  };
}
function swing(note) {
  note("page", 0, 0.104, -10);
  note("line", 0.093, 0.035, -7);
  note("cedar", 0.122, 0.077, -1);
  note("wood", 0.147, 0.034, -4);
}
function sheet(note, { trim, optimal, power }, previous = trim) {
  if (abs(trim - previous) < 0.055) return previous;
  const pitch = trim < previous ? 2 : -4;
  note("scuff", 0, 0.106, pitch - 4);
  note("key", 0.041, 0.047, pitch - 5);
  note("wood", 0.081, 0.03, pitch + 1);
  // As the last turn takes up the load, the stretched sheet rings.
  const tension = power * exp(-94 * (trim - optimal) ** 2);
  if (tension > 0.13) note("line", 0.083, 0.054 * tension, 4 * tension - 2);
  return trim;
}

function landmarks(bus, falls) {
  let voice, last;
  return (now, state) => {
    const veil = source(state, mist.x + 21.6, mist.z - 28.8, 24, mist.y - 26);
    falls(0.208 * veil.gain * (1 + 0.16 * sin(2.17 * state.time)), 690 + 5500 * veil.gain, veil.pan);
    const strike = Math.ceil(state.time / 2) * 2;
    const delay = strike - state.time;
    if (strike === last || delay > 0.39) return;
    last = strike;
    const point = source(state, tower.x, tower.z, 34, tower.y + 13);
    if (point.gain < 0.08) return;
    voice ??= bell(bus.context);
    play(bus, voice, now + delay, 0.049 * point.gain, strike % 4 ? 3.04 : 3, point.pan);
  };
}

// The blow starts deep and rough. As the pressure drops, a thin plume of
// spray hangs in the air over the much softer inward breath.
function blow(ctx) {
  let throat = 0,
    steam = 0;
  return sample(
    ctx,
    1.94,
    (t) => {
      throat += 0.058 * (noise() - throat);
      steam += 0.48 * (noise() - steam);
      const pulse = 1 + 0.23 * sin(tau * (29 * t - 7 * t * t));
      const out = min(1, 20 * t) * exp(-2.73 * t);
      const inhale = exp(-((t - 1.13) ** 2) * 12);
      return out * pulse * (throat * 3.3 + steam * 0.84) + (0.29 * out * t + 0.19 * inhale) * noise();
    },
    1,
    16000,
  );
}
function splash(bus, at, wave, now, { gain, pan }, heavy) {
  play(bus, wave, now, (heavy ? 0.286 : 0.193) * gain, (heavy ? -11 : 0) + noise() * 3, pan);
  const note = at(pan, gain);
  note("splash", 0, heavy ? 0.19 : 0.151, heavy ? -12 : -3);
  if (heavy) note("sole", 0.02, 0.13, -4);
}
function wildlife() {
  // Spray retains each event for half a second. Hear it once, even if
  // sound is turned off and back on before the splash has died away.
  const heard = new WeakSet();
  let breath, wave;
  return (bus, at, now, state) => {
    for (const call of state.voyage.calls ?? []) {
      if (heard.has(call)) continue;
      heard.add(call);
      const { x, z, kind } = call;
      const point = source(state, x, z, kind === "splash" ? 16 : 34);
      if (kind === "breath") {
        breath ??= blow(bus.context);
        play(bus, breath, now, 0.193 * point.gain, noise(), point.pan);
      } else {
        wave ??= lap(bus.context);
        splash(bus, at, wave, now, point, kind === "tail");
      }
    }
  };
}

function castOff(output, fx, air, flow, fabric, life) {
  const bus = output.context.createGain();
  bus.connect(output);
  const wind = wash(bus, air, 0.67, 1080);
  const cloth = wash(bus, fabric, 1, 2400);
  const spray = wash(bus, flow, 1.2, 4800);
  const wake = wash(bus, flow, 0.5, 1500);
  const falls = wash(bus, flow, 1.09, 5400);
  const at = (pan, gain) => fx(pan, gain, bus);
  const lines = tackle(at);
  const coast = landmarks(bus, falls);
  return {
    mix(now, state) {
      rigging(wind, cloth, state);
      hull(spray, wake, state);
      lines(state);
      coast(now, state);
      life(bus, at, now, state);
    },
    stop() {
      bus.gain.setTargetAtTime(0, output.context.currentTime, 0.076);
      for (const loop of [wind, cloth, spray, wake, falls]) loop.stop();
    },
  };
}

export function sailing(output, fx, air, flow) {
  const life = wildlife();
  let boat, fabric;
  function stop() {
    boat?.stop();
    boat = undefined;
  }
  return {
    stop,
    mix(now, state) {
      if (!state.voyage) return stop();
      fabric ??= canvas(output.context);
      boat ??= castOff(output, fx, air, flow, fabric, life);
      boat.mix(now, state);
    },
  };
}
