export const pitches = Object.freeze([60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84]);
const ids = ["bell", "strings", "flute"];
const steps = 32;
const integer = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
const dial = (x) => Number.isFinite(x) && x >= 0 && x <= 1;

function readNote({ step, pitch, length }) {
  if (!integer(step, 0, steps - 1) || !pitches.includes(pitch) || !integer(length, 1, steps - step)) {
    throw new Error("Note outside the score");
  }
  return { step, pitch, length };
}

function readTrack({ id, volume, mute, notes }, index) {
  if (id !== ids[index] || !dial(volume) || typeof mute !== "boolean") throw new Error("Invalid instrument");
  if (!Array.isArray(notes) || notes.length > pitches.length * steps) throw new Error("Invalid part");
  const part = Array.from(notes, readNote).sort((a, b) => a.step - b.step || a.pitch - b.pitch);
  const ends = new Map();
  for (const { step, pitch, length } of part) {
    if (ends.get(pitch) > step) throw new Error("Overlapping notes on the same key");
    ends.set(pitch, step + length);
  }
  return { id, volume, mute, notes: part };
}

// Only these fields cross from a shared score into playback and undo.
export function validateSong(song) {
  const { title, bpm, echo, space, tracks } = song;
  if (typeof title !== "string" || title.length > 60) throw new Error("Invalid song title");
  if (!integer(bpm, 60, 160) || !dial(echo) || !dial(space)) throw new Error("Invalid tempo or effects");
  if (song.steps !== steps || !Array.isArray(tracks) || tracks.length !== ids.length) throw new Error("Invalid score");
  return { title, bpm, steps, echo, space, tracks: Array.from(tracks, readTrack) };
}

function part(id, volume, notes) {
  return { id, volume, mute: false, notes: notes.map(([step, pitch, length = 1]) => ({ step, pitch, length })) };
}

// Four bars. The flute picks up the bells' falling third, then the two
// trade places over the suspended chord at the turn of the loop.
export function defaultSong() {
  return {
    title: "Wings at low tide",
    bpm: 96,
    steps,
    echo: 0.27,
    space: 0.42,
    tracks: [
      part("bell", 0.86, [
        [0, 76, 2],
        [2, 72],
        [3, 79, 2],
        [6, 76],
        [8, 74, 2],
        [11, 69],
        [14, 72],
        [16, 76, 2],
        [18, 72],
        [19, 81, 2],
        [22, 79],
        [24, 74, 2],
        [27, 67],
        [30, 71],
        [31, 74],
      ]),
      part("strings", 0.66, [
        [0, 60, 8],
        [0, 67, 7],
        [8, 62, 7],
        [8, 65, 8],
        [16, 65, 8],
        [16, 69, 7],
        [24, 67, 7],
        [24, 72, 4],
        [28, 71, 3],
      ]),
      part("flute", 0.76, [
        [5, 72, 2],
        [7, 69],
        [8, 65, 3],
        [12, 69],
        [13, 72],
        [14, 74, 2],
        [21, 76, 2],
        [23, 72],
        [24, 67, 3],
        [28, 74],
        [29, 79, 2],
      ]),
    ],
  };
}
