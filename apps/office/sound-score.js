import { noise } from "./sound-sample.js";
import { eddy, kite } from "./sound-sides.js";

// A side runs to its last bar, then loops. The sleeve, tonearm and
// scheduler all use the same clock and the same measure count.
function side(id, title, description, bpm, beatsPerBar, bars) {
  const beat = 60 / bpm;
  const measure = beat * beatsPerBar;
  return { id, title, description, bpm, beatsPerBar, bars, beat, measure, duration: bars * measure };
}
export const tracks = [
  side("local", "Last Local", "Swung electric piano, brushed metal and the last train home.", 76, 4, 48),
  side("eddy", "Glass Eddy", "A harp waltz in three. Glass mallets answer from the far bank.", 96, 3, 64),
  side("kite", "Kite Weather", "Clipped guitar, handclaps and a bass line tugging at the string.", 112, 4, 64),
];
export const trackFor = (id) => tracks.find((track) => track.id === id) ?? tracks[0];
export function arrange(track, strike, kit, bar, state) {
  const part = { local, eddy, kite }[track.id];
  part(strike, kit, bar % track.bars, track.beat, state);
}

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
const { random } = Math;
function rhythm(strike, kit, bar, beat) {
  const fill = bar % 8 === 7;
  for (const step of fill ? [0, 3] : [0, 3, 5]) {
    strike(kit.kick, beat * (step / 2 + (step % 2) * 0.055), step ? 0.17 : 0.23);
  }
  for (const step of [1, 3]) strike(kit.rim, beat * step + 0.029, 0.088, noise() * 0.4, -0.1);
  for (let step = 0; step < (fill ? 5 : 8); step++) {
    const at = beat * (step / 2 + (step % 2) * 0.061);
    strike(kit.hat, at + random() * 0.013, step % 2 ? 0.023 : 0.014, noise(), 0.3);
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
function interlude(strike, kit, bar, beat, rain) {
  const [root, ...notes] = coda[bar % 8];
  strike(kit.bass, 0, 0.129, root - 40);
  const picking = bar < 8 ? [0, 1, 2, 3, 2, 1] : [0, 2, 3, 1, 3, 2];
  for (const [step, finger] of picking.entries()) {
    const time = beat * (step / 2 + (step % 2) * 0.055);
    strike(kit.keys, time, step === 0 ? 0.075 : 0.053, notes[finger] - 60, (finger - 2) * 0.18);
  }
  if (bar >= 8) rhythm(strike, kit, bar, beat);
  if (bar % 2 === 0)
    melody(
      strike,
      kit,
      beat,
      (step) => (beat * step) / 2,
      [
        [1, notes[3] + 12],
        [4, notes[2] + 12],
        [6, notes[1] + 12],
      ],
      false,
      rain,
    );
}

function local(strike, kit, bar, beat, { night, rain }) {
  if (bar >= 32) return interlude(strike, kit, bar - 32, beat, rain);
  const section = Math.floor(bar / 8) % 4;
  const index = (section === 2 ? 8 : 0) + (bar % 8);
  const [root, ...chord] = changes[index];
  const at = (step) => beat * (step / 2 + (step % 2) * 0.055);
  accompaniment(strike, kit, bar, at, root, chord);
  if (bar % 32 >= 2 && bar % 32 !== 31 && (night < 0.5 || section === 1)) rhythm(strike, kit, bar, beat);
  if (section !== 1) melody(strike, kit, beat, at, phrases[index], section === 3 || night > 0.5, rain);
}

function accompaniment(strike, kit, bar, at, root, chord) {
  for (const [i, note] of chord.entries()) {
    strike(kit.keys, i * 0.017, 0.067, note - 60, (i - 2) * 0.17);
    if (i > 0) strike(kit.keys, at(bar % 2 ? 5 : 3) + i * 0.013, 0.035, note - 60, -0.25);
  }
  strike(kit.bass, 0.022, 0.145, root - 40);
  strike(kit.bass, at(5), 0.089, root - 28);
}

function melody(strike, kit, beat, at, notes, soft, rain) {
  for (const [step, note] of notes) {
    const time = at(step) + random() * 0.022;
    if (soft) strike(kit.keys, time, 0.08, note - 60, 0.3);
    else strike(kit.silk, time, 0.074, note - 76, 0.24);
    if (rain > 0.05) strike(kit.silk, time + beat * 0.75, 0.024 * rain, note - 76, -0.45);
  }
}
