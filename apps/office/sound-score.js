import { sample, noise, tau, play } from "./sound-sample.js";
// Last Local • 76 BPM. Bass note followed by the right hand voicing.
const changes = [
  [41, 57, 60, 64, 67],
  [40, 56, 59, 62, 65],
  [33, 55, 59, 60, 64],
  [36, 55, 58, 62, 69],
  [41, 57, 60, 64, 67],
  [40, 55, 59, 62, 67],
  [38, 53, 57, 60, 64],
  [43, 53, 57, 59, 64],
  [38, 53, 57, 60, 64],
  [40, 55, 59, 62, 67],
  [41, 57, 60, 64, 69],
  [40, 55, 59, 60, 64],
  [38, 53, 57, 60, 64],
  [35, 53, 57, 62, 65],
  [40, 56, 59, 62, 65],
  [33, 55, 59, 60, 64],
];
// Swung eighths. Leave space for the answering phrases and whole bars of keys alone.
const phrases = [
  [
    [1, 76],
    [3, 79],
    [4, 81],
    [7, 76],
  ],
  [
    [0, 74],
    [3, 71],
    [6, 68],
  ],
  [
    [0, 69],
    [4, 72],
    [5, 71],
    [7, 67],
  ],
  [],
  [
    [1, 76],
    [3, 79],
    [4, 81],
    [5, 84],
  ],
  [
    [1, 83],
    [3, 79],
    [6, 76],
  ],
  [
    [0, 74],
    [3, 72],
    [5, 69],
  ],
  [
    [3, 67],
    [6, 71],
    [7, 74],
  ],
  [
    [0, 72],
    [3, 69],
    [5, 64],
  ],
  [
    [1, 67],
    [4, 71],
    [7, 74],
  ],
  [
    [0, 72],
    [2, 76],
    [3, 79],
    [6, 81],
  ],
  [],
  [
    [0, 81],
    [1, 79],
    [4, 76],
    [7, 72],
  ],
  [
    [1, 74],
    [4, 77],
  ],
  [
    [0, 76],
    [3, 74],
    [4, 71],
    [6, 68],
  ],
  [[0, 69]],
];
const beat = 60 / 76;
const { sin, exp, random } = Math;
function instruments(ctx) {
  const keys = sample(ctx, 4, (t) => {
    const x = tau * 261.63 * t + 0.06 * sin(tau * 4 * t);
    const tine = sin(x + 0.62 * exp(-5 * t) * sin(x * 2.01));
    return (tine + 0.2 * sin(x * 1.003)) * exp(-1.48 * t) * (1 - exp(-140 * t));
  });
  const silk = sample(ctx, 3, (t) => {
    const x = tau * 659.25 * (t + 0.00012 * (1 - exp(-60 * t)));
    const pick = 0.35 * sin(2.002 * x) + 0.24 * sin(3.005 * x) + 0.08 * noise();
    return (0.72 * sin(x) + 0.25 * sin(x * 0.996) + pick * exp(-9 * t)) * exp(-2.65 * t);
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
  return { keys, silk, bass, hat, kick, rim };
}

function rhythm(bus, kit, start, bar) {
  const fill = bar % 8 === 7;
  for (const step of fill ? [0, 3] : [0, 3, 5]) {
    play(bus, kit.kick, start + beat * (step / 2 + (step % 2) * 0.055), step ? 0.17 : 0.23);
  }
  for (const step of [1, 3]) play(bus, kit.rim, start + beat * step + 0.029, 0.088, noise() * 0.4, -0.1);
  for (let step = 0; step < (fill ? 5 : 8); step++) {
    const at = start + beat * (step / 2 + (step % 2) * 0.061);
    play(bus, kit.hat, at + random() * 0.013, step % 2 ? 0.023 : 0.014, noise(), 0.3);
  }
}

// Coda for the second lap: the same rising fourth answered in reverse,
// over a descending bass. Let the plucked harmonics hang in the rests.
const coda = [
  [46, 57, 60, 62, 65], // Bbmaj9
  [45, 55, 61, 65, 70], // A7 b9 b13
  [43, 53, 57, 60, 64], // Dm9/G
  [42, 52, 57, 61, 64], // F#m7
  [41, 52, 57, 60, 67],
  [40, 55, 59, 62, 67],
  [38, 53, 57, 60, 64],
  [43, 53, 56, 59, 62],
];
function interlude(bus, kit, start, bar, rain) {
  const [root, ...notes] = coda[bar % 8];
  play(bus, kit.bass, start, 0.129, root - 40);
  const picking = bar < 8 ? [0, 1, 2, 3, 2, 1] : [0, 2, 3, 1, 3, 2];
  for (const [step, finger] of picking.entries()) {
    const time = start + beat * (step / 2 + (step % 2) * 0.055);
    play(bus, kit.keys, time, step === 0 ? 0.075 : 0.053, notes[finger] - 60, (finger - 2) * 0.18);
  }
  if (bar >= 8) rhythm(bus, kit, start, bar);
  if (bar % 2 === 0)
    melody(
      bus,
      kit,
      (step) => start + (beat * step) / 2,
      [
        [1, notes[3] + 12],
        [4, notes[2] + 12],
        [6, notes[1] + 12],
      ],
      false,
      rain,
    );
}

function score(bus, kit, start, bar, { night, rain }) {
  if (bar >= 32) return interlude(bus, kit, start, bar - 32, rain);
  const section = Math.floor(bar / 8) % 4;
  const index = (section === 2 ? 8 : 0) + (bar % 8);
  const [root, ...chord] = changes[index];
  const at = (step) => start + beat * (step / 2 + (step % 2) * 0.055);
  accompaniment(bus, kit, start, bar, at, root, chord);
  if (bar % 32 >= 2 && bar % 32 !== 31 && (night < 0.5 || section === 1)) rhythm(bus, kit, start, bar);
  if (section !== 1) melody(bus, kit, at, phrases[index], section === 3 || night > 0.5, rain);
}

function accompaniment(bus, kit, start, bar, at, root, chord) {
  for (const [i, note] of chord.entries()) {
    play(bus, kit.keys, start + i * 0.017, 0.067, note - 60, (i - 2) * 0.17);
    if (i > 0) play(bus, kit.keys, at(bar % 2 ? 5 : 3) + i * 0.013, 0.035, note - 60, -0.25);
  }
  play(bus, kit.bass, start + 0.022, 0.145, root - 40);
  play(bus, kit.bass, at(5), 0.089, root - 28);
}

function melody(bus, kit, at, notes, soft, rain) {
  for (const [step, note] of notes) {
    const time = at(step) + random() * 0.022;
    if (soft) play(bus, kit.keys, time, 0.08, note - 60, 0.3);
    else play(bus, kit.silk, time, 0.074, note - 76, 0.24);
    if (rain > 0.05) play(bus, kit.silk, time + beat * 0.75, 0.024 * rain, note - 76, -0.45);
  }
}

export function record(output) {
  const ctx = output.context;
  const kit = instruments(ctx);
  const tape = ctx.createBiquadFilter();
  tape.connect(output);
  const reverb = ctx.createConvolver();
  reverb.buffer = sample(ctx, 1.6, (t) => noise() * exp(-4 * t), 2, ctx.sampleRate);
  const wet = ctx.createGain();
  wet.gain.value = 0.22;
  tape.connect(reverb).connect(wet).connect(output);
  let nextBar = 0,
    bar = 0;
  return (now, state) => {
    if (nextBar >= now + 0.45) return;
    tape.frequency.setTargetAtTime(4850 - 1800 * state.night, now, 0.4);
    nextBar = Math.max(now + 0.04, nextBar);
    score(tape, kit, nextBar, bar++ % 48, state);
    nextBar += beat * 4;
  };
}
