import { noise, play, sample, tau } from "./sound-sample.js";
import { source } from "./sound-spatial.js";
import { bell, line, roller, trades } from "./sound-trades.js";
import { covered, lift, surface } from "./sound-place.js";
const { sin, exp, random, min } = Math;

// A few contact sounds, played at different speeds. The noisy component
// dies away faster than the object that keeps ringing after the impact.
function contacts(ctx) {
  const hit = (hz, decay, partial, strike) =>
    sample(ctx, 7 / decay, (t) => {
      const x = tau * hz * t;
      return exp(-decay * t) * (sin(x) + 0.33 * sin(partial * x) + strike * noise() * exp(-160 * t));
    });
  const rub = (length, cutoff, grain) => {
    let air = 0,
      pulse = 0;
    return sample(ctx, length, (t) => {
      air += cutoff * (noise() - air);
      pulse = random() < grain ? random() : pulse * 0.989;
      return (0.38 + pulse) * air * sin((Math.PI * t) / length);
    });
  };
  return {
    key: hit(760, 133, 3.95, 1),
    wood: hit(286, 50, 2.86, 1.4),
    // Hollow beam, board and short fibrous edge, each dying away at
    // its own rate. Don't tune the crossing like a row of piano keys.
    cedar: sample(ctx, 0.34, (t) => {
      const x = tau * t;
      const body = sin(128 * x) * exp(-21 * t) + 0.74 * sin(316 * x) * exp(-36 * t);
      const edge = (0.54 * sin(863 * x) + noise()) * exp(-106 * t);
      return body + edge;
    }),
    glass: hit(1284, 61, 2.37, 0.88),
    splash: rub(0.074, 0.86, 0.013),
    sole: hit(94, 40, 1.57, 0.44),
    china: hit(1594, 16, 2.21, 0.5),
    brass: hit(1198, 3.9, 2.48, 0.21),
    scuff: rub(0.15, 0.45, 0.008),
    page: rub(0.24, 0.76, 0.013),
    steam: rub(0.95, 0.83, 0.003),
    cloth: rub(0.36, 0.12, 0.009),
    crack: rub(0.045, 0.94, 0.04),
  };
}

function voices(ctx) {
  return {
    ...contacts(ctx),
    line: line(ctx),
    roller: roller(ctx),
    bubble: sample(ctx, 0.08, (t) => sin(tau * (590 * t + 6200 * t * t)) * exp(-79 * t)),
    motor: sample(ctx, 0.55, (t) => {
      const x = tau * (139 * t + 0.33 * sin(33 * t));
      return (sin(x) + 0.31 * sin(3 * x) + 0.45 * noise()) * min(1, t * 21, (0.55 - t) * 23);
    }),
    purr: sample(ctx, 1.7, (t) => {
      const breath = sin(tau * 0.6 * t);
      const trill = sin(tau * 25 * t + breath);
      return (sin(tau * 100 * t + 4 * breath) + 0.21 * noise()) * trill ** 4 * Math.abs(breath);
    }),
    trill: sample(ctx, 0.24, (t) => {
      const pulse = sin(tau * (15 * t - 8 * t * t)) ** 6;
      const rasp = noise() * 0.39 + sin(tau * (3180 * t + 430 * t * t));
      return pulse * rasp * sin((Math.PI * t) / 0.24);
    }),
    bird: sample(ctx, 0.145, (t) => {
      const pitch = 1560 * t + 3340 * t * t + 0.32 * sin(114 * t);
      return sin(tau * pitch) * sin((Math.PI * t) / 0.145) ** 2;
    }),
    cricket: sample(ctx, 0.25, (t) => sin(tau * 3650 * t) * sin(tau * 10 * t) ** 6 * sin((Math.PI * t) / 0.25)),
  };
}

