// Glass Eddy · a waltz that crosses its own reflection.
// Low string, then the four notes under the harpist's right hand.
const pools = [
  [38, 57, 61, 64, 66], // Dmaj9
  [37, 57, 59, 64, 68], // Amaj9/C#
  [35, 54, 57, 61, 62], // Bm9
  [33, 55, 59, 62, 64], // A11
  [31, 54, 57, 59, 62], // Gmaj9
  [30, 54, 57, 62, 64], // D/F#
  [40, 55, 59, 62, 66], // Em9
  [33, 55, 59, 61, 64], // A9
  [35, 54, 57, 61, 62],
  [42, 57, 61, 64, 68],
  [43, 54, 57, 59, 62],
  [38, 57, 61, 64, 66],
  [40, 55, 59, 62, 66],
  [42, 58, 61, 64, 67],
  [35, 54, 57, 61, 62],
  [33, 55, 59, 62, 64],
];
// A falling second followed by an upward reach. Zeros let the room ring.
const glints = [
  [78, 0, 76, 0, 81, 0],
  [80, 0, 0, 76, 73, 0],
  [74, 0, 0, 0, 73, 69],
  [71, 0, 0, 0, 0, 0],
  [71, 0, 69, 0, 74, 0],
  [76, 0, 78, 0, 81, 0],
  [79, 0, 78, 76, 74, 0],
  [73, 0, 0, 0, 0, 0],
  [0, 73, 74, 0, 78, 0],
  [76, 0, 73, 0, 68, 0],
  [69, 0, 71, 0, 74, 0],
  [76, 0, 0, 0, 0, 0],
  [79, 0, 78, 0, 71, 0],
  [70, 0, 73, 76, 79, 0],
  [78, 0, 0, 0, 74, 0],
  [76, 0, 0, 0, 73, 0],
];
export function eddy(strike, kit, bar, beat, { rain }) {
  const section = Math.floor(bar / 8);
  const row = [0, 0, 8, 0, 8, 0, 8, 0][section] + (bar % 8);
  const [bass, ...chord] = pools[row];
  const finger = section % 2 ? [3, 1, 2, 0, 1, 2] : [0, 1, 3, 2, 1, 2];
  const sparse = section === 4 || bar >= 60;
  strike(kit.bass, 0, 0.127, bass - 40);
  if (section > 0 && !sparse) strike(kit.bass, beat * 2, 0.049, bass - 28, -0.12);
  finger.forEach((index, i) => {
    if (sparse && i % 2 === 1) return;
    const time = (i * beat) / 2 + 0.011 * Math.sin(i * 2 + bar);
    strike(kit.harp, Math.max(0, time), i % 2 ? 0.056 : 0.089, chord[index] - 60, (index - 1.5) * 0.28);
    if (i === 1 || i === 4) strike(kit.harp, time + 0.03, 0.035, chord[index] - 48, 0.34);
  });
  if (section === 1 || section === 5) {
    // No lead here. On the second pass a quiet arpeggio travels
    // upstream in triplets against the six plucks of the first harp.
    if (section === 5) chord.forEach((p, i) => strike(kit.harp, (2 - i / 3) * beat, 0.041, p - 48, 0.58));
    return;
  }
  glints[row].forEach((pitch, i) => {
    if (!pitch) return;
    const time = (i * beat) / 2 + 0.028;
    strike(kit.mallet, time, sparse ? 0.052 : 0.071, pitch - 72, 0.18);
    if (section === 3 || section === 6 || rain > 0.2) strike(kit.mallet, time + beat * 0.75, 0.029, pitch - 84, -0.44);
  });
}

