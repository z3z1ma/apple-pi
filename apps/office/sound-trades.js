import { noise, sample, tau } from "./sound-sample.js";
const { random, sin, exp } = Math;

// The bell's lowest mode outlasts the clapper. A small split in the
// prime makes the rim beat, with no separate modulation oscillator.
export function bell(ctx) {
  return sample(
    ctx,
    2.28,
    (t) => {
      const x = tau * t;
      const hum = 0.38 * sin(214 * x) * exp(-1.73 * t);
      const rim = (sin(428 * x) + 0.39 * sin(430.4 * x)) * exp(-2.86 * t);
      const lip = (0.56 * sin(519 * x) + 0.26 * sin(649 * x) + 0.47 * sin(884 * x)) * exp(-4.2 * t);
      return hum + rim + lip + (0.26 * sin(1369 * x) + 0.28 * noise()) * exp(-37 * t);
    },
    1,
    12000,
  );
}

// A short length of stretched line: pitch first jumps up under load,
// then falls quickly as the tension comes off. Also the braked spool.
export function line(ctx) {
  return sample(ctx, 0.21, (t) => {
    const a = tau * (316 * t - 410 * t * t - 1.15 * (1 - exp(-94 * t)));
    return (sin(a) + 0.41 * sin(2.08 * a) + 0.19 * sin(6.2 * a)) * exp(-22 * t);
  });
}

// Air bubbles trapped in the ink open and pop in quick succession as
// the roller lifts the film. Each revolution crosses a thicker seam.
export function roller(ctx) {
  let ink = 0,
    pop = 0;
  return sample(ctx, 0.32, (t) => {
    const speed = sin((Math.PI * t) / 0.32);
    ink += (0.17 + 0.23 * speed) * (noise() - ink);
    pop = random() < 0.042 * speed ? random() ** 4 : pop * 0.72;
    const seam = sin(tau * (3 * t + 7 * t * t)) ** 8;
    return speed * ((0.44 + 0.68 * seam) * ink + pop * noise());
  });
}

function reel(note, pitch) {
  // Off-centre ratchet: the pawl strikes three teeth per gesture.
  for (const [i, t] of [0, 0.044, 0.099].entries()) {
    const level = 1 - 0.26 * i;
    note("key", t, 0.088 * level, pitch + i);
    note("crack", t, 0.107 * level, pitch + 10);
  }
}

function spray(note, start, strength) {
  for (let i = 0; i < 6; i++) {
    const t = start + random() ** 2 * 0.27;
    note("bubble", t, 0.029 * strength, -12 + 20 * random());
    note("splash", t, 0.077 * strength, noise() * 6 - 3);
  }
}

export const trades = {
  fishing(note) {
    note("wood", 0, 0.052, -8);
    reel(note, -4);
    note("china", 0.19, 0.017, -7);
  },
  cast(note) {
    note("cloth", 0, 0.25, 4);
    note("scuff", 0.067, 0.19, 3);
    note("line", 0.111, 0.029, 5);
    note("key", 0.127, 0.054, 0);
    for (let t = 0.148; t < 0.42; t += 0.014 + (t - 0.15) ** 2 * 0.37) note("crack", t, 0.084 - 0.17 * t, 11 - 32 * t);
  },
  plop(note) {
    note("bubble", 0, 0.11, -19);
    note("splash", 0, 0.13, -10);
    note("bubble", 0.062, 0.055, -8);
    note("bubble", 0.118, 0.031, 0);
  },
  bite(note) {
    // A quick double tap of the rod bell cuts through the surf.
    note("bubble", 0, 0.085, -9);
    note("brass", 0.012, 0.059, 1);
    note("brass", 0.138, 0.052, 3);
    note("key", 0.14, 0.045, 7);
  },
  hook(note) {
    note("key", 0, 0.086, -4);
    note("line", 0.015, 0.09, 1);
    note("cloth", 0.02, 0.14, 3);
    spray(note, 0.058, 0.81);
  },
  reel(note) {
    reel(note, noise() * 2 - 2);
  },
  strain(note) {
    reel(note, noise() * 2 + 4);
    note("line", 0.018, 0.071, noise() * 2 + 8);
  },
  snap(note) {
    note("crack", 0, 0.19, 0);
    note("line", 0, 0.107, 11);
    note("line", 0.026, 0.057, -9);
    note("bubble", 0.31, 0.049, -12);
  },
  catch(note) {
    spray(note, 0, 1);
    note("cedar", 0.23, 0.12, -4);
    note("splash", 0.236, 0.13, -5);
    note("wood", 0.39, 0.063, -10);
    note("splash", 0.397, 0.096, -6);
  },
  release(note) {
    note("cloth", 0, 0.16, 4);
    note("bubble", 0.161, 0.105, -26);
    spray(note, 0.154, 1.29);
    note("splash", 0.185, 0.13, -15);
    note("bubble", 0.53, 0.038, -11);
  },
  bottle(note) {
    note("scuff", 0, 0.12, -2);
    note("bubble", 0.124, 0.091, -13);
    note("china", 0.153, 0.05, -11);
    note("page", 0.29, 0.11, -3);
  },
  type(note) {
    const pitch = noise() * 3;
    note("key", 0, 0.059, pitch - 7);
    note("wood", 0.011, 0.054, pitch + 2);
    note("china", 0.046, 0.016, pitch - 5);
  },
  ink(note) {
    note("wood", 0, 0.025, -5);
    note("roller", 0, 0.157, 2);
    note("roller", 0.278, 0.137, -2);
    note("crack", 0.573, 0.056, -3);
  },
  press(note) {
    // Pawl out, carriage running, platen meets bed, latch releases.
    note("key", 0, 0.07, -10);
    note("roller", 0, 0.109, 6);
    note("wood", 0.201, 0.052, -11);
    note("sole", 0.245, 0.17, -5);
    note("cedar", 0.248, 0.101, 1);
    note("page", 0.21, 0.127, 7);
    note("brass", 0.249, 0.029, -19);
    note("key", 0.423, 0.052, -8);
    note("wood", 0.456, 0.049, -7);
  },
};