function pour(note) {
  fill(note, 0);
}
function fill(note, start) {
  note("cloth", start, 0.08, -8);
  for (let i = 0; i < 18; i++)
    note("bubble", start + 0.035 * i + random() * 0.016, 0.017 + 0.023 * random(), -8 + i * 0.55 + noise() * 5);
  note("china", start + 0.84, 0.041, -2);
  note("wood", start + 0.85, 0.052, -7);
}
function sit(note) {
  note("cloth", 0, 0.14, -5);
  note("sole", 0.14, 0.089, -3);
  note("wood", 0.19, 0.049, -11);
}
function page(note) {
  note("page", 0, 0.11, 1);
  note("page", 0.13, 0.065, 7);
  note("wood", 0.22, 0.04, -4);
}
function click(note) {
  note("key", 0, 0.06, 0);
  note("wood", 0.045, 0.045, 5);
}
function needle(note) {
  note("key", 0, 0.05, -4);
  note("page", 0.02, 0.036, -7);
  note("crack", 0.24, 0.063, -3);
}
const gestures = {
  ...trades,
  sit,
  seat: sit,
  paper: page,
  herbarium: page,
  gazette: page,
  study: page,
  carry: page,
  map: page,
  pour,
  drink: pour,
  "record-on": needle,
  "record-off": needle,
  music: needle,
  tea(note) {
    // The whisk runs across the bowl, then the foot meets the tray.
    for (let i = 0; i < 6; i++) {
      note("scuff", i * 0.079, 0.087, i % 2 ? 8 : 3);
      note("splash", i * 0.079 + 0.016, 0.05, noise() * 4 - 4);
    }
    note("wood", 0.55, 0.049, -5);
    note("china", 0.554, 0.042, -5);
    note("china", 0.61, 0.018, 2);
  },
  steep(note) {
    note("steam", 0, 0.054, -5);
    note("bubble", 0.08, 0.029, -10);
    note("bubble", 0.23, 0.022, -4);
    note("bubble", 0.51, 0.014, 2);
  },
  "set-tea"(note) {
    note("cloth", 0, 0.079, 2);
    note("wood", 0.084, 0.065, -7);
    note("china", 0.086, 0.054, -4);
    note("china", 0.119, 0.021, 2);
  },
  seal(note) {
    note("page", 0, 0.085, -2);
    note("sole", 0.2, 0.099, 2);
    note("wood", 0.203, 0.055, -6);
    note("crack", 0.41, 0.053, -2);
  },
  dango(note) {
    note("wood", 0, 0.061, 11);
    note("wood", 0.064, 0.043, 7);
    note("page", 0.09, 0.128, 5);
    note("page", 0.19, 0.083, -4);
    note("crack", 0.277, 0.08, 5);
    note("wood", 0.319, 0.039, 10);
  },
  telescope(note) {
    // The clamp releases; the counterweight settles against the stop.
    note("key", 0, 0.047, -9);
    note("scuff", 0.038, 0.079, -10);
    note("sole", 0.224, 0.071, -6);
    note("key", 0.231, 0.034, 1);
    note("brass", 0.232, 0.014, -16);
  },
  focus(note) {
    note("scuff", 0, 0.036, 9);
    note("key", 0.015, 0.023, -5);
    note("key", 0.049, 0.01, -1);
  },
  star(note) {
    note("glass", 0, 0.019, 3);
    note("brass", 0.004, 0.018, 4);
  },
  trace(note) {
    note("brass", 0, 0.019, -8);
    note("brass", 0.125, 0.014, -1);
  },
  camera(note) {
    // Release, two travelling curtains, then the damped return.
    note("key", 0, 0.052, -5);
    note("crack", 0.012, 0.18, 3);
    note("wood", 0.018, 0.078, 5);
    note("crack", 0.071, 0.15, -2);
    note("key", 0.079, 0.054, 2);
    note("sole", 0.083, 0.081, 5);
    note("scuff", 0.097, 0.065, 6);
    note("key", 0.158, 0.023, -9);
  },
  drawer(note) {
    note("key", 0, 0.033, -7);
    note("cloth", 0.012, 0.14, -3);
    note("scuff", 0.07, 0.05, -11);
    note("wood", 0.31, 0.064, -6);
    note("key", 0.324, 0.023, -2);
    note("page", 0.321, 0.062, 4);
  },
  stand(note) {
    note("wood", 0, 0.042, -10);
    note("cloth", 0.02, 0.14, -2);
  },
  light(note, state) {
    if (state.zone === "library") {
      // Brass pull chain: the switch catches, then the beads settle.
      note("key", 0.028, 0.063, 3);
      note("wood", 0.053, 0.039, 5);
      for (const t of [0.068, 0.096, 0.15, 0.263]) note("glass", t, 0.034 * exp(-6 * t), noise() * 5 + 4);
      return;
    }
    note("key", 0, 0.08, 4);
    note("key", 0.034, 0.065, -5);
  },
  door(note) {
    note("key", 0, 0.067, -6);
    note("cloth", 0.028, 0.12, -11);
    note("sole", 0.61, 0.07, -3);
  },
  phone(note) {
    note("motor", 0, 0.034, 14);
    note("china", 0.19, 0.032, -14);
  },
  "board-ferry"(note) {
    // Ticket punch, then two strokes of the ship's bell.
    note("page", 0, 0.105, -1);
    note("key", 0.1, 0.061, -7);
    note("crack", 0.106, 0.13, -3);
    note("brass", 0.23, 0.058, -10);
    note("brass", 0.57, 0.046, -10);
  },
  "land-ferry"(note) {
    note("cloth", 0, 0.14, -5);
    note("cedar", 0.06, 0.091, -2);
    note("scuff", 0.11, 0.104, -7);
    note("wood", 0.24, 0.048, -6);
    note("brass", 0.33, 0.029, -10);
  },
  board(note) {
    note("page", 0, 0.085, 1);
    note("key", 0.15, 0.07, -4);
  },
  bell(note) {
    note("key", 0, 0.041, -7);
    note("brass", 0.012, 0.067, 1);
    note("brass", 0.012, 0.038, 1.09);
  },
  chime(note) {
    note("brass", 0, 0.04, 5);
    note("brass", 0.15, 0.026, 10);
    note("brass", 0.49, 0.017, 3);
  },
  purr(note) {
    note("purr", 0, 0.091, -1);
  },
  print(note) {
    note("wood", 0, 0.04, 2);
    note("motor", 0.038, 0.029, 2);
    note("page", 0.41, 0.097, -3);
    note("page", 0.62, 0.06, 3);
  },
  brew(note) {
    note("china", 0, 0.036, 3);
    note("motor", 0.1, 0.038, -5);
    note("steam", 0.42, 0.074, -2);
    fill(note, 0.88);
  },
  bird(note) {
    note("bird", 0, 0.029, 3);
    note("bird", 0.179, 0.024, 1);
    note("bird", 0.395, 0.019, 5);
  },
  land(note, state) {
    contact(note, state, surface(state), 1.3, -1);
    note("sole", 0, 0.15, -4);
    note("sole", 0.063, 0.089, -2);
    note("cloth", 0.017, 0.1, 2);
  },
  koi(note) {
    note("crack", 0, 0.05, -8);
    for (let i = 0; i < 9; i++) {
      const t = 0.12 + random() * 0.87;
      note("bubble", t, 0.025 + random() * 0.022, noise() * 8);
      note("splash", t + 0.01, 0.043, noise() * 7 - 2);
    }
  },
  sip(note) {
    note("scuff", 0, 0.088, -9);
    note("bubble", 0.13, 0.039, -12);
    note("bubble", 0.17, 0.02, -7);
  },
  vend(note) {
    click(note);
    note("motor", 0.16, 0.04, -4);
    note("sole", 0.85, 0.12, -3);
    note("china", 0.89, 0.055, -10);
    note("wood", 0.98, 0.061, -2);
  },
  crunch(note) {
    for (let i = 0; i < 7; i++) note("crack", 0.003 * i * i, 0.125 - i * 0.01, noise() * 6 - 5);
  },
};

