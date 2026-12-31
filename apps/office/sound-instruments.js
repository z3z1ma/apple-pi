import { sample, noise, tau } from "./sound-sample.js";
const { sin, exp } = Math;
export function instruments(ctx) {
  const keys = sample(ctx, 4, (t) => {
    const x = tau * 261.63 * t + 0.06 * sin(tau * 4 * t);
    const tine = sin(x + 0.62 * exp(-5 * t) * sin(x * 2.01));
    return (tine + 0.2 * sin(x * 1.003)) * exp(-1.48 * t) * (1 - exp(-140 * t));
  });
  const bass = sample(ctx, 3, (t) => {
    const x = tau * 82.41 * t;
    return (sin(x) + 0.38 * sin(2 * x) + 0.18 * sin(3 * x) * exp(-4 * t)) * exp(-1.85 * t) * (1 - exp(-90 * t));
  });
  let last = 0;
  const hat = sample(ctx, 0.16, (t) => {
    const n = noise();
    const high = n - last;
    last = n;
    return high * exp(-38 * t);
  });
  const kick = sample(ctx, 0.55, (t) => sin(tau * (52 * t + 1.9 * (1 - exp(-52 * t)))) * exp(-10 * t));
  const rim = sample(ctx, 0.3, (t) => (noise() + 0.6 * sin(1240 * t) + 0.4 * sin(2540 * t)) * exp(-23 * t));
  // Press only the side being played. A later visit can use the same
  // buffers, including the rhythm section shared by all three records.
  const voices = { local: strings, eddy: river, kite: yard };
  const sides = new Map();
  return (id) => {
    if (!sides.has(id)) sides.set(id, { keys, bass, hat, kick, rim, ...voices[id](ctx) });
    return sides.get(id);
  };
}
function strings(ctx) {
  const silk = sample(ctx, 3, (t) => {
    const x = tau * 659.25 * (t + 0.00012 * (1 - exp(-60 * t)));
    const pick = 0.35 * sin(2.002 * x) + 0.24 * sin(3.005 * x) + 0.08 * noise();
    return (0.72 * sin(x) + 0.25 * sin(x * 0.996) + pick * exp(-9 * t)) * exp(-2.65 * t);
  });
  return { silk };
}

// Harp strings pull sharp under the finger, then relax. The glass has
// inharmonic upper modes and a felt head rather than a bright click.
function river(ctx) {
  const harp = sample(ctx, 2.7, (t) => {
    const x = tau * 261.63 * (t + 0.00022 * (1 - exp(-57 * t)));
    const strings = sin(x) + 0.21 * sin(1.002 * x) + 0.41 * exp(-3.2 * t) * sin(2.003 * x);
    const finger = (0.17 * sin(3.01 * x) + 0.19 * sin(4.04 * x) + noise() * 0.09) * exp(-20 * t);
    return (strings + finger) * exp(-2.35 * t) * (1 - exp(-620 * t));
  });
  const mallet = sample(ctx, 2.9, (t) => {
    const x = tau * 523.25 * t;
    const rim = 0.37 * sin(2.69 * x) * exp(-10 * t) + 0.12 * sin(4.22 * x) * exp(-26 * t);
    const bowl = sin(x) + 0.29 * sin(x * 0.998);
    return (bowl + rim) * exp(-2.18 * t) * (1 - exp(-240 * t));
  });
  return { harp, mallet };
}

function yard(ctx) {
  const guitar = sample(ctx, 0.31, (t) => {
    const x = tau * 261.63 * t;
    const pick = 0.42 * sin(2 * x) + 0.22 * sin(4.014 * x) + noise() * 0.16;
    return (sin(x) + 0.29 * sin(3.01 * x) + pick * exp(-40 * t)) * exp(-19 * t);
  });
  const round = sample(ctx, 0.52, (t) => {
    const x = tau * 82.41 * t;
    const string = sin(x + 0.43 * exp(-28 * t) * sin(3 * x));
    return (string + 0.38 * sin(2 * x) + 0.19 * sin(3 * x)) * exp(-8 * t) * (1 - exp(-440 * t));
  });
  const lead = sample(ctx, 0.66, (t) => {
    const x = tau * 523.25 * t + 0.083 * sin(29 * t);
    return (sin(x) + 0.31 * sin(1.995 * x) + 0.12 * sin(3 * x)) * exp(-5.9 * t) * (1 - exp(-154 * t));
  });
  let prev = 0;
  const clap = sample(ctx, 0.21, (t) => {
    const n = noise();
    const snap = n - 0.54 * prev;
    prev = n;
    const hands = t < 0.035 ? exp(-280 * (t % 0.0117)) : 0;
    return snap * (hands + 0.48 * exp(-23 * t));
  });
  return { guitar, round, lead, clap };
}