// Kite Weather · four sixteenths to a beat. The bass anticipates a
// change; the guitar deliberately waits until the back of the beat.
const kites = [
  [36, 55, 58, 62, 65],
  [36, 55, 58, 62, 64],
  [41, 57, 60, 64, 67],
  [41, 57, 60, 64, 67],
  [38, 53, 57, 60, 64],
  [43, 53, 59, 62, 64],
  [36, 55, 58, 62, 65],
  [43, 53, 59, 62, 65],
  [33, 55, 59, 60, 64],
  [40, 56, 59, 62, 65],
  [41, 57, 60, 64, 67],
  [38, 57, 60, 64, 65],
  [34, 53, 57, 60, 62],
  [41, 53, 57, 60, 64],
  [38, 54, 57, 60, 64],
  [43, 53, 59, 62, 64],
];
const calls = [
  [
    [0, 72],
    [3, 70],
    [6, 67],
    [11, 65],
    [14, 67],
  ],
  [
    [2, 64],
    [7, 67],
    [10, 70],
  ],
  [
    [0, 69],
    [3, 72],
    [6, 76],
    [9, 79],
  ],
  [
    [4, 76],
    [10, 72],
  ],
  [
    [0, 74],
    [6, 72],
    [10, 69],
    [13, 65],
  ],
  [
    [2, 67],
    [5, 71],
    [10, 74],
    [14, 76],
  ],
  [
    [0, 77],
    [3, 74],
    [6, 70],
    [11, 67],
  ],
  [
    [6, 71],
    [12, 74],
  ],
];
function bassLine(strike, kit, at, bar, row, drop) {
  const root = kites[row][0];
  const next = kites[progression((bar + 1) % 64)][0];
  const notes = drop
    ? [
        [0, root],
        [10, root + 12],
      ]
    : [
        [0, root],
        [3, root + 12],
        [6, root + 7],
        [9, root + 11],
        [10, root + 12],
        [bar % 2 ? 15 : 14, next - 1],
      ];
  for (const [step, pitch] of notes) {
    const level = step === 0 ? 0.16 : step === 9 ? 0.066 : 0.12;
    strike(kit.round, at(step), level, pitch - 40);
  }
}
function progression(bar) {
  return [0, 0, 8, 0, 8, 8, 0, 0][Math.floor(bar / 8)] + (bar % 8);
}
function backbeat(strike, kit, at, bar) {
  const fill = bar % 8 === 7;
  for (const i of fill ? [0, 6, 9] : [0, 3, 6, 10]) strike(kit.kick, at(i), i ? 0.15 : 0.23);
  for (const i of [4, 12]) strike(kit.clap, at(i) + 0.012, 0.127, 0, -0.19);
  for (let i = 0; i < 16; i += 2) strike(kit.hat, at(i), i % 4 ? 0.038 : 0.012, i === 14 ? -8 : 2, 0.39);
  if (fill) for (const i of [11, 13, 15]) strike(kit.rim, at(i), 0.067, 14 - i, -0.25);
}
function upstroke(strike, kit, at, bar, chord) {
  for (const n of bar % 2 ? [2, 7, 10, 15] : [2, 6, 11]) {
    chord.forEach((p, j) => strike(kit.guitar, at(n) + 0.006 * j, n === 6 ? 0.034 : 0.058, p - 60, -0.31));
  }
}
function bridge(strike, kit, at, section, i, chord) {
  chord.forEach((p, j) => strike(kit.keys, 0.014 * j, 0.046, p - 60, 0.24));
  if (section !== 2) return;
  for (const [j, n] of [6, 9, 14].entries()) {
    const pitch = chord[i % 2 ? 3 - j : j] + 12;
    strike(kit.lead, at(n), 0.054, pitch - 72, 0.28);
  }
}
export function kite(strike, kit, bar, beat) {
  const section = Math.floor(bar / 8),
    i = bar % 8;
  const row = progression(bar);
  const chord = kites[row].slice(1);
  const at = (n) => beat * (n / 4 + (n % 2) * 0.019);
  const drop = section === 4 || bar === 63;
  if (!drop) backbeat(strike, kit, at, bar);
  bassLine(strike, kit, at, bar, row, drop);
  if (section !== 5) upstroke(strike, kit, at, bar, chord);
  if (row >= 8) return bridge(strike, kit, at, section, i, chord);
  if (section === 1 || section === 7) return;
  for (const [step, pitch] of calls[i]) strike(kit.lead, at(step) + 0.009, 0.081, pitch - 72, 0.19);
}