function trail(note, material, force, pitch) {
  if (material === "moss") note("cloth", 0.008, 0.11 * force, pitch + 3);
  else if (material === "gravel") {
    for (let i = 0; i < 4; i++) note("crack", random() * 0.09, 0.062 * force, pitch + 6 * noise() - 7);
  }
}

function contact(note, state, material, force, pitch) {
  if (material === "rug") {
    note("cloth", 0, 0.088 * force, pitch + 6);
    return;
  }
  if (material === "cedar") {
    const arch = lift(state);
    note("cedar", 0.004, (0.066 + 0.037 * arch) * force, pitch * 0.5 - 2.5 * arch);
    note("wood", 0.053, 0.032 * force, pitch - 3);
  } else if (material === "floor") note("wood", 0.009, 0.042 * force, pitch - 7);
  trail(note, material, force, pitch);
  note("scuff", 0.016, (state.zone === "library" ? 0.054 : 0.093) * force, pitch - 6);
  if (!state.indoors && state.rain && !covered(state)) note("splash", 0.004, 0.091 * force * state.rain, pitch + 2);
}

function footsteps(note, state) {
  const run = min(1, state.speed / 5);
  const material = surface(state);
  const force =
    (0.6 + run * 0.42) * (material === "rug" ? 0.51 : material === "moss" ? 0.65 : state.zone === "library" ? 0.78 : 1);
  const pitch = 3 * run + noise() * 1.8;
  note("sole", 0, 0.097 * force, pitch);
  contact(note, state, material, force, pitch);
  note("sole", 0.104 - run * 0.038, 0.043 * force, pitch + 4);
}

function typing(note) {
  const pitch = noise() * 4;
  for (let t = 0; t < 0.57; t += 0.078 + random() * 0.135) {
    note("key", t, 0.016 + random() * 0.022, pitch + noise() * 2);
    note("key", t + 0.047, 0.012, pitch + 3);
  }
}

function lighthouse(output) {
  const ctx = output.context;
  let voice,
    next = 0;
  return (state) => {
    if (ctx.currentTime < next) return;
    voice ??= bell(ctx);
    const point = source(state, -31.54, 101.47, 10);
    const now = ctx.currentTime;
    next = now + 0.68;
    play(output, voice, now, 0.086 * point.gain, 0, point.pan);
    play(output, voice, now + 0.53, 0.066 * point.gain, 0.037, point.pan);
  };
}

export function foley(output) {
  const kit = voices(output.context);
  const ring = lighthouse(output);
  const at = (pan, level = 1, bus = output) => {
    const start = output.context.currentTime;
    return (name, delay, volume, pitch) =>
      play(bus, kit[name], start + delay, volume * level, pitch + noise() * 0.35, pan);
  };
  let keys = 0;
  return {
    play(id, state) {
      if (id === "fogbell") return ring(state);
      if (id === "left" || id === "right") return footsteps(at(id === "left" ? -0.13 : 0.13), state);
      const note = at(noise() * 0.09);
      (Object.hasOwn(gestures, id) ? gestures[id] : click)(note, state);
    },
    at,
    tick(now, state) {
      if (state.working && state.zone === "atelier" && now >= keys) {
        typing(at(noise() * 0.68));
        keys = now + 0.22 + (random() * 2) / min(5, state.working);
      }
    },
  };
}
